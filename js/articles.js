/* Articles page: client-side search over data/articles.json
   - data/articles.json is rebuilt by scripts/update-news.mjs (GitHub Action)
   - data/featured.json holds hand-picked "Editor's pick" items
   - Every card links to the publisher's own page (new tab). */
(function () {
  'use strict';

  var PAGE_SIZE = 24;
  var SECTIONS = [
    { id: '', label: 'All' },
    { id: 'nepal', label: 'Nepal' },
    { id: 'world', label: 'World' },
    { id: 'tech', label: 'Technology' },
    { id: 'geo', label: 'Geomatics & GIS' }
  ];
  var SECTION_LABEL = { nepal: 'Nepal', world: 'World', tech: 'Technology', geo: 'Geomatics & GIS', pick: 'Editor’s pick' };

  var $ = function (id) { return document.getElementById(id); };
  var els = {
    form: $('ar-form'), q: $('ar-q'), clear: $('ar-clear'), chips: $('ar-chips'),
    source: $('ar-source'), lang: $('ar-lang'), range: $('ar-range'), sort: $('ar-sort'),
    featured: $('ar-featured'), featuredGrid: $('ar-featured-grid'),
    grid: $('ar-grid'), count: $('ar-count'), more: $('ar-more'), foot: $('ar-foot'),
    resultsTitle: $('ar-results-title')
  };
  if (!els.grid) return;

  var state = { q: '', section: '', source: '', lang: '', range: '', sort: 'new', shown: PAGE_SIZE };
  var sortTouched = false;
  var all = [];        // normalised articles
  var pinned = [];     // featured.json items
  var meta = {};

  /* ---------- helpers ---------- */
  function norm(s) {
    return String(s || '').normalize('NFC').replace(/[​-‍﻿]/g, '').toLowerCase();
  }
  function tokenise(q) {
    var out = [], re = /"([^"]+)"|“([^”]+)”|(\S+)/g, m;
    q = norm(q);
    while ((m = re.exec(q))) {
      var t = (m[1] || m[2] || m[3] || '').trim();
      if (t) out.push(t);
    }
    return out;
  }
  function esc(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function safeUrl(u) {
    try {
      var x = new URL(u, location.href);
      return (x.protocol === 'http:' || x.protocol === 'https:') ? x.href : '';
    } catch (e) { return ''; }
  }

  var rtf = (typeof Intl !== 'undefined' && Intl.RelativeTimeFormat) ? new Intl.RelativeTimeFormat('en', { numeric: 'auto' }) : null;
  function ago(iso) {
    var t = Date.parse(iso);
    if (isNaN(t)) return '';
    var diff = (t - Date.now()) / 1000;           // negative = past
    var abs = Math.abs(diff);
    if (!rtf) return new Date(t).toLocaleDateString();
    if (abs < 3600) return rtf.format(Math.round(diff / 60) || 0, 'minute');
    if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
    if (abs < 86400 * 7) return rtf.format(Math.round(diff / 86400), 'day');
    return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function fullDate(iso) {
    var d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  }

  function prepare(a, pick) {
    var url = safeUrl(a.url);
    if (!url || !a.title) return null;
    var o = {
      id: a.id || url, title: String(a.title), summary: String(a.summary || ''), url: url,
      image: safeUrl(a.image || ''), source: String(a.source || (pick ? 'Narayan Tripathi' : '')),
      section: pick ? 'pick' : (a.section || 'nepal'), lang: a.lang || 'en', date: a.date || '', pick: !!pick
    };
    o._t = norm(o.title); o._s = norm(o.summary); o._src = norm(o.source);
    o._ts = Date.parse(o.date) || 0;
    return o;
  }

  /* ---------- filtering / ranking ---------- */
  function matches(a, tokens, skip) {
    if (skip !== 'section' && state.section && a.section !== state.section) return false;
    if (state.source && a.source !== state.source) return false;
    if (state.lang && a.lang !== state.lang) return false;
    if (state.range && a._ts < Date.now() - Number(state.range) * 86400e3) return false;
    for (var i = 0; i < tokens.length; i++) {
      if (a._t.indexOf(tokens[i]) < 0 && a._s.indexOf(tokens[i]) < 0 && a._src.indexOf(tokens[i]) < 0) return false;
    }
    return true;
  }
  function score(a, tokens) {
    var s = 0;
    tokens.forEach(function (t) {
      var ti = a._t.indexOf(t);
      if (ti >= 0) { s += 6; if (ti === 0 || /[^\p{L}\p{N}\p{M}]/u.test(a._t.charAt(ti - 1))) s += 3; }
      if (a._s.indexOf(t) >= 0) s += 2;
      if (a._src.indexOf(t) >= 0) s += 1;
    });
    return s;
  }
  function results() {
    var tokens = tokenise(state.q);
    var list = all.filter(function (a) { return matches(a, tokens); });
    if (state.sort === 'rel' && tokens.length) {
      list.forEach(function (a) { a._sc = score(a, tokens); });
      list.sort(function (x, y) { return y._sc - x._sc || y._ts - x._ts; });
    } else {
      list.sort(function (x, y) { return y._ts - x._ts; });
    }
    return { list: list, tokens: tokens };
  }

  /* ---------- rendering ---------- */
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function highlight(node, text, tokens) {
    if (!tokens || !tokens.length) { node.textContent = text; return; }
    var re = new RegExp('(' + tokens.map(esc).join('|') + ')', 'gi');
    var last = 0, m;
    node.textContent = '';
    while ((m = re.exec(text))) {
      if (!m[0]) { re.lastIndex++; continue; }
      if (m.index > last) node.appendChild(document.createTextNode(text.slice(last, m.index)));
      node.appendChild(el('mark', null, m[0]));
      last = m.index + m[0].length;
    }
    if (last < text.length) node.appendChild(document.createTextNode(text.slice(last)));
  }
  function thumb(a, big) {
    var box = el('a', 'ar-thumb' + (big ? ' ar-thumb--big' : ''));
    box.href = a.url; box.target = '_blank'; box.rel = 'noopener noreferrer'; box.tabIndex = -1;
    box.setAttribute('aria-hidden', 'true');
    var ph = el('span', 'ar-thumb__ph ar-sec-' + a.section, (a.source || '?').trim().charAt(0).toUpperCase());
    box.appendChild(ph);
    if (a.image) {
      var img = new Image();
      img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.referrerPolicy = 'no-referrer';
      img.onload = function () { box.classList.add('has-img'); };
      img.onerror = function () { img.remove(); };
      img.src = a.image;
      box.appendChild(img);
    }
    return box;
  }
  function card(a, tokens, opts) {
    opts = opts || {};
    var c = el('article', 'ar-card' + (opts.lead ? ' ar-card--lead' : '') + (opts.compact ? ' ar-card--compact' : ''));
    c.appendChild(thumb(a, opts.lead));
    var body = el('div', 'ar-card__body');
    var tag = el('span', 'ar-tag ar-sec-' + a.section, SECTION_LABEL[a.section] || a.section);
    body.appendChild(tag);
    var h = el('h3', 'ar-card__title');
    var link = el('a'); link.href = a.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
    highlight(link, a.title, tokens); h.appendChild(link); body.appendChild(h);
    if (a.summary && !opts.compact) {
      var p = el('p', 'ar-card__sum'); highlight(p, a.summary, tokens); body.appendChild(p);
    }
    var meta = el('div', 'ar-card__meta');
    var src = el('span', 'ar-card__src', a.source); meta.appendChild(src);
    if (a.date) { var t = el('time', null, ago(a.date)); t.dateTime = a.date; t.title = fullDate(a.date); meta.appendChild(t); }
    var read = el('a', 'ar-card__read', 'Read on ' + (a.source || 'source') + ' ↗');
    read.href = a.url; read.target = '_blank'; read.rel = 'noopener noreferrer';
    meta.appendChild(read);
    body.appendChild(meta);
    c.appendChild(body);
    return c;
  }

  function renderChips() {
    var tokens = tokenise(state.q);
    els.chips.textContent = '';
    SECTIONS.forEach(function (s) {
      var n = all.filter(function (a) { return (!s.id || a.section === s.id) && matches(a, tokens, 'section'); }).length;
      var b = el('button', 'ar-chip' + (state.section === s.id ? ' is-on' : ''));
      b.type = 'button'; b.setAttribute('aria-pressed', state.section === s.id ? 'true' : 'false');
      b.appendChild(document.createTextNode(s.label + ' '));
      b.appendChild(el('span', 'ar-chip__n', String(n)));
      b.addEventListener('click', function () { state.section = s.id; state.shown = PAGE_SIZE; update(); });
      els.chips.appendChild(b);
    });
  }

  function renderFeatured() {
    var active = state.q || state.section || state.source || state.lang || state.range;
    var byId = {};
    all.forEach(function (a) { byId[a.id] = a; });
    var list = pinned.slice(0, 3);
    (meta.featured || []).forEach(function (id) { if (byId[id] && list.length < 6) list.push(byId[id]); });
    if (active || !list.length) { els.featured.hidden = true; return; }
    els.featured.hidden = false;
    els.featuredGrid.textContent = '';
    list.forEach(function (a, i) {
      els.featuredGrid.appendChild(card(a, [], i === 0 ? { lead: true } : { compact: true }));
    });
  }

  function renderResults() {
    var r = results(), list = r.list;
    els.grid.textContent = '';
    var filtered = state.q || state.section || state.source || state.lang || state.range;
    els.resultsTitle.textContent = state.q ? 'Results' : 'Latest articles';

    if (!all.length) {
      var s = el('div', 'ar-state');
      s.appendChild(el('i', 'fas fa-newspaper'));
      s.appendChild(el('strong', null, 'The first batch of articles is on its way.'));
      s.appendChild(el('span', null, 'Articles appear after the next scheduled update. Please check back shortly.'));
      els.grid.appendChild(s); els.count.textContent = ''; els.more.hidden = true; return;
    }
    els.count.textContent = list.length + (list.length === 1 ? ' article' : ' articles') +
      (state.q ? ' for “' + state.q.trim() + '”' : '');

    if (!list.length) {
      var e = el('div', 'ar-state');
      e.appendChild(el('i', 'fas fa-search'));
      e.appendChild(el('strong', null, 'No articles match your search.'));
      e.appendChild(el('span', null, 'Try a shorter keyword, another spelling, or clear the filters.'));
      if (filtered) {
        var b = el('button', 'button', 'Clear search and filters'); b.type = 'button';
        b.addEventListener('click', reset); e.appendChild(b);
      }
      els.grid.appendChild(e); els.more.hidden = true; return;
    }
    list.slice(0, state.shown).forEach(function (a) { els.grid.appendChild(card(a, r.tokens)); });
    els.more.hidden = list.length <= state.shown;
    els.more.textContent = 'Show more articles (' + (list.length - state.shown) + ' left)';
  }

  function renderFoot() {
    if (!meta.generatedAt) return;
    var d = fullDate(meta.generatedAt);
    els.foot.textContent = 'Headlines, short summaries and links come from each publisher’s public RSS feed. Full articles open on the original website. Last updated ' + d + '.';
  }

  function fillSources() {
    var counts = {};
    all.forEach(function (a) { if (a.source && !a.pick) counts[a.source] = (counts[a.source] || 0) + 1; });
    Object.keys(counts).sort(function (x, y) { return x.localeCompare(y); }).forEach(function (s) {
      var o = document.createElement('option'); o.value = s; o.textContent = s + ' (' + counts[s] + ')';
      els.source.appendChild(o);
    });
  }

  /* ---------- state <-> controls <-> URL ---------- */
  function syncControls() {
    els.q.value = state.q; els.source.value = state.source; els.lang.value = state.lang;
    els.range.value = state.range; els.sort.value = state.sort;
    els.clear.hidden = !state.q;
  }
  function syncUrl() {
    var p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.section) p.set('section', state.section);
    if (state.source) p.set('source', state.source);
    if (state.lang) p.set('lang', state.lang);
    if (state.range) p.set('range', state.range);
    if (sortTouched && state.sort !== 'new') p.set('sort', state.sort);
    var qs = p.toString();
    try { history.replaceState(history.state, '', location.pathname + (qs ? '?' + qs : '') + location.hash); } catch (e) {}
  }
  function update() {
    els.clear.hidden = !state.q;
    renderChips(); renderFeatured(); renderResults(); syncUrl();
  }
  function reset() {
    state = { q: '', section: '', source: '', lang: '', range: '', sort: 'new', shown: PAGE_SIZE };
    sortTouched = false; syncControls(); update();
  }
  function readUrl() {
    var p = new URLSearchParams(location.search);
    state.q = (p.get('q') || '').slice(0, 120);
    var s = p.get('section') || ''; state.section = SECTIONS.some(function (x) { return x.id === s; }) ? s : '';
    state.source = p.get('source') || ''; state.lang = (p.get('lang') === 'en' || p.get('lang') === 'ne') ? p.get('lang') : '';
    var r = p.get('range'); state.range = (r === '1' || r === '7' || r === '30') ? r : '';
    if (p.get('sort') === 'rel') { state.sort = 'rel'; sortTouched = true; }
    else if (state.q) state.sort = 'rel';
  }

  var timer;
  els.q.addEventListener('input', function () {
    clearTimeout(timer);
    timer = setTimeout(function () {
      state.q = els.q.value; state.shown = PAGE_SIZE;
      if (!sortTouched) state.sort = state.q.trim() ? 'rel' : 'new';
      els.sort.value = state.sort; update();
    }, 160);
  });
  els.form.addEventListener('submit', function (e) { e.preventDefault(); els.q.blur(); });
  els.clear.addEventListener('click', function () { state.q = ''; if (!sortTouched) state.sort = 'new'; syncControls(); update(); els.q.focus(); });
  [['source', els.source], ['lang', els.lang], ['range', els.range]].forEach(function (x) {
    x[1].addEventListener('change', function () { state[x[0]] = x[1].value; state.shown = PAGE_SIZE; update(); });
  });
  els.sort.addEventListener('change', function () { state.sort = els.sort.value; sortTouched = true; update(); });
  els.more.addEventListener('click', function () { state.shown += PAGE_SIZE; renderResults(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === '/' && !/^(input|textarea|select)$/i.test((e.target.tagName || '')) && !e.ctrlKey && !e.metaKey) {
      e.preventDefault(); els.q.focus(); els.q.select();
    } else if (e.key === 'Escape' && document.activeElement === els.q) {
      if (els.q.value) { els.clear.click(); } else { els.q.blur(); }
    }
  });

  /* ---------- load ---------- */
  function getJson(url) {
    return fetch(url, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error(url + ' ' + r.status);
      return r.json();
    });
  }
  Promise.all([
    getJson('data/articles.json').catch(function () { return null; }),
    getJson('data/featured.json').catch(function () { return { featured: [] }; })
  ]).then(function (res) {
    var data = res[0];
    if (!data) {
      els.grid.textContent = '';
      var s = el('div', 'ar-state');
      s.appendChild(el('i', 'fas fa-exclamation-circle'));
      s.appendChild(el('strong', null, 'Articles could not be loaded.'));
      s.appendChild(el('span', null, 'Please refresh the page in a moment.'));
      els.grid.appendChild(s); return;
    }
    meta = data;
    all = (data.articles || []).map(function (a) { return prepare(a, false); }).filter(Boolean);
    pinned = ((res[1] && res[1].featured) || []).map(function (a) { return prepare(a, true); }).filter(Boolean)
      .sort(function (x, y) { return y._ts - x._ts; });
    fillSources(); readUrl(); syncControls(); renderFoot(); update();
  });
})();
