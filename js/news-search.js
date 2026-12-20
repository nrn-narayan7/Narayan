/* News search: finds stories across the web, newest first.
   Sources (all queried straight from the browser, no server needed):
     1. Our own feeds        data/articles.json (instant)
     2. GDELT                a global news index covering thousands of outlets in 100+ languages
     3. Google News          via the rss2json converter (adds Nepali-language outlets and local coverage)
   Results are merged, de-duplicated and sorted by publication time. Every card opens the publisher's page. */
(function () {
  'use strict';
  var C = window.NewsCore;
  var $ = function (id) { return document.getElementById(id); };
  var form = $('nw-search-form');
  if (!C || !form) return;

  var GDELT = 'https://api.gdeltproject.org/api/v2/doc/doc';
  var RSS2JSON = 'https://api.rss2json.com/v1/api.json?rss_url=';
  var PAGE = 24;
  var GDELT_GAP = 5500;          // GDELT asks for at most one request every 5 seconds

  var els = {
    q: $('nw-q'), clear: $('nw-q-clear'), time: $('nw-s-time'), lang: $('nw-s-lang'), region: $('nw-s-region'),
    browse: $('nw-browse'), results: $('nw-results'), title: $('nw-r-title'), sub: $('nw-r-sub'),
    notes: $('nw-r-notes'), grid: $('nw-r-grid'), more: $('nw-r-more'), back: $('nw-r-back'), chips: $('nw-s-chips')
  };

  var token = 0, lastGdelt = 0, shown = PAGE, current = [], currentTokens = [];
  var cache = {};                 // key -> { t, items, notes }

  /* ---------- helpers ---------- */
  var hasDeva = function (s) { return /[\u0900-\u097F]/.test(s); };
  var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  function tokenise(q) {
    var out = [], re = /"([^"]+)"|\u201c([^\u201d]+)\u201d|(\S+)/g, m;
    q = C.norm(q);
    while ((m = re.exec(q))) { var t = (m[1] || m[2] || m[3] || '').trim(); if (t && t !== 'or' && t !== 'and') out.push(t); }
    return out;
  }
  function host(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } }
  function keyOf(a) {
    var t = C.norm(a.title).replace(/[^\p{L}\p{N}\p{M}]+/gu, '').slice(0, 70);
    return t || a.url;
  }
  function fetchJson(url, ms) {
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, ms || 15000) : null;
    return fetch(url, ctl ? { signal: ctl.signal } : {}).then(function (r) {
      if (timer) clearTimeout(timer);
      if (r.status === 429) throw new Error('rate');
      if (!r.ok) throw new Error('http ' + r.status);
      return r.text();
    });
  }

  /* ---------- source 1: our own feeds ---------- */
  function searchLocal(q, o) {
    var st = C.shared; if (!st || !st.articles) return [];
    var tokens = tokenise(q), since = o.days ? Date.now() - o.days * 86400e3 : 0;
    if (!tokens.length) return [];
    return st.articles.filter(function (a) {
      if (since && a._ts < since) return false;
      if (o.lang && a.lang !== o.lang) return false;
      if (o.region === 'nepal' && a.section !== 'nepal') return false;
      for (var i = 0; i < tokens.length; i++) {
        if (a._t.indexOf(tokens[i]) < 0 && a._s.indexOf(tokens[i]) < 0 && a._src.indexOf(tokens[i]) < 0) return false;
      }
      return true;
    }).map(function (a) {
      return { id: a.id, title: a.title, summary: a.summary, url: a.url, image: a.image, source: a.source, date: a.date, lang: a.lang, section: a.section };
    });
  }

  /* ---------- source 2: GDELT ---------- */
  function gdeltDate(s) {                 // 20261220T033000Z
    var m = /^(\d{4})(\d{2})(\d{2})T?(\d{2})(\d{2})(\d{2})Z?$/.exec(String(s || ''));
    return m ? m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':' + m[6] + 'Z' : '';
  }
  function searchGdelt(q, o) {
    var query = q.trim();
    if (o.lang === 'en') query += ' sourcelang:english';
    if (o.lang === 'ne') query += ' sourcelang:nepali';
    if (o.region === 'nepal') query += ' sourcecountry:nepal';
    var u = GDELT + '?query=' + encodeURIComponent(query) + '&mode=ArtList&format=json&sort=DateDesc&maxrecords=100' +
      (o.timespan ? '&timespan=' + o.timespan : '');
    var gap = lastGdelt + GDELT_GAP - Date.now();
    return (gap > 0 ? wait(gap) : Promise.resolve()).then(function () {
      lastGdelt = Date.now();
      return fetchJson(u, 20000);
    }).then(function (txt) {
      txt = String(txt).trim();
      if (!txt) return [];
      var d; try { d = JSON.parse(txt); } catch (e) { throw new Error(/limit|seconds/i.test(txt) ? 'rate' : 'query'); }
      return (d.articles || []).map(function (a) {
        var lng = String(a.language || '').toLowerCase();
        return { id: 'g-' + a.url, title: String(a.title || '').trim(), summary: '', url: a.url, image: a.socialimage || '',
          source: String(a.domain || host(a.url)).replace(/^www\./, ''), date: gdeltDate(a.seendate), lang: (lng === 'nepali' || hasDeva(a.title || '')) ? 'ne' : 'en', section: 'web' };
      });
    });
  }

  /* ---------- source 3: Google News (RSS through rss2json) ---------- */
  function searchGoogle(q, o) {
    var ne = o.lang === 'ne' || (o.lang !== 'en' && hasDeva(q));
    var loc = ne ? 'hl=ne&gl=NP&ceid=NP:ne' : (o.region === 'nepal' || o.lang === 'en' && o.region === 'nepal' ? 'hl=en-NP&gl=NP&ceid=NP:en' : 'hl=en-US&gl=US&ceid=US:en');
    var query = q.trim() + (o.days ? ' when:' + o.days + 'd' : '');
    var rss = 'https://news.google.com/rss/search?q=' + encodeURIComponent(query) + '&' + loc;
    return fetchJson(RSS2JSON + encodeURIComponent(rss), 20000).then(function (txt) {
      var d; try { d = JSON.parse(txt); } catch (e) { throw new Error('parse'); }
      if (d.status !== 'ok') throw new Error('status');
      return (d.items || []).map(function (it) {
        var title = String(it.title || ''), src = '', i = title.lastIndexOf(' - ');
        if (i > 10) { src = title.slice(i + 3).trim(); title = title.slice(0, i).trim(); }
        var date = it.pubDate ? String(it.pubDate).replace(' ', 'T') + 'Z' : '';
        return { id: 'n-' + it.link, title: title, summary: '', url: it.link, image: it.thumbnail || '',
          source: src || 'Google News', date: date, lang: hasDeva(title) ? 'ne' : 'en', section: 'web' };
      });
    });
  }

  /* ---------- merge ---------- */
  function merge(lists) {
    var seen = {}, out = [], now = Date.now();
    lists.forEach(function (list) {
      list.forEach(function (raw) {
        if (!raw.title || !raw.url) return;
        var a = C.prepare(raw, false); if (!a) return;
        if (a._ts > now) a._ts = now;                       // clock skew / timezone guesses never sort above "now"
        var k = keyOf(a), k2 = a.url.replace(/[?#].*$/, '');
        if (seen[k] || seen[k2]) return;
        seen[k] = seen[k2] = 1; out.push(a);
      });
    });
    out.sort(function (x, y) { return y._ts - x._ts; });
    return out;
  }

  /* ---------- run a search ---------- */
  function options() {
    var t = els.time.value;
    return { timespan: t === '1d' ? '24h' : (t || ''), days: t ? parseInt(t, 10) : 0, lang: els.lang.value, region: els.region.value };
  }
  function note(kind, text, action) {
    var n = C.el('div', 'nw-note nw-note--' + kind);
    n.appendChild(C.el('span', null, text));
    if (action) { var b = C.el('button', null, action.label); b.type = 'button'; b.addEventListener('click', action.run); n.appendChild(b); }
    els.notes.appendChild(n);
  }

  function run(q, push) {
    q = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (!q) { exit(); return; }
    els.q.value = q; els.clear.hidden = false;
    var o = options(), my = ++token;
    enter();
    if (push) syncUrl(q);
    els.title.textContent = '\u201c' + q + '\u201d';
    els.sub.textContent = 'Searching the web for the latest stories\u2026';
    els.notes.textContent = ''; els.more.hidden = true; shown = PAGE;
    els.grid.textContent = '';
    for (var i = 0; i < 4; i++) els.grid.appendChild(C.el('div', 'nc-skel nw-r-skel'));

    var key = [q.toLowerCase(), o.timespan, o.lang, o.region].join('|'), hit = cache[key];
    if (hit && Date.now() - hit.t < 120000) { finish(q, hit.items, hit.notes, o); return; }

    var local = searchLocal(q, o), notes = [], lists = [local];
    // show our own matches straight away while the web sources load
    var early = merge([local]);
    if (early.length) { currentTokens = tokenise(q); current = early; draw(); els.sub.textContent = 'Showing matches from our feeds \u2014 searching the wider web\u2026'; }

    var jobs = [
      searchGdelt(q, o).then(function (l) { lists.push(l); }, function (e) { notes.push(e.message === 'rate' ? 'GDELT is busy, so some web results may be missing. Try again in a few seconds.' : (e.message === 'query' ? 'The global index could not handle that exact query. Try a longer or simpler keyword.' : 'The global news index (GDELT) did not respond.')); }),
      searchGoogle(q, o).then(function (l) { lists.push(l); }, function () { notes.push('Google News results are unavailable right now.'); })
    ];
    Promise.all(jobs).then(function () {
      if (my !== token) return;
      var items = merge(lists);
      cache[key] = { t: Date.now(), items: items, notes: notes };
      finish(q, items, notes, o);
    });
  }

  function finish(q, items, notes, o) {
    currentTokens = tokenise(q); current = items; shown = PAGE;
    els.notes.textContent = '';
    notes.forEach(function (t) { note('warn', t); });
    if (!items.length) {
      els.sub.textContent = 'No stories found.';
      els.grid.textContent = '';
      var e = C.el('div', 'nc-empty');
      e.appendChild(C.el('i', 'fas fa-newspaper'));
      e.appendChild(C.el('strong', null, notes.length >= 2 ? 'The news search services could not be reached.' : 'No stories found for \u201c' + q + '\u201d.'));
      e.appendChild(C.el('span', null, notes.length >= 2 ? 'Check your connection and try again in a moment.' : 'Try a simpler keyword, another spelling, or a longer time range.'));
      els.grid.appendChild(e);
      if (o.days) note('info', 'Searching only the last ' + (o.days === 1 ? '24 hours' : o.days + ' days') + '.', { label: 'Search any time', run: function () { els.time.value = ''; run(q, true); } });
      return;
    }
    var newest = items[0]._ts ? ' Newest: ' + C.ago(items[0].date) + '.' : '';
    els.sub.textContent = items.length.toLocaleString() + (items.length === 1 ? ' story' : ' stories') + ', newest first.' + newest;
    if (items.length < 8 && o.days) note('info', 'Only a few stories in the last ' + (o.days === 1 ? '24 hours' : o.days + ' days') + '.', { label: 'Search any time', run: function () { els.time.value = ''; run(q, true); } });
    draw();
  }

  function draw() {
    els.grid.textContent = '';
    var now = Date.now();
    current.slice(0, shown).forEach(function (a) {
      els.grid.appendChild(C.card(a, { tokens: currentTokens, isNew: a._ts && now - a._ts < 3 * 3600e3 }));
    });
    var left = current.length - shown;
    els.more.hidden = left <= 0;
    els.more.textContent = 'Show more stories (' + left.toLocaleString() + ' left)';
  }

  /* ---------- view switching + URL ---------- */
  function enter() {
    els.browse.hidden = true; els.results.hidden = false;
    var top = form.getBoundingClientRect().top + window.pageYOffset - 12;
    if (window.pageYOffset > top + 300 || window.pageYOffset < top - 300) window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }
  function exit() {
    token++; current = [];
    els.results.hidden = true; els.browse.hidden = false; els.q.value = ''; els.clear.hidden = true;
    syncUrl('');
  }
  function syncUrl(q) {
    var p = new URLSearchParams();
    if (q) {
      p.set('q', q);
      if (els.time.value !== '7d') p.set('time', els.time.value || 'any');
      if (els.lang.value) p.set('lang', els.lang.value);
      if (els.region.value) p.set('region', els.region.value);
    }
    var s = p.toString();
    try { history.replaceState(history.state, '', location.pathname + (s ? '?' + s : '') + location.hash); } catch (e) {}
  }

  /* ---------- wiring ---------- */
  form.addEventListener('submit', function (e) { e.preventDefault(); run(els.q.value, true); els.q.blur(); });
  els.q.addEventListener('input', function () { els.clear.hidden = !els.q.value; });
  els.clear.addEventListener('click', function () { els.q.value = ''; els.clear.hidden = true; els.q.focus(); });
  els.back.addEventListener('click', exit);
  els.more.addEventListener('click', function () { shown += PAGE; draw(); });
  [els.time, els.lang, els.region].forEach(function (s) {
    s.addEventListener('change', function () { if (!els.results.hidden && els.q.value.trim()) run(els.q.value, true); });
  });
  if (els.chips) els.chips.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-q]'); if (b) run(b.getAttribute('data-q'), true);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === '/' && !/^(input|textarea|select)$/i.test(e.target.tagName || '') && !e.ctrlKey && !e.metaKey) { e.preventDefault(); els.q.focus(); els.q.select(); }
    else if (e.key === 'Escape' && document.activeElement === els.q) { if (els.q.value) { els.q.value = ''; els.clear.hidden = true; } else els.q.blur(); }
  });

  // deep link: news.html?q=budget
  var p = new URLSearchParams(location.search), q0 = (p.get('q') || '').trim();
  if (p.get('time')) els.time.value = p.get('time') === 'any' ? '' : (['1d', '7d', '30d'].indexOf(p.get('time')) >= 0 ? p.get('time') : '7d');
  if (p.get('lang') === 'en' || p.get('lang') === 'ne') els.lang.value = p.get('lang');
  if (p.get('region') === 'nepal') els.region.value = 'nepal';
  if (q0) {
    // wait briefly so our own feed data (instant local matches) is ready, but never block the search
    var tries = 0, t = setInterval(function () { if (C.shared || ++tries > 10) { clearInterval(t); run(q0, false); } }, 150);
  }
})();
