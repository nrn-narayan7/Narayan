/* Articles page: a research library.
   - Papers come from data/research.json, rebuilt by scripts/update-research.mjs (OpenAlex).
   - Search runs in the browser over title, authors, journal, subjects and abstract.
   - "Search worldwide" queries the OpenAlex API directly for anything outside the library.
   - Every paper links to its DOI / publisher page. NewsCore.Feed re-checks for new papers. */
(function () {
  'use strict';
  var C = window.NewsCore;
  if (!C) return;
  var $ = function (id) { return document.getElementById(id); };

  var PAGE_SIZE = 18;
  var OA_API = 'https://api.openalex.org/works';
  var OA_SELECT = 'id,doi,display_name,publication_date,publication_year,type,cited_by_count,open_access,primary_location,authorships,topics,abstract_inverted_index';

  var els = {
    form: $('ar-form'), q: $('ar-q'), clear: $('ar-clear'), chips: $('ar-chips'),
    journal: $('ar-journal'), year: $('ar-year'), access: $('ar-access'), type: $('ar-type'), sort: $('ar-sort'),
    featured: $('ar-featured'), featuredGrid: $('ar-featured-grid'),
    grid: $('ar-grid'), count: $('ar-count'), more: $('ar-more'), foot: $('ar-foot'),
    resultsTitle: $('ar-results-title'), topics: $('ar-topics'), topicsList: $('ar-topics-list'),
    live: $('ar-live'), status: $('ar-status'), refresh: $('ar-refresh'), auto: $('ar-auto'),
    stats: $('ar-stats'), sPapers: $('ar-stat-papers'), sJournals: $('ar-stat-journals'), sOa: $('ar-stat-oa'), sNew: $('ar-stat-new'),
    filterBtn: $('ar-filter-btn'), filters: $('ar-filters'), filterCount: $('ar-filter-count'), reset: $('ar-reset'),
    viewGrid: $('ar-view-grid'), viewList: $('ar-view-list'), toolbar: $('ar-toolbar'),
    world: $('ar-world'), worldBtn: $('ar-world-btn'), worldBtnText: $('ar-world-btn-text'), worldNote: $('ar-world-note'), worldGrid: $('ar-world-grid')
  };

  var state = { q: '', topic: '', journal: '', year: '', access: '', type: '', sort: 'new', shown: PAGE_SIZE, view: 'grid' };
  var sortTouched = false;
  var all = [], pinned = [], topicList = [], meta = {};
  var newIds = new Set();
  var ready = false;
  var worldFor = '';   // the query the worldwide results currently on screen belong to

  /* ---------- normalising a paper (library file, editor's pick or worldwide result) ---------- */
  function shortAuthors(a) {
    var n = a.authors.length, total = Math.max(a.authorCount || 0, n);
    if (!n) return '';
    if (n <= 3 && total <= 3) return a.authors.join(', ');
    return a.authors.slice(0, 3).join(', ') + ' + ' + (total - 3) + ' more';
  }
  function paper(raw) {
    var url = C.safeUrl(raw.url || (raw.doi ? 'https://doi.org/' + raw.doi : ''));
    if (!url || !raw.title) return null;
    var date = raw.date || (raw.year ? raw.year + '-01-01' : '');
    var o = {
      id: String(raw.id || url), title: String(raw.title), abstract: String(raw.abstract || raw.summary || ''),
      authors: Array.isArray(raw.authors) ? raw.authors.map(String) : [], authorCount: raw.authorCount || 0,
      journal: String(raw.journal || raw.source || ''), type: raw.type === 'preprint' ? 'preprint' : 'article',
      date: date, year: Number(raw.year) || Number(String(date).slice(0, 4)) || 0, doi: String(raw.doi || ''),
      url: url, oa: !!raw.oa, oaUrl: C.safeUrl(raw.oaUrl || ''), cited: raw.cited || 0,
      topic: raw.topic || '', tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [], classic: !!raw.classic, pick: !!raw.pick
    };
    o._ts = Date.parse(date) || 0;
    // everything searchable, accent/case-folded by NewsCore.norm
    o._t = C.norm(o.title);
    o._s = C.norm(o.abstract);
    o._src = C.norm([o.journal, o.authors.join(' '), o.tags.join(' ')].join(' '));
    return o;
  }

  /* ---------- search ---------- */
  function tokenise(q) {
    var out = [], re = /"([^"]+)"|\u201c([^\u201d]+)\u201d|(\S+)/g, m;
    q = C.norm(q);
    while ((m = re.exec(q))) { var t = (m[1] || m[2] || m[3] || '').trim(); if (t) out.push(t); }
    return out;
  }
  function matches(a, tokens, skip) {
    if (skip !== 'topic' && state.topic && a.topic !== state.topic) return false;
    if (state.journal && a.journal !== state.journal) return false;
    if (state.year && String(a.year) !== state.year) return false;
    if (state.access === 'oa' && !a.oa) return false;
    if (state.type && a.type !== state.type) return false;
    for (var i = 0; i < tokens.length; i++) {
      if (a._t.indexOf(tokens[i]) < 0 && a._src.indexOf(tokens[i]) < 0 && a._s.indexOf(tokens[i]) < 0) return false;
    }
    return true;
  }
  function score(a, tokens) {
    var s = 0;
    tokens.forEach(function (t) {
      var ti = a._t.indexOf(t);
      if (ti >= 0) { s += 8; if (ti === 0 || /[^\p{L}\p{N}\p{M}]/u.test(a._t.charAt(ti - 1))) s += 3; }
      if (a._src.indexOf(t) >= 0) s += 4;
      if (a._s.indexOf(t) >= 0) s += 1;
    });
    return s + Math.min(3, Math.log10(1 + a.cited));
  }
  function results() {
    var tokens = tokenise(state.q);
    var list = all.filter(function (a) { return matches(a, tokens); });
    if (state.sort === 'rel' && tokens.length) {
      list.forEach(function (a) { a._sc = score(a, tokens); });
      list.sort(function (x, y) { return y._sc - x._sc || y._ts - x._ts; });
    } else if (state.sort === 'cited') {
      list.sort(function (x, y) { return y.cited - x.cited || y._ts - x._ts; });
    } else {
      list.sort(function (x, y) { return y._ts - x._ts; });
    }
    return { list: list, tokens: tokens };
  }
  var filtersActive = function () { return !!(state.journal || state.year || state.access || state.type); };
  var anyActive = function () { return !!(state.q || state.topic || filtersActive()); };

  /* ---------- popular subjects (most common OpenAlex topic tags, last 12 months) ---------- */
  function renderTopics() {
    var cutoff = Date.now() - 365 * 86400e3, counts = {};
    all.forEach(function (a) {
      if (a._ts < cutoff) return;
      a.tags.forEach(function (t) { counts[t] = (counts[t] || 0) + 1; });
    });
    var list = Object.keys(counts).filter(function (t) { return counts[t] >= 3; })
      .sort(function (x, y) { return counts[y] - counts[x] || x.localeCompare(y); }).slice(0, 9);
    els.topics.hidden = !list.length;
    els.topicsList.textContent = '';
    list.forEach(function (w) {
      var b = C.el('button', 'ar-topic', w); b.type = 'button';
      b.addEventListener('click', function () {
        state.q = '"' + w + '"'; state.shown = PAGE_SIZE; if (!sortTouched) state.sort = 'rel';
        syncControls(); update(); els.toolbar.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      els.topicsList.appendChild(b);
    });
  }

  /* ---------- citations ---------- */
  function lastFirst(n) {            // "Anita Sharma" -> "Sharma, A."
    var p = String(n).trim().split(/\s+/);
    if (p.length < 2) return n;
    var last = p.pop();
    return last + ', ' + p.map(function (x) { return x.charAt(0).toUpperCase() + '.'; }).join(' ');
  }
  function apa(a) {
    var names = a.authors.map(lastFirst), total = Math.max(a.authorCount || 0, names.length), who;
    if (!names.length) who = a.journal || 'Anonymous';
    else if (total > names.length) who = names.join(', ') + ', et al.';
    else if (names.length === 1) who = names[0];
    else who = names.slice(0, -1).join(', ') + ', & ' + names[names.length - 1];
    var yr = a.year ? '(' + a.year + ')' : '(n.d.)';
    var t = a.title.replace(/[.?!]+$/, '');
    return who + ' ' + yr + '. ' + t + '. ' + (a.journal ? a.journal + '. ' : '') + (a.doi ? 'https://doi.org/' + a.doi : a.url);
  }
  function bibtex(a) {
    var key = (a.authors[0] ? a.authors[0].split(/\s+/).pop() : 'paper').replace(/[^A-Za-z]/g, '') + (a.year || '') + (a.title.split(/\s+/)[0] || '').replace(/[^A-Za-z]/g, '').toLowerCase();
    var esc = function (s) { return String(s).replace(/([{}%&#_$])/g, '\\$1'); };
    var f = ['  title = {' + esc(a.title) + '}'];
    if (a.authors.length) f.push('  author = {' + a.authors.map(esc).join(' and ') + (a.authorCount > a.authors.length ? ' and others' : '') + '}');
    if (a.journal) f.push('  ' + (a.type === 'preprint' ? 'howpublished' : 'journal') + ' = {' + esc(a.journal) + '}');
    if (a.year) f.push('  year = {' + a.year + '}');
    if (a.doi) f.push('  doi = {' + a.doi + '}');
    f.push('  url = {' + a.url + '}');
    return '@' + (a.type === 'preprint' ? 'misc' : 'article') + '{' + key + ',\n' + f.join(',\n') + '\n}';
  }
  function copy(text, label) {
    var done = function () { C.toast(label + ' copied to clipboard'); };
    var fallback = function () {
      var t = document.createElement('textarea'); t.value = text; t.setAttribute('readonly', '');
      t.style.cssText = 'position:fixed;left:-9999px;top:0'; document.body.appendChild(t); t.select();
      try { document.execCommand('copy'); done(); } catch (e) { C.toast('Could not copy \u2014 select and copy manually'); }
      t.remove();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback); else fallback();
  }

  /* ---------- paper card ---------- */
  function card(a, opts) {
    opts = opts || {};
    var c = C.el('article', 'ar-paper' + (opts.isNew ? ' is-new' : '') + (opts.compact ? ' ar-paper--compact' : ''));
    var top = C.el('div', 'ar-paper__top');
    var label = a.pick ? 'Editor\u2019s pick' : (a.type === 'preprint' ? 'Preprint' : 'Journal article');
    top.appendChild(C.el('span', 'ar-paper__kind' + (a.type === 'preprint' ? ' is-pre' : ''), label));
    if (a.oa) { var o = C.el('span', 'ar-paper__oa'); o.appendChild(C.el('i', 'fas fa-unlock-alt')); o.appendChild(document.createTextNode(' Open access')); top.appendChild(o); }
    if (opts.isNew) top.appendChild(C.el('span', 'nc-new', 'New'));
    if (a.cited > 0) top.appendChild(C.el('span', 'ar-paper__cited', 'Cited ' + a.cited.toLocaleString()));
    c.appendChild(top);

    var h = C.el('h3', 'ar-paper__title');
    var l = C.el('a'); l.href = a.url; l.target = '_blank'; l.rel = 'noopener noreferrer';
    C.highlight(l, a.title, opts.tokens); h.appendChild(l); c.appendChild(h);

    var who = shortAuthors(a);
    if (who) { var p = C.el('p', 'ar-paper__authors'); C.highlight(p, who, opts.tokens); c.appendChild(p); }
    var src = [];
    if (a.journal) src.push(a.journal);
    if (a._ts) src.push(new Date(a._ts).toLocaleDateString(undefined, { month: 'short', year: 'numeric' }));
    else if (a.year) src.push(String(a.year));
    if (src.length) { var j = C.el('p', 'ar-paper__venue'); j.appendChild(C.el('i', 'fas fa-book-open')); var jt = C.el('span'); C.highlight(jt, src.join(' \u00b7 '), opts.tokens); j.appendChild(jt); c.appendChild(j); }

    if (a.abstract && !opts.compact) {
      var ab = C.el('p', 'ar-paper__abs'); C.highlight(ab, a.abstract, opts.tokens); c.appendChild(ab);
      if (a.abstract.length > 260) {
        var tg = C.el('button', 'ar-paper__toggle', 'Read abstract'); tg.type = 'button'; tg.setAttribute('aria-expanded', 'false');
        tg.addEventListener('click', function () {
          var open = c.classList.toggle('is-open'); tg.textContent = open ? 'Show less' : 'Read abstract'; tg.setAttribute('aria-expanded', String(open));
        });
        c.appendChild(tg);
      }
    }
    if (a.tags.length && !opts.compact) {
      var tags = C.el('div', 'ar-paper__tags');
      a.tags.slice(0, 3).forEach(function (t) { tags.appendChild(C.el('span', null, t)); });
      c.appendChild(tags);
    }

    var foot = C.el('div', 'ar-paper__foot');
    var open = C.el('a', 'ar-paper__open'); open.href = a.url; open.target = '_blank'; open.rel = 'noopener noreferrer';
    open.appendChild(document.createTextNode('Open original ')); open.appendChild(C.el('i', 'fas fa-external-link-alt'));
    foot.appendChild(open);
    if (a.oaUrl) {
      var pdf = C.el('a', 'ar-paper__link', 'Free full text'); pdf.href = a.oaUrl; pdf.target = '_blank'; pdf.rel = 'noopener noreferrer'; foot.appendChild(pdf);
    }
    var cite = C.el('span', 'ar-paper__cite');
    var b1 = C.el('button', null, 'Cite'); b1.type = 'button'; b1.title = 'Copy an APA citation';
    b1.addEventListener('click', function () { copy(apa(a), 'APA citation'); });
    var b2 = C.el('button', null, 'BibTeX'); b2.type = 'button'; b2.title = 'Copy a BibTeX entry';
    b2.addEventListener('click', function () { copy(bibtex(a), 'BibTeX entry'); });
    cite.appendChild(b1); cite.appendChild(b2); foot.appendChild(cite);
    c.appendChild(foot);
    return c;
  }

  /* ---------- rendering ---------- */
  function renderChips() {
    var tokens = tokenise(state.q);
    els.chips.textContent = '';
    var defs = [{ id: '', label: 'All subjects' }].concat(topicList);
    defs.forEach(function (s) {
      var n = all.filter(function (a) { return (!s.id || a.topic === s.id) && matches(a, tokens, 'topic'); }).length;
      var b = C.el('button', 'ar-chip' + (state.topic === s.id ? ' is-on' : ''));
      b.type = 'button'; b.setAttribute('aria-pressed', state.topic === s.id ? 'true' : 'false');
      b.appendChild(document.createTextNode(s.label));
      b.appendChild(C.el('span', 'ar-chip__n', String(n)));
      b.addEventListener('click', function () { state.topic = s.id; state.shown = PAGE_SIZE; update(); });
      els.chips.appendChild(b);
    });
  }

  function renderFeatured() {
    var list;
    if (pinned.length) { list = pinned.slice(0, 3); els.featured.querySelector('h2').textContent = 'Editor\u2019s picks'; $('ar-featured-sub').textContent = 'Hand-picked reading.'; }
    else {
      list = all.filter(function (a) { return a.cited >= 5 && a.year >= new Date().getFullYear() - 3; })
        .sort(function (x, y) { return y.cited - x.cited; }).slice(0, 3);
      els.featured.querySelector('h2').textContent = 'Highly cited'; $('ar-featured-sub').textContent = 'Influential recent papers in this library, ranked by citations.';
    }
    if (anyActive() || !list.length) { els.featured.hidden = true; return; }
    els.featured.hidden = false;
    els.featuredGrid.textContent = '';
    list.forEach(function (a) { els.featuredGrid.appendChild(card(a, { isNew: newIds.has(a.id), compact: false })); });
  }

  function renderResults() {
    var r = results(), list = r.list;
    els.grid.textContent = '';
    els.grid.className = 'ar-grid' + (state.view === 'list' ? ' is-list' : '');
    els.resultsTitle.textContent = state.q ? 'Results' : (state.sort === 'cited' ? 'Most cited research' : 'Latest research');

    if (!all.length) {
      var s = C.el('div', 'nc-empty');
      s.appendChild(C.el('i', 'fas fa-graduation-cap'));
      s.appendChild(C.el('strong', null, 'The research library is being prepared.'));
      s.appendChild(C.el('span', null, 'Papers appear after the next scheduled update. Please check back shortly.'));
      els.grid.appendChild(s); els.count.textContent = ''; els.more.hidden = true; renderWorld(); return;
    }
    els.count.textContent = list.length.toLocaleString() + (list.length === 1 ? ' paper' : ' papers') +
      (state.q ? ' for \u201c' + state.q.trim() + '\u201d' : '');

    if (!list.length) {
      var e = C.el('div', 'nc-empty');
      e.appendChild(C.el('i', 'fas fa-search'));
      e.appendChild(C.el('strong', null, 'No papers in the library match your search.'));
      e.appendChild(C.el('span', null, state.q ? 'Try fewer words, or search all published research below.' : 'Try clearing the filters.'));
      var b = C.el('button', 'button', 'Clear search and filters'); b.type = 'button'; b.addEventListener('click', resetAll); e.appendChild(b);
      els.grid.appendChild(e); els.more.hidden = true; renderWorld(); return;
    }
    list.slice(0, state.shown).forEach(function (a) {
      els.grid.appendChild(card(a, { tokens: r.tokens, isNew: newIds.has(a.id) }));
    });
    var left = list.length - state.shown;
    els.more.hidden = left <= 0;
    els.more.textContent = 'Show more papers (' + left.toLocaleString() + ' left)';
    renderWorld();
  }

  function renderStats() {
    if (!all.length) { els.stats.hidden = true; return; }
    els.stats.hidden = false;
    var j = {}, oa = 0, wk = Date.now() - 7 * 86400e3, nw = 0;
    all.forEach(function (a) { if (a.journal) j[a.journal] = 1; if (a.oa) oa++; if (a._ts >= wk) nw++; });
    els.sPapers.textContent = all.length.toLocaleString();
    els.sJournals.textContent = Object.keys(j).length.toLocaleString();
    els.sOa.textContent = Math.round(100 * oa / all.length) + '%';
    els.sNew.textContent = nw.toLocaleString();
  }

  function fillFilters() {
    var kj = els.journal.value, ky = els.year.value, counts = {}, years = {};
    all.forEach(function (a) { if (a.journal) counts[a.journal] = (counts[a.journal] || 0) + 1; if (a.year) years[a.year] = 1; });
    while (els.journal.options.length > 1) els.journal.remove(1);
    Object.keys(counts).sort(function (x, y) { return counts[y] - counts[x] || x.localeCompare(y); }).slice(0, 80).forEach(function (s) {
      var o = document.createElement('option'); o.value = s; o.textContent = s + ' (' + counts[s] + ')'; els.journal.appendChild(o);
    });
    while (els.year.options.length > 1) els.year.remove(1);
    Object.keys(years).sort(function (x, y) { return y - x; }).forEach(function (y) {
      var o = document.createElement('option'); o.value = y; o.textContent = y; els.year.appendChild(o);
    });
    els.journal.value = kj; els.year.value = ky;
  }

  function renderFoot() {
    var base = 'Paper metadata comes from OpenAlex, an open catalogue of scholarly work. Titles, authors and abstracts belong to their publishers. Each paper opens on the original page.';
    els.foot.textContent = meta.generatedAt ? base + ' Library updated ' + C.fullDate(meta.generatedAt) + '.' : base;
  }

  /* ---------- worldwide search (OpenAlex, live) ---------- */
  function renderWorld() {
    var q = state.q.trim();
    if (!q) { els.world.hidden = true; return; }
    els.world.hidden = false;
    if (worldFor !== q) {
      els.worldGrid.textContent = '';
      els.worldBtn.disabled = false;
      els.worldBtnText.textContent = 'Search worldwide for \u201c' + (q.length > 28 ? q.slice(0, 27) + '\u2026' : q) + '\u201d';
      els.worldNote.textContent = 'This library covers a focused set of topics. To search the full OpenAlex catalogue of scholarly work, use the button.';
    }
  }
  function abstractFrom(inv) {
    if (!inv || typeof inv !== 'object') return '';
    var w = [];
    Object.keys(inv).forEach(function (k) { (inv[k] || []).forEach(function (p) { if (p >= 0 && p < 20000) w[p] = k; }); });
    var t = w.filter(function (x) { return x !== undefined; }).join(' ').replace(/<[^>]*>/g, '').replace(/^abstract[:.\s-]+/i, '');
    if (t.length > 900) { var cut = t.slice(0, 900); t = cut.replace(/\s+\S*$/, '') + '\u2026'; }
    return t;
  }
  function fromOpenAlex(w) {
    var doi = String(w.doi || '').replace(/^https?:\/\/doi\.org\//i, '');
    var loc = w.primary_location || {}, oa = w.open_access || {};
    var authors = (w.authorships || []).map(function (x) { return x && x.author && x.author.display_name; }).filter(Boolean);
    return paper({
      id: 'ow-' + String(w.id || '').replace('https://openalex.org/', ''),
      title: String(w.display_name || '').replace(/<[^>]*>/g, ''), abstract: abstractFrom(w.abstract_inverted_index),
      authors: authors.slice(0, 8), authorCount: authors.length, journal: loc.source && loc.source.display_name,
      type: w.type, date: w.publication_date, year: w.publication_year, doi: doi,
      url: doi ? 'https://doi.org/' + doi : (loc.landing_page_url || ''), oa: oa.is_oa, oaUrl: oa.is_oa ? oa.oa_url : '',
      cited: w.cited_by_count, tags: (w.topics || []).map(function (t) { return t && t.display_name; }).filter(Boolean).slice(0, 3)
    });
  }
  function searchWorld() {
    var q = state.q.trim().replace(/^"(.*)"$/, '$1');
    if (!q) return;
    els.worldBtn.disabled = true; els.worldBtnText.textContent = 'Searching\u2026';
    var u = OA_API + '?search=' + encodeURIComponent(q) + '&filter=' + encodeURIComponent('type:article') + '&per_page=24&select=' + OA_SELECT;
    fetch(u, { headers: { Accept: 'application/json' } }).then(function (r) {
      if (r.status === 429) throw new Error('limit');
      if (!r.ok) throw new Error('http');
      return r.json();
    }).then(function (d) {
      var tokens = tokenise(q), list = (d.results || []).map(fromOpenAlex).filter(Boolean);
      worldFor = state.q.trim();
      els.worldGrid.textContent = '';
      els.worldGrid.className = 'ar-grid' + (state.view === 'list' ? ' is-list' : '');
      if (!list.length) { els.worldNote.textContent = 'No published research found for \u201c' + q + '\u201d. Try different words.'; }
      else {
        els.worldNote.textContent = (list.length === 1 ? 'Top result' : 'Top ' + list.length + ' results') + ' from the OpenAlex catalogue, by relevance. These are not part of the library above.';
        list.forEach(function (a) { els.worldGrid.appendChild(card(a, { tokens: tokens })); });
      }
      els.worldBtn.disabled = false; els.worldBtnText.textContent = 'Search again';
    }).catch(function (e) {
      els.worldBtn.disabled = false; els.worldBtnText.textContent = 'Try again';
      els.worldNote.textContent = e.message === 'limit'
        ? 'The worldwide search has reached its free daily limit from your network. Please try again later.'
        : 'Could not reach the OpenAlex catalogue. Check your connection and try again.';
    });
  }
  els.worldBtn.addEventListener('click', searchWorld);

  /* ---------- state <-> controls <-> URL ---------- */
  function syncControls() {
    els.q.value = state.q; els.journal.value = state.journal; els.year.value = state.year;
    els.access.value = state.access; els.type.value = state.type; els.sort.value = state.sort;
    els.clear.hidden = !state.q;
    els.viewGrid.classList.toggle('is-on', state.view === 'grid'); els.viewGrid.setAttribute('aria-pressed', String(state.view === 'grid'));
    els.viewList.classList.toggle('is-on', state.view === 'list'); els.viewList.setAttribute('aria-pressed', String(state.view === 'list'));
    var n = filterN();
    els.filterCount.hidden = !n; els.filterCount.textContent = n || '';
    if (n) setFiltersOpen(true);
  }
  function filterN() { return (state.journal ? 1 : 0) + (state.year ? 1 : 0) + (state.access ? 1 : 0) + (state.type ? 1 : 0); }
  function setFiltersOpen(open) {
    els.filters.hidden = !open; els.filterBtn.setAttribute('aria-expanded', String(open));
    els.filterBtn.classList.toggle('is-on', open);
  }
  function syncUrl() {
    var p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.topic) p.set('topic', state.topic);
    if (state.journal) p.set('journal', state.journal);
    if (state.year) p.set('year', state.year);
    if (state.access) p.set('access', state.access);
    if (state.type) p.set('type', state.type);
    if (sortTouched && state.sort !== 'new') p.set('sort', state.sort);
    var qs = p.toString();
    try { history.replaceState(history.state, '', location.pathname + (qs ? '?' + qs : '') + location.hash); } catch (e) {}
  }
  function update() {
    els.clear.hidden = !state.q;
    var n = filterN(); els.filterCount.hidden = !n; els.filterCount.textContent = n || '';
    renderChips(); renderFeatured(); renderResults(); syncUrl();
  }
  function resetAll() {
    state = { q: '', topic: '', journal: '', year: '', access: '', type: '', sort: 'new', shown: PAGE_SIZE, view: state.view };
    sortTouched = false; worldFor = ''; syncControls(); update();
  }
  function readUrl() {
    var p = new URLSearchParams(location.search);
    state.q = (p.get('q') || '').slice(0, 120);
    var t = p.get('topic') || ''; state.topic = topicList.some(function (x) { return x.id === t; }) ? t : '';
    state.journal = p.get('journal') || ''; state.year = /^\d{4}$/.test(p.get('year') || '') ? p.get('year') : '';
    state.access = p.get('access') === 'oa' ? 'oa' : '';
    state.type = (p.get('type') === 'article' || p.get('type') === 'preprint') ? p.get('type') : '';
    var s = p.get('sort');
    if (s === 'rel' || s === 'cited') { state.sort = s; sortTouched = true; } else if (state.q) state.sort = 'rel';
    try { var v = localStorage.getItem('ar-view'); if (v === 'list' || v === 'grid') state.view = v; } catch (e) {}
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
  [['journal', els.journal], ['year', els.year], ['access', els.access], ['type', els.type]].forEach(function (x) {
    x[1].addEventListener('change', function () { state[x[0]] = x[1].value; state.shown = PAGE_SIZE; update(); });
  });
  els.sort.addEventListener('change', function () { state.sort = els.sort.value; sortTouched = true; update(); });
  els.more.addEventListener('click', function () { state.shown += PAGE_SIZE; renderResults(); });
  els.reset.addEventListener('click', resetAll);
  els.filterBtn.addEventListener('click', function () { setFiltersOpen(els.filters.hidden); });
  function setView(v) {
    state.view = v; try { localStorage.setItem('ar-view', v); } catch (e) {}
    syncControls(); els.worldGrid.className = 'ar-grid' + (v === 'list' ? ' is-list' : ''); renderResults();
  }
  els.viewGrid.addEventListener('click', function () { setView('grid'); });
  els.viewList.addEventListener('click', function () { setView('list'); });
  document.addEventListener('keydown', function (e) {
    if (e.key === '/' && !/^(input|textarea|select)$/i.test((e.target.tagName || '')) && !e.ctrlKey && !e.metaKey) {
      e.preventDefault(); els.q.focus(); els.q.select();
    } else if (e.key === 'Escape' && document.activeElement === els.q) {
      if (els.q.value) els.clear.click(); else els.q.blur();
    }
  });

  /* ---------- live data ---------- */
  function setStatus(kind, text) { els.live.className = 'nc-live is-' + kind; els.status.textContent = text; }
  var lastState = null;
  function statusText() {
    return lastState && lastState.generatedAt ? 'Library updated ' + C.ago(lastState.generatedAt) : 'Waiting for the first update';
  }

  var pinnedPromise = fetch('data/featured.json?v=' + Math.floor(Date.now() / 60000), { cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : { featured: [] }; }).catch(function () { return { featured: [] }; });

  var feed = new C.Feed({
    url: 'data/research.json', trendingUrl: null, interval: 600000,
    prepare: function (raw) { return paper(raw); },
    onData: function (st, info) {
      lastState = st; meta = { generatedAt: st.generatedAt };
      all = st.articles; topicList = st.topics || [];
      if (!info.first && info.newItems.length) {
        info.newItems.forEach(function (a) { newIds.add(a.id); });
        C.toast(info.newItems.length + (info.newItems.length === 1 ? ' new paper' : ' new papers') + ' added', {
          action: { label: 'Show newest', run: function () { resetAll(); window.scrollTo({ top: 0, behavior: 'smooth' }); } }
        });
      }
      var go = function () {
        fillFilters(); renderStats(); renderTopics(); renderFoot();
        if (!ready) { readUrl(); ready = true; }
        syncControls(); update();
      };
      if (info.first) pinnedPromise.then(function (p) {
        pinned = ((p && p.featured) || []).map(function (a) { a.pick = true; return paper(a); }).filter(Boolean)
          .sort(function (x, y) { return y._ts - x._ts; });
        go();
      }); else go();
    },
    onStatus: function (kind, st, manual) {
      lastState = st;
      if (kind === 'loading') {
        els.refresh.classList.add('is-busy'); els.refresh.disabled = true;
        if (manual) setStatus('busy', 'Checking for new research…');
        return;
      }
      els.refresh.classList.remove('is-busy'); els.refresh.disabled = false;
      if (kind === 'error') {
        setStatus('error', 'Couldn\u2019t reach the research library \u2014 will retry');
        if (!all.length) {
          els.grid.textContent = '';
          var s = C.el('div', 'nc-empty');
          s.appendChild(C.el('i', 'fas fa-graduation-cap'));
          s.appendChild(C.el('strong', null, 'The research library is being prepared.'));
          s.appendChild(C.el('span', null, 'It appears after the first scheduled update. Please check back shortly.'));
          els.grid.appendChild(s);
        }
        return;
      }
      setStatus('ok', statusText());
      if (kind === 'same' && manual) C.toast('You\u2019re up to date \u2014 no new research yet');
    }
  });
  els.refresh.addEventListener('click', function () { feed.refresh(true); });
  els.auto.addEventListener('change', function () { feed.setAuto(els.auto.checked); });
  setInterval(function () { if (lastState && lastState.generatedAt && !els.refresh.disabled) setStatus('ok', statusText()); }, 30000);
  feed.start();
})();
