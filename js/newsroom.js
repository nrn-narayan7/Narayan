/* News page ("newsroom"): hero, ticker, trending tabs and desk rows.
   Data comes from NewsCore.Feed, which re-checks for new stories automatically. */
(function () {
  'use strict';
  var C = window.NewsCore;
  if (!C) return;
  var $ = function (id) { return document.getElementById(id); };

  var els = {
    hero: $('nw-hero'), ticker: $('nw-ticker'), track: $('nw-ticker-track'),
    tabs: $('nw-tabs'), trend: $('nw-trend-list'), rows: $('nw-rows'),
    status: $('nw-status'), live: $('nw-live'), refresh: $('nw-refresh'), auto: $('nw-auto'),
    date: $('nw-date'), foot: $('nw-foot')
  };

  var TABS = [{ key: 'nepal', label: 'Nepal' }, { key: 'nepali', label: 'नेपाली' }, { key: 'world', label: 'World' }];
  var ROWS = [
    { id: 'nepal', title: 'Nepal', sub: 'Latest from Nepal\u2019s English-language newsrooms', n: 8, q: 'section=nepal&lang=en', f: function (a) { return a.section === 'nepal' && a.lang === 'en'; } },
    { id: 'nepali', title: 'नेपाली समाचार', sub: 'नेपाली भाषाका प्रमुख अनलाइन सञ्चार माध्यमबाट', n: 8, q: 'section=nepal&lang=ne', f: function (a) { return a.section === 'nepal' && a.lang === 'ne'; } },
    { id: 'world', title: 'World', sub: 'International headlines', n: 8, q: 'section=world', f: function (a) { return a.section === 'world'; } },
    { id: 'tech', title: 'Technology', sub: 'Gadgets, software, AI and the internet', n: 4, q: 'section=tech', f: function (a) { return a.section === 'tech'; } },
    { id: 'geo', title: 'Geomatics & GIS', sub: 'Mapping, remote sensing and geospatial industry news', n: 4, q: 'section=geo', f: function (a) { return a.section === 'geo'; } }
  ];

  var active = 'nepal';
  var newIds = new Set();
  var state = null;

  /* ---------- header status ---------- */
  function setStatus(kind, text) {
    els.live.className = 'nc-live is-' + kind;
    els.status.textContent = text;
  }
  function statusText() {
    if (!state || !state.generatedAt) return 'Waiting for the first update';
    var upd = C.ago(state.generatedAt);
    return 'Live \u00b7 updated ' + upd;
  }
  function paintDate() {
    els.date.textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }

  /* ---------- pieces ---------- */
  function pickHero(st) {
    var t = st.trending || {};
    var pool = [].concat((t.nepal || []).slice(0, 6), (t.world || []).slice(0, 6), (t.nepali || []).slice(0, 4))
      .map(function (x) { return C.prepare(x, false); }).filter(Boolean);
    // enrich with section info from the archive (trending items do not carry it)
    var byId = {}; st.articles.forEach(function (a) { byId[a.id] = a; });
    pool = pool.map(function (p) { var f = byId[p.id]; if (f) { f.coverage = p.coverage; f.outlets = p.outlets; return f; } return p; });
    var withImg = pool.filter(function (p) { return p.image; });
    var base = withImg.length ? withImg : pool;
    base.sort(function (a, b) { return (b.coverage || 0) - (a.coverage || 0) || b._ts - a._ts; });
    var lead = base[0];
    if (!lead) { // no trending yet: fall back to the newest article with an image
      var newest = st.articles.filter(function (a) { return a.image; }).slice(0, 3);
      return { lead: newest[0], side: newest.slice(1, 3) };
    }
    var rest = base.filter(function (p) { return p.id !== lead.id; });
    var side = [];
    var want = lead.section === 'world' ? 'nepal' : 'world';
    var other = rest.filter(function (p) { return p.section === want; })[0];
    if (other) side.push(other);
    rest.forEach(function (p) { if (side.length < 2 && side.indexOf(p) < 0) side.push(p); });
    return { lead: lead, side: side.slice(0, 2) };
  }

  function renderHero(st) {
    els.hero.textContent = '';
    var h = pickHero(st);
    if (!h.lead) {
      var e = C.el('div', 'nc-empty');
      e.appendChild(C.el('i', 'fas fa-newspaper'));
      e.appendChild(C.el('strong', null, 'The first batch of stories is on its way.'));
      e.appendChild(C.el('span', null, 'Stories appear after the next scheduled update.'));
      els.hero.className = 'nw-hero nw-hero--empty';
      els.hero.appendChild(e);
      return [];
    }
    els.hero.className = 'nw-hero';
    var lead = C.hero(h.lead, 'lg', { label: '#1 Top story', isNew: newIds.has(h.lead.id) });
    els.hero.appendChild(lead);
    var side = C.el('div', 'nw-hero__side');
    h.side.forEach(function (s, i) { side.appendChild(C.hero(s, 'sm', { label: '#' + (i + 2), isNew: newIds.has(s.id) })); });
    if (h.side.length) els.hero.appendChild(side); else els.hero.classList.add('nw-hero--solo');
    return [h.lead.id].concat(h.side.map(function (s) { return s.id; }));
  }

  function renderTicker(st) {
    var latest = st.articles.slice().sort(function (a, b) { return b._ts - a._ts; }).slice(0, 14);
    if (!latest.length) { els.ticker.hidden = true; return; }
    els.ticker.hidden = false;
    els.track.textContent = '';
    function pass(hidden) {
      var g = C.el('div', 'nw-ticker__group');
      if (hidden) g.setAttribute('aria-hidden', 'true');
      latest.forEach(function (a) {
        var l = C.link(a.title, a.url, 'nw-ticker__item');
        if (hidden) l.tabIndex = -1;
        l.insertBefore(C.el('span', 'nw-ticker__src', a.source), l.firstChild);
        g.appendChild(l);
      });
      return g;
    }
    els.track.appendChild(pass(false));
    els.track.appendChild(pass(true));        // duplicate for a seamless loop
    els.track.style.setProperty('--dur', Math.max(60, latest.length * 6) + 's');
  }

  function renderTabs(st) {
    var t = st.trending || {};
    els.tabs.textContent = '';
    TABS.forEach(function (tab) {
      var b = C.el('button', 'nw-tab' + (tab.key === active ? ' active' : ''), tab.label);
      b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', tab.key === active ? 'true' : 'false');
      if (!(t[tab.key] && t[tab.key].length)) b.classList.add('is-empty');
      b.addEventListener('click', function () { active = tab.key; renderTabs(st); renderTrend(st); });
      els.tabs.appendChild(b);
    });
  }

  function renderTrend(st) {
    var list = ((st.trending || {})[active] || []);
    var byId = {}; st.articles.forEach(function (a) { byId[a.id] = a; });
    els.trend.textContent = '';
    if (!list.length) {
      var e = C.el('li', 'nc-empty');
      e.appendChild(C.el('strong', null, 'No trending stories yet.'));
      e.appendChild(C.el('span', null, 'This list fills in after the next update.'));
      els.trend.appendChild(e); return;
    }
    list.slice(0, 10).forEach(function (raw) {
      var a = byId[raw.id] || C.prepare(raw, false); if (!a) return;
      a.coverage = raw.coverage || a.coverage; a.outlets = raw.outlets || a.outlets;
      var li = C.el('li', 'nw-trend__item' + (newIds.has(a.id) ? ' is-new' : ''));
      var body = C.el('div', 'nw-trend__body');
      var t = C.el('a', 'nw-trend__title', a.title); t.href = a.url; t.target = '_blank'; t.rel = 'noopener noreferrer';
      body.appendChild(t);
      body.appendChild(C.meta(a));
      li.appendChild(body);
      li.appendChild(C.thumb(a, 'nw-trend__img'));
      els.trend.appendChild(li);
    });
  }

  function renderRows(st, skip) {
    els.rows.textContent = '';
    var sorted = st.articles.slice().sort(function (a, b) { return b._ts - a._ts; });
    ROWS.forEach(function (row) {
      var items = sorted.filter(function (a) { return row.f(a) && skip.indexOf(a.id) < 0; }).slice(0, row.n);
      if (!items.length) return;
      var sec = C.el('section', 'nw-block nw-row nw-row--' + row.id);
      var head = C.el('div', 'nw-block__head');
      var tx = C.el('div');
      tx.appendChild(C.el('h2', null, row.title));
      tx.appendChild(C.el('p', null, row.sub));
      head.appendChild(tx);
      sec.appendChild(head);
      var grid = C.el('div', 'nw-grid');
      items.forEach(function (a) { grid.appendChild(C.card(a, { isNew: newIds.has(a.id) })); });
      sec.appendChild(grid);
      els.rows.appendChild(sec);
    });
  }

  function renderAll(st) {
    var used = renderHero(st);
    renderTicker(st);
    renderTabs(st);
    renderTrend(st);
    renderRows(st, used);
  }

  /* ---------- live feed wiring ---------- */
  var feed = new C.Feed({
    interval: 180000,
    onData: function (st, info) {
      state = st; C.shared = st;
      if (!info.first && info.newItems.length) {
        info.newItems.forEach(function (a) { newIds.add(a.id); });
        C.toast(info.newItems.length + (info.newItems.length === 1 ? ' new story' : ' new stories') + ' added', {
          action: { label: 'View', run: function () { window.scrollTo({ top: 0, behavior: 'smooth' }); } }
        });
      }
      renderAll(st);
    },
    onStatus: function (kind, st, manual) {
      state = st;
      if (kind === 'loading') {
        els.refresh.classList.add('is-busy'); els.refresh.disabled = true;
        if (manual) setStatus('busy', 'Checking for new stories…');
        return;
      }
      els.refresh.classList.remove('is-busy'); els.refresh.disabled = false;
      if (kind === 'error') { setStatus('error', 'Couldn\u2019t reach the news data \u2014 will retry'); return; }
      setStatus('ok', statusText());
      if (kind === 'same' && manual) C.toast('You\u2019re up to date \u2014 no new stories yet');
    }
  });

  els.refresh.addEventListener('click', function () { feed.refresh(true); });
  els.auto.addEventListener('change', function () { feed.setAuto(els.auto.checked); });
  setInterval(function () { if (state && state.generatedAt && !els.refresh.disabled) setStatus('ok', statusText()); }, 30000);
  paintDate();
  feed.start();
})();
