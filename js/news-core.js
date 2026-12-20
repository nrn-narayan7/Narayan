/* Shared helpers + live-refresh engine for the News and Articles pages.
 *
 *   NewsCore.Feed   loads data/articles.json + data/trending.json, then keeps
 *                   checking for newer data (every few minutes, when the tab
 *                   becomes visible again, and on demand via refresh()).
 *   Everything else is small, safe DOM helpers (no innerHTML with remote text).
 *
 * The JSON files are rebuilt by scripts/update-news.mjs (GitHub Action, every
 * 30 minutes). A visitor's browser picks the new files up automatically.
 */
(function (w) {
  'use strict';
  var C = {};

  C.SECTION_LABEL = { nepal: 'Nepal', world: 'World', tech: 'Technology', geo: 'Geomatics & GIS', pick: 'Editor\u2019s pick' };

  /* ---------- tiny DOM helpers ---------- */
  C.el = function (tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  C.safeUrl = function (u) {
    try {
      var x = new URL(u, location.href);
      return (x.protocol === 'http:' || x.protocol === 'https:') ? x.href : '';
    } catch (e) { return ''; }
  };
  C.norm = function (s) {
    return String(s || '').normalize('NFC').replace(/[\u200b-\u200d\ufeff]/g, '').toLowerCase();
  };

  /* ---------- time ---------- */
  var rtf = (typeof Intl !== 'undefined' && Intl.RelativeTimeFormat) ? new Intl.RelativeTimeFormat('en', { numeric: 'auto' }) : null;
  C.ago = function (iso) {
    var t = typeof iso === 'number' ? iso : Date.parse(iso);
    if (isNaN(t)) return '';
    var diff = (t - Date.now()) / 1000, abs = Math.abs(diff);
    if (abs < 45 || diff > 0) return 'just now';  // future timestamps (clock skew) read as "just now"
    if (!rtf) return new Date(t).toLocaleDateString();
    if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
    if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
    if (abs < 86400 * 7) return rtf.format(Math.round(diff / 86400), 'day');
    return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  };
  C.fullDate = function (iso) {
    var d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  };

  /* ---------- article normalisation ---------- */
  C.prepare = function (a, pick) {
    var url = C.safeUrl(a.url);
    if (!url || !a.title) return null;
    var o = {
      id: a.id || url, title: String(a.title), summary: String(a.summary || ''), url: url,
      image: C.safeUrl(a.image || ''), source: String(a.source || (pick ? 'Narayan Tripathi' : '')),
      section: pick ? 'pick' : (a.section || 'nepal'), lang: a.lang || 'en', date: a.date || '', pick: !!pick,
      coverage: a.coverage || 0, outlets: a.outlets || []
    };
    o._t = C.norm(o.title); o._s = C.norm(o.summary); o._src = C.norm(o.source);
    o._ts = Date.parse(o.date) || 0;
    return o;
  };

  /* ---------- visual atoms ---------- */
  C.hue = function (str) {
    var h = 0; str = String(str || '');
    for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 360;
    return h;
  };
  C.badge = function (name) {
    var b = C.el('span', 'nc-badge', (String(name || '?').trim().charAt(0) || '?').toUpperCase());
    b.style.setProperty('--h', C.hue(name));
    b.setAttribute('aria-hidden', 'true');
    return b;
  };

  /* An <a> that holds a lazy image and falls back to a coloured placeholder. */
  C.thumb = function (a, cls) {
    var box = C.el('a', 'nc-thumb ' + (cls || ''));
    box.href = a.url; box.target = '_blank'; box.rel = 'noopener noreferrer'; box.tabIndex = -1;
    box.setAttribute('aria-hidden', 'true');
    var ph = C.el('span', 'nc-thumb__ph nc-sec-' + a.section);
    ph.style.setProperty('--h', C.hue(a.source));
    ph.appendChild(C.el('span', 'nc-thumb__letter', (a.source || '?').trim().charAt(0).toUpperCase()));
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
  };

  C.link = function (text, url, cls) {
    var a = C.el('a', cls, text);
    a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    return a;
  };

  /* Wrap query matches in <mark> (text nodes only, never innerHTML). */
  C.highlight = function (node, text, tokens) {
    node.textContent = '';
    if (!tokens || !tokens.length) { node.textContent = text; return; }
    var re = new RegExp('(' + tokens.map(function (t) { return t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }).join('|') + ')', 'gi');
    var last = 0, m;
    while ((m = re.exec(text))) {
      if (!m[0]) { re.lastIndex++; continue; }
      if (m.index > last) node.appendChild(document.createTextNode(text.slice(last, m.index)));
      node.appendChild(C.el('mark', null, m[0]));
      last = m.index + m[0].length;
    }
    if (last < text.length) node.appendChild(document.createTextNode(text.slice(last)));
  };

  /* Shared meta line: source badge · source · time · coverage */
  C.meta = function (a, cls) {
    var m = C.el('div', cls || 'nc-meta');
    m.appendChild(C.badge(a.source));
    m.appendChild(C.el('span', 'nc-meta__src', a.source));
    if (a.date) {
      var t = C.el('time', 'nc-meta__time', C.ago(a.date)); t.dateTime = a.date; t.title = C.fullDate(a.date);
      t.setAttribute('data-ts', a._ts || Date.parse(a.date) || '');
      m.appendChild(t);
    }
    if (a.coverage > 1) {
      var c = C.el('span', 'nc-meta__cov', '\uD83D\uDD25 ' + a.coverage + ' outlets');
      c.title = 'Also reported by: ' + (a.outlets || []).join(', ');
      m.appendChild(c);
    }
    return m;
  };

  /* Standard card. opts: tokens (search words), compact, isNew */
  C.card = function (a, opts) {
    opts = opts || {};
    var c = C.el('article', 'nc-card' + (opts.compact ? ' nc-card--compact' : '') + (opts.isNew ? ' is-new' : ''));
    c.appendChild(C.thumb(a));
    var body = C.el('div', 'nc-card__body');
    var top = C.el('div', 'nc-card__top');
    top.appendChild(C.el('span', 'nc-tag nc-sec-' + a.section, C.SECTION_LABEL[a.section] || a.section));
    if (opts.isNew) top.appendChild(C.el('span', 'nc-new', 'New'));
    body.appendChild(top);
    var h = C.el('h3', 'nc-card__title');
    var l = C.el('a'); l.href = a.url; l.target = '_blank'; l.rel = 'noopener noreferrer';
    C.highlight(l, a.title, opts.tokens); h.appendChild(l); body.appendChild(h);
    if (a.summary && !opts.compact) {
      var p = C.el('p', 'nc-card__sum'); C.highlight(p, a.summary, opts.tokens); body.appendChild(p);
    }
    var foot = C.el('div', 'nc-card__foot');
    foot.appendChild(C.meta(a));
    var read = C.link('Read', a.url, 'nc-card__read');
    read.setAttribute('aria-label', 'Read on ' + a.source);
    read.appendChild(C.el('span', 'nc-arrow', ' \u2197'));
    foot.appendChild(read);
    body.appendChild(foot);
    c.appendChild(body);
    return c;
  };

  /* Image-led hero tile. size: 'lg' | 'sm' */
  C.hero = function (a, size, opts) {
    opts = opts || {};
    var h = C.el('article', 'nc-hero nc-hero--' + (size || 'lg') + (opts.isNew ? ' is-new' : ''));
    h.appendChild(C.thumb(a, 'nc-hero__img'));
    h.appendChild(C.el('div', 'nc-hero__shade'));
    var body = C.el('div', 'nc-hero__body');
    var top = C.el('div', 'nc-card__top');
    top.appendChild(C.el('span', 'nc-tag nc-sec-' + a.section, C.SECTION_LABEL[a.section] || a.section));
    if (opts.label) top.appendChild(C.el('span', 'nc-hero__label', opts.label));
    body.appendChild(top);
    var t = C.el('h2', 'nc-hero__title');
    var l = C.el('a'); l.href = a.url; l.target = '_blank'; l.rel = 'noopener noreferrer'; l.textContent = a.title;
    t.appendChild(l); body.appendChild(t);
    if (a.summary && size === 'lg') body.appendChild(C.el('p', 'nc-hero__sum', a.summary));
    body.appendChild(C.meta(a, 'nc-meta nc-meta--on-dark'));
    h.appendChild(body);
    return h;
  };

  /* Keep every "x minutes ago" label honest without re-rendering. */
  C.tickTimes = function () {
    var nodes = document.querySelectorAll('time[data-ts]');
    for (var i = 0; i < nodes.length; i++) {
      var ts = Number(nodes[i].getAttribute('data-ts'));
      if (ts) nodes[i].textContent = C.ago(ts);
    }
  };
  setInterval(C.tickTimes, 60000);

  /* ---------- toast ---------- */
  C.toast = function (msg, opts) {
    opts = opts || {};
    var host = document.getElementById('nc-toasts');
    if (!host) { host = C.el('div', 'nc-toasts'); host.id = 'nc-toasts'; host.setAttribute('role', 'status'); host.setAttribute('aria-live', 'polite'); document.body.appendChild(host); }
    var t = C.el('div', 'nc-toast');
    t.appendChild(C.el('span', 'nc-toast__dot'));
    t.appendChild(C.el('span', null, msg));
    if (opts.action) {
      var b = C.el('button', 'nc-toast__btn', opts.action.label); b.type = 'button';
      b.addEventListener('click', function () { opts.action.run(); t.remove(); });
      t.appendChild(b);
    }
    host.appendChild(t);
    requestAnimationFrame(function () { t.classList.add('in'); });
    setTimeout(function () { t.classList.remove('in'); setTimeout(function () { t.remove(); }, 400); }, opts.ms || 6000);
  };

  /* ---------- live feed ---------- */
  function getJson(url) {
    return fetch(url, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error(url + ' ' + r.status);
      return r.json();
    });
  }

  /**
   * new C.Feed({ interval, onData(state, info), onStatus(status, state) })
   *   state = { articles:[], trending:{nepal,nepali,world}|null, generatedAt, checkedAt }
   *   info  = { first, changed, newItems:[article...] }
   *   status: 'loading' | 'ok' | 'same' | 'error'
   */
  function Feed(opts) {
    this.interval = opts.interval || 180000;
    this.onData = opts.onData || function () {};
    this.onStatus = opts.onStatus || function () {};
    this.url = opts.url || 'data/articles.json';
    this.trendingUrl = opts.trendingUrl === undefined ? 'data/trending.json' : opts.trendingUrl;   // null = none
    this.prepare = opts.prepare || function (a) { return C.prepare(a, false); };
    this.state = { articles: [], trending: null, generatedAt: null, checkedAt: null, featured: [] };
    this.seen = null;
    this.busy = false;
    this.auto = true;
    this.timer = null;
    var self = this;
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && self.auto && self.state.checkedAt && Date.now() - self.state.checkedAt > 90000) self.refresh(false);
    });
    w.addEventListener('online', function () { self.refresh(false); });
  }

  Feed.prototype.start = function () {
    var self = this;
    this.refresh(false);
    clearInterval(this.timer);
    this.timer = setInterval(function () { if (self.auto && !document.hidden) self.refresh(false); }, this.interval);
  };

  Feed.prototype.setAuto = function (on) { this.auto = !!on; };

  Feed.prototype.refresh = function (manual) {
    var self = this;
    if (this.busy) return Promise.resolve();
    this.busy = true;
    this.onStatus('loading', this.state, manual);
    // A fresh cache-buster per minute (auto) or per click (manual) bypasses CDN caching of the JSON.
    var v = manual ? Date.now() : Math.floor(Date.now() / 60000);
    return Promise.all([
      getJson(self.url + '?v=' + v),
      self.trendingUrl ? getJson(self.trendingUrl + '?v=' + v).catch(function () { return null; }) : Promise.resolve(null)
    ]).then(function (res) {
      var data = res[0], trend = res[1];
      var first = self.seen === null;
      var articles = (data.articles || []).map(self.prepare).filter(Boolean);
      var newItems = [];
      if (first) { self.seen = new Set(articles.map(function (a) { return a.id; })); }
      else {
        articles.forEach(function (a) { if (!self.seen.has(a.id)) { newItems.push(a); self.seen.add(a.id); } });
      }
      var changed = first || data.generatedAt !== self.state.generatedAt || newItems.length > 0;
      var prevGen = self.state.generatedAt;
      self.state = {
        articles: articles, trending: trend, generatedAt: data.generatedAt || null,
        featured: data.featured || [], sources: data.sources || [], topics: data.topics || [], checkedAt: Date.now()
      };
      self.busy = false;
      if (changed) self.onData(self.state, { first: first, changed: true, newItems: newItems, prevGen: prevGen });
      self.onStatus(changed ? 'ok' : 'same', self.state, manual);
    }).catch(function (e) {
      self.busy = false;
      self.onStatus('error', self.state, manual);
    });
  };

  C.Feed = Feed;
  w.NewsCore = C;
})(window);
