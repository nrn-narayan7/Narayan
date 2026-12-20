/* Home page "Latest News": three live headlines (Nepal, World, Tech/GIS) from data/articles.json.
   Uses the same NewsCore.Feed as the News and Articles pages, so it also refreshes by itself. */
(function () {
  'use strict';
  var C = window.NewsCore;
  var grid = document.getElementById('hn-grid');
  var sec = document.getElementById('home-news');
  if (!C || !grid) return;
  var status = document.getElementById('hn-status');
  var live = document.getElementById('hn-live');

  function pick(list, filter, used) {
    var best = null;
    // Newest article that has a picture; otherwise just the newest.
    for (var pass = 0; pass < 2 && !best; pass++) {
      for (var i = 0; i < list.length; i++) {
        var a = list[i];
        if (used[a.id] || !filter(a) || (pass === 0 && !a.image)) continue;
        best = a; break;
      }
    }
    if (best) used[best.id] = 1;
    return best;
  }

  function render(st) {
    var list = st.articles.slice().sort(function (x, y) { return y._ts - x._ts; });
    var used = {};
    var picks = [
      pick(list, function (a) { return a.section === 'nepal' && a.lang === 'en'; }, used),
      pick(list, function (a) { return a.section === 'world'; }, used),
      pick(list, function (a) { return a.section === 'geo' || a.section === 'tech'; }, used)
    ].filter(Boolean);
    if (!picks.length) { if (sec) sec.hidden = true; return; }
    grid.textContent = '';
    picks.forEach(function (a) { grid.appendChild(C.card(a, { compact: false })); });
    if (sec) sec.hidden = false;
  }

  var state = null;
  new C.Feed({
    interval: 300000,
    onData: function (st) { state = st; render(st); },
    onStatus: function (kind, st) {
      state = st;
      if (kind === 'error') {
        live.className = 'nc-live is-error';
        status.textContent = state && state.generatedAt ? 'Offline \u2014 showing the last headlines' : 'Headlines unavailable right now';
        if (!state || !state.articles.length) { grid.textContent = ''; if (sec) sec.hidden = true; }
      } else if (kind !== 'loading' && st.generatedAt) {
        live.className = 'nc-live is-ok';
        status.textContent = 'Live \u00b7 updated ' + C.ago(st.generatedAt);
      }
    }
  }).start();
  C.tickTimes();
})();
