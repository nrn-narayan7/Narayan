/* Trending block on the News page: reads data/trending.json
   (rebuilt by scripts/update-news.mjs). Each story opens on the publisher's own site. */
(function () {
  'use strict';
  var root = document.getElementById('trending');
  if (!root) return;

  var TABS = [
    { key: 'nepal', label: 'Nepal' },
    { key: 'nepali', label: 'नेपाली' },
    { key: 'world', label: 'World' }
  ];
  var data = null, active = 'nepal';
  var tabsEl = document.getElementById('tr-tabs');
  var bodyEl = document.getElementById('tr-body');
  var stampEl = document.getElementById('tr-stamp');

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }
  function safeUrl(u) {
    try { var x = new URL(u, location.href); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch (e) { return ''; }
  }
  var rtf = (typeof Intl !== 'undefined' && Intl.RelativeTimeFormat) ? new Intl.RelativeTimeFormat('en', { numeric: 'auto' }) : null;
  function ago(iso) {
    var t = Date.parse(iso); if (isNaN(t)) return '';
    var diff = (t - Date.now()) / 1000, abs = Math.abs(diff);
    if (!rtf) return new Date(t).toLocaleDateString();
    if (abs < 3600) return rtf.format(Math.round(diff / 60) || 0, 'minute');
    if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
    return rtf.format(Math.round(diff / 86400), 'day');
  }
  function link(text, url, cls) {
    var a = el('a', cls, text);
    a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    return a;
  }
  function badge(item) {
    if (!item.coverage || item.coverage < 2) return null;
    var b = el('span', 'tr-badge', '🔥 ' + item.coverage + ' outlets');
    b.title = 'Also reported by: ' + (item.outlets || []).join(', ');
    return b;
  }
  function meta(item) {
    var m = el('div', 'tr-meta');
    m.appendChild(el('span', 'tr-src', item.source));
    if (item.date) { var t = el('time', null, ago(item.date)); t.dateTime = item.date; m.appendChild(t); }
    var b = badge(item); if (b) m.appendChild(b);
    return m;
  }

  function lead(item) {
    var url = safeUrl(item.url);
    var c = el('article', 'tr-lead');
    var img = el('a', 'tr-lead__img'); img.href = url; img.target = '_blank'; img.rel = 'noopener noreferrer'; img.tabIndex = -1; img.setAttribute('aria-hidden', 'true');
    img.appendChild(el('span', 'tr-lead__ph', (item.source || '?').charAt(0)));
    var src = safeUrl(item.image);
    if (src) {
      var i = new Image(); i.alt = ''; i.loading = 'lazy'; i.referrerPolicy = 'no-referrer';
      i.onload = function () { img.classList.add('has-img'); };
      i.onerror = function () { i.remove(); };
      i.src = src; img.appendChild(i);
    }
    c.appendChild(img);
    var b = el('div', 'tr-lead__body');
    b.appendChild(el('span', 'tr-rank', '#1 trending'));
    var h = el('h3'); h.appendChild(link(item.title, url)); b.appendChild(h);
    if (item.summary) b.appendChild(el('p', null, item.summary));
    b.appendChild(meta(item));
    c.appendChild(b);
    return c;
  }

  function render() {
    var list = (data && data[active]) || [];
    bodyEl.textContent = '';
    Array.prototype.forEach.call(tabsEl.children, function (b) {
      var on = b.dataset.key === active;
      b.classList.toggle('active', on); b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (!list.length) {
      var e = el('div', 'tr-empty');
      e.appendChild(el('strong', null, 'No trending stories yet.'));
      e.appendChild(el('span', null, 'This list fills in after the next scheduled update.'));
      bodyEl.appendChild(e); return;
    }
    var wrap = el('div', 'tr-layout');
    wrap.appendChild(lead(list[0]));
    var ol = el('ol', 'tr-list'); ol.start = 2;
    list.slice(1).forEach(function (item) {
      var url = safeUrl(item.url); if (!url) return;
      var li = el('li', 'tr-item');
      var box = el('div');
      box.appendChild(link(item.title, url, 'tr-item__title'));
      box.appendChild(meta(item));
      li.appendChild(box);
      ol.appendChild(li);
    });
    wrap.appendChild(ol);
    bodyEl.appendChild(wrap);
  }

  TABS.forEach(function (t) {
    var b = el('button', 'tr-tab', t.label);
    b.type = 'button'; b.dataset.key = t.key; b.setAttribute('role', 'tab');
    b.addEventListener('click', function () { active = t.key; render(); });
    tabsEl.appendChild(b);
  });

  fetch('data/trending.json', { cache: 'no-cache' })
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(function (d) {
      data = d;
      if (!(d.nepal && d.nepal.length)) {
        var first = TABS.filter(function (t) { return d[t.key] && d[t.key].length; })[0];
        if (first) active = first.key;
      }
      if (d.generatedAt && stampEl) {
        stampEl.textContent = 'Updated ' + new Date(d.generatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
      }
      render();
    })
    .catch(function () {
      bodyEl.textContent = '';
      var e = el('div', 'tr-empty'); e.appendChild(el('strong', null, 'Trending stories could not be loaded.'));
      e.appendChild(el('span', null, 'Please refresh the page in a moment.')); bodyEl.appendChild(e);
    });
})();
