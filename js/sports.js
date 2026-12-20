/* Sports page.
   Data flow:
     1. data/sports.json  — snapshot built by scripts/update-sports.mjs (first paint + fallback).
     2. While you watch, leagues that have live games are refreshed straight from ESPN every 30 s.
   Favourites (sports + teams) live in this browser's localStorage and pull matching games to the top. */
(function () {
  'use strict';
  var C = window.NewsCore, SC = window.SportsCore;
  if (!C || !SC) return;
  var $ = function (id) { return document.getElementById(id); };
  var el = C.el;

  var SPORT = {}; SC.SPORTS.forEach(function (s) { SPORT[s.id] = s; });
  var LIVE_EVERY = 30000, SNAP_EVERY = 300000, DIRECT_RETRY = 300000;
  var FAV_KEY = 'sp-fav-v1';

  var els = {
    status: $('sp-status'), live: $('sp-live'), refresh: $('sp-refresh'), auto: $('sp-auto'), today: $('sp-today'),
    datechips: $('sp-datechips'), prev: $('sp-prev'), next: $('sp-next'), dateInput: $('sp-date-input'),
    seg: $('sp-seg'), q: $('sp-q'), tabs: $('sp-tabs'), note: $('sp-note'),
    prompt: $('sp-prompt'), promptBtn: $('sp-prompt-btn'), mine: $('sp-mine'), mineGrid: $('sp-mine-grid'), mineSub: $('sp-mine-sub'), mineNext: $('sp-mine-next'), mineEdit: $('sp-mine-edit'),
    nepal: $('sp-nepal'), nepalGrid: $('sp-nepal-grid'), nepalSub: $('sp-nepal-sub'), nepalFollow: $('sp-nepal-follow'),
    hot: $('sp-hot'), hotRow: $('sp-hot-row'), board: $('sp-board'), boardTitle: $('sp-board-title'), boardSub: $('sp-board-sub'), foot: $('sp-foot'),
    favOpen: $('sp-fav-open'), favCount: $('sp-fav-count'), fav: $('sp-fav'), favSports: $('sp-fav-sports'), favSel: $('sp-fav-selected'), favQ: $('sp-fav-q'), favList: $('sp-fav-list'), favClear: $('sp-fav-clear'),
    table: $('sp-table'), tableTitle: $('sp-table-title'), tableBody: $('sp-table-body')
  };

  /* ---------- state ---------- */
  var snap = { events: [], leagues: [], generatedAt: '' };
  var overlay = {};                 // key -> { t, ev }   events refreshed directly from ESPN
  var extra = {};                   // key -> ev           events fetched for other dates
  var extraDays = {};               // dateKey -> 'loading' | 'done'
  var cfgs = {};                    // league id -> config (static + dynamic cricket)
  SC.LEAGUES.forEach(function (l) { cfgs[l.id] = l; });
  var ui = { date: '', sport: '', st: '', q: '' };
  var lastLive = 0, directBroken = 0, snapOk = false, busy = false;
  var fav = loadFav();

  /* ---------- tiny utils ---------- */
  var pad = function (n) { return (n < 10 ? '0' : '') + n; };
  function keyOfDate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function dateFromKey(k) { var p = k.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function addDays(k, n) { var d = dateFromKey(k); d.setDate(d.getDate() + n); return keyOfDate(d); }
  var todayKey = function () { return keyOfDate(new Date()); };
  function norm(s) { return C.norm(s); }
  function fmtTime(t) { return new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
  function dayLabel(k) {
    var t = todayKey();
    if (k === t) return 'Today';
    if (k === addDays(t, -1)) return 'Yesterday';
    if (k === addDays(t, 1)) return 'Tomorrow';
    return dateFromKey(k).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  }
  function ymdOfKey(k) { return k.replace(/-/g, ''); }
  function loadFav() {
    try {
      var f = JSON.parse(localStorage.getItem(FAV_KEY) || 'null');
      if (f && Array.isArray(f.sports) && Array.isArray(f.teams)) return f;
    } catch (e) {}
    return { sports: [], teams: [] };
  }
  function saveFav() { try { localStorage.setItem(FAV_KEY, JSON.stringify(fav)); } catch (e) {} }

  /* ---------- the effective event list ---------- */
  function allEvents() {
    var map = {};
    snap.events.forEach(function (e) { map[e.lg + ':' + e.id] = e; });
    Object.keys(extra).forEach(function (k) { if (!map[k]) map[k] = extra[k]; });
    var gen = Date.parse(snap.generatedAt) || 0;
    Object.keys(overlay).forEach(function (k) { if (overlay[k].t >= gen || !map[k]) map[k] = overlay[k].ev; });
    return Object.keys(map).map(function (k) { return map[k]; });
  }
  function forDate(list, dk) {
    var tk = todayKey();
    return list.filter(function (e) {
      if (keyOfDate(new Date(e.date)) === dk) return true;
      return dk === tk && e.state === 'in';          // games that started earlier but are still going
    });
  }

  /* ---------- favourites ---------- */
  function favTeamSets() {
    var ids = {}, names = [];
    fav.teams.forEach(function (t) { if (t.k.indexOf('n:') === 0) names.push(norm(t.n)); else ids[t.k] = 1; });
    return { ids: ids, names: names };
  }
  function favMatch(e, sets) {
    if (e.kind === 'match') {
      for (var i = 0; i < e.teams.length; i++) {
        var t = e.teams[i];
        if (t.id && sets.ids[e.sport + ':' + t.id]) return 'team';
        var nm = norm(t.name);
        for (var j = 0; j < sets.names.length; j++) if (sets.names[j] && (nm === sets.names[j] || nm.indexOf(sets.names[j]) >= 0)) return 'team';
      }
    } else if (e.field) {
      for (var f = 0; f < e.field.length; f++) {
        if (sets.ids[e.sport + ':' + e.field[f].id]) return 'team';
        var fn = norm(e.field[f].name);
        for (var g = 0; g < sets.names.length; g++) if (sets.names[g] && fn.indexOf(sets.names[g]) >= 0) return 'team';
      }
    }
    return fav.sports.indexOf(e.sport) >= 0 ? 'sport' : '';
  }
  function isFavTeam(sport, t) {
    return fav.teams.some(function (f) { return f.k === sport + ':' + t.id || (f.k.indexOf('n:') === 0 && norm(t.name).indexOf(norm(f.n)) >= 0); });
  }
  function toggleTeam(sport, t) {
    var k = sport + ':' + t.id, i = -1;
    fav.teams.forEach(function (f, n) { if (f.k === k) i = n; });
    if (i >= 0) fav.teams.splice(i, 1);
    else {
      fav.teams.push({ k: k, n: t.name, l: t.logo || '', s: sport });
    }
    saveFav(); renderAll(); if (!els.fav.hidden) renderFavModal();
  }

  /* ---------- ranking & sorting ---------- */
  var STATE_RANK = { in: 0, pre: 1, post: 2 };
  function cmp(a, b) {
    return STATE_RANK[a.state] - STATE_RANK[b.state] ||
      (a.state === 'post' ? (a.date < b.date ? 1 : -1) : (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }

  /* ---------- building cards ---------- */
  function logo(t, cls) {
    var box = el('span', 'sp-logo' + (cls ? ' ' + cls : ''));
    var ini = el('span', 'sp-logo__ini', (t.abbr || t.name || '?').trim().charAt(0).toUpperCase());
    ini.style.setProperty('--h', C.hue(t.name));
    box.appendChild(ini);
    if (t.logo) {
      var im = el('img'); im.alt = ''; im.loading = 'lazy'; im.referrerPolicy = 'no-referrer'; im.src = t.logo;
      im.addEventListener('error', function () { im.remove(); });
      im.addEventListener('load', function () { ini.style.display = 'none'; });
      box.appendChild(im);
    }
    return box;
  }

  function statusPill(e) {
    var tk = todayKey(), k = keyOfDate(new Date(e.date)), p;
    if (e.state === 'in') { p = el('span', 'sp-pill sp-pill--live'); p.appendChild(el('span', 'sp-dot')); p.appendChild(document.createTextNode(' ' + (e.detail || 'Live'))); return p; }
    if (e.off) return el('span', 'sp-pill sp-pill--off', e.detail || 'Postponed');
    if (e.state === 'post') return el('span', 'sp-pill sp-pill--final', e.detail || 'Final');
    var when = fmtTime(e.date);
    if (k !== tk) when = dayLabel(k) + ' \u00b7 ' + when;
    return el('span', 'sp-pill sp-pill--pre', when);
  }

  function teamRow(e, t) {
    var r = el('div', 'sp-team' + (t.winner ? ' is-win' : (e.state === 'post' && !e.off ? ' is-lose' : '')));
    r.appendChild(logo(t));
    var nm = el('div', 'sp-team__name');
    nm.appendChild(el('span', 'sp-team__n', t.name));
    if (t.record && e.state !== 'post') nm.appendChild(el('span', 'sp-team__rec', t.record));
    r.appendChild(nm);
    if (t.id) {
      var on = isFavTeam(e.sport, t);
      var b = el('button', 'sp-star' + (on ? ' is-on' : ''), on ? '\u2605' : '\u2606'); b.type = 'button';
      b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-label', (on ? 'Unfollow ' : 'Follow ') + t.name); b.title = on ? 'Unfollow ' + t.name : 'Follow ' + t.name;
      b.addEventListener('click', function (ev) { ev.preventDefault(); toggleTeam(e.sport, t); });
      r.appendChild(b);
    }
    if (e.state !== 'pre' && !e.off) {
      // Cricket scores can be long ("363 & 9/0 (3 ov, target 342)"): keep the runs big, the detail small.
      var raw = t.score || '\u2013', m = /^(.*?)\s*\((.*)\)\s*$/.exec(raw);
      var main = m && m[1] ? m[1] : raw, detail = m && m[1] ? m[2] : '';
      var sc = el('div', 'sp-team__score' + (main.length > 6 ? ' sp-team__score--long' : ''));
      sc.appendChild(el('span', 'sp-team__main', main));
      if (detail) sc.appendChild(el('small', 'sp-team__det', detail));
      r.appendChild(sc);
    }
    return r;
  }

  function card(e, opts) {
    opts = opts || {};
    var c = el('article', 'sp-card' + (e.state === 'in' ? ' is-live' : '') + (opts.big ? ' sp-card--big' : ''));
    c.setAttribute('data-sport', e.sport);
    var top = el('div', 'sp-card__top');
    var lg = el('span', 'sp-card__lg');
    lg.appendChild(el('span', 'sp-card__ic', (SPORT[e.sport] || {}).icon || ''));
    lg.appendChild(document.createTextNode(' ' + e.league));
    top.appendChild(lg);
    top.appendChild(statusPill(e));
    c.appendChild(top);

    if (opts.tags && opts.tags.length) {
      var tg = el('div', 'sp-card__tags');
      opts.tags.forEach(function (t) { tg.appendChild(el('span', 'sp-tag sp-tag--' + t.k, t.t)); });
      c.appendChild(tg);
    }

    if (e.kind === 'field') {
      c.appendChild(el('h3', 'sp-card__title', e.name));
      if (e.session) c.appendChild(el('p', 'sp-card__sub', e.session));
      var ol = el('ol', 'sp-field');
      (e.field || []).forEach(function (f, i) {
        var li = el('li', f.winner ? 'is-win' : '');
        li.appendChild(el('span', 'sp-field__pos', String(i + 1)));
        li.appendChild(el('span', 'sp-field__name', f.name));
        if (f.score) li.appendChild(el('span', 'sp-field__score', f.score));
        ol.appendChild(li);
      });
      if (ol.children.length) c.appendChild(ol);
    } else {
      var body = el('div', 'sp-card__teams');
      e.teams.forEach(function (t) { body.appendChild(teamRow(e, t)); });
      c.appendChild(body);
      if (e.sport === 'tennis' && e.teams[0].line.length) {
        var sets = el('div', 'sp-sets');
        e.teams.forEach(function (t) { sets.appendChild(el('div', null, t.line.join('  '))); });
        c.appendChild(sets);
      }
      if (e.sport === 'cricket' && (e.long || e.summary)) c.appendChild(el('p', 'sp-card__sub', e.summary || e.long));
    }

    var meta = [];
    if (e.note && e.kind !== 'field') meta.push(e.note);
    if (e.venue) meta.push(e.venue);
    if (e.tv && e.tv.length) meta.push('\uD83D\uDCFA ' + e.tv.join(', '));
    if (meta.length) c.appendChild(el('p', 'sp-card__meta', meta.join(' \u00b7 ')));
    if (e.link) {
      var a = el('a', 'sp-card__link', 'Match centre \u2197'); a.href = e.link; a.target = '_blank'; a.rel = 'noopener noreferrer'; c.appendChild(a);
    }
    return c;
  }

  /* ---------- rendering ---------- */
  function visible() {
    var q = norm(ui.q);
    var list = forDate(allEvents(), ui.date);
    return list.filter(function (e) {
      if (ui.sport === 'np') { if (!SC.isNepal(e)) return false; }
      else if (ui.sport === '*' ? favMatchAny(e) === '' : (ui.sport && e.sport !== ui.sport)) return false;
      if (ui.st && e.state !== ui.st) return false;
      if (q) {
        var hay = norm(e.league + ' ' + (e.name || '') + ' ' + (e.teams || []).map(function (t) { return t.name + ' ' + t.abbr; }).join(' ') + ' ' + (e.field || []).map(function (f) { return f.name; }).join(' '));
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }
  var _sets = null;
  function favMatchAny(e) { return favMatch(e, _sets || (_sets = favTeamSets())); }

  function renderDates() {
    var t = todayKey(), keys = [addDays(t, -1), t, addDays(t, 1)];
    if (keys.indexOf(ui.date) < 0) keys = [addDays(ui.date, -1), ui.date, addDays(ui.date, 1)];
    els.datechips.textContent = '';
    keys.forEach(function (k) {
      var b = el('button', 'sp-chip' + (k === ui.date ? ' is-on' : ''), dayLabel(k)); b.type = 'button';
      b.setAttribute('aria-pressed', String(k === ui.date));
      b.addEventListener('click', function () { setDate(k); });
      els.datechips.appendChild(b);
    });
    els.dateInput.value = ui.date;
  }

  function renderTabs(dayList) {
    var counts = {}, liveBy = {};
    dayList.forEach(function (e) { counts[e.sport] = (counts[e.sport] || 0) + 1; if (e.state === 'in') liveBy[e.sport] = (liveBy[e.sport] || 0) + 1; });
    els.tabs.textContent = '';
    var defs = [{ id: '', label: 'All sports', icon: '\uD83C\uDF10' }];
    if (fav.sports.length || fav.teams.length) defs.push({ id: '*', label: 'Favourites', icon: '\u2605' });
    defs.push({ id: 'np', label: 'Nepal', icon: '\uD83C\uDFD4\uFE0F' });
    SC.SPORTS.slice().sort(function (a, b) {
      var fa = fav.sports.indexOf(a.id) >= 0 ? 0 : 1, fb = fav.sports.indexOf(b.id) >= 0 ? 0 : 1;
      return fa - fb || (counts[b.id] || 0) - (counts[a.id] || 0);
    }).forEach(function (s) { defs.push(s); });
    defs.forEach(function (s) {
      var n = s.id === '' ? dayList.length : (s.id === 'np' ? dayList.filter(SC.isNepal).length : s.id === '*' ? dayList.filter(function (e) { return favMatchAny(e) !== ''; }).length : (counts[s.id] || 0));
      if (s.id && s.id !== '*' && s.id !== 'np' && !n && ui.sport !== s.id) return;       // hide sports with nothing today
      var b = el('button', 'sp-tab' + (ui.sport === s.id ? ' is-on' : '') + (liveBy[s.id] ? ' has-live' : ''));
      b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(ui.sport === s.id));
      b.appendChild(el('span', 'sp-tab__ic', s.icon));
      b.appendChild(document.createTextNode(' ' + s.label));
      b.appendChild(el('span', 'sp-tab__n', String(n)));
      b.addEventListener('click', function () { ui.sport = s.id; renderAll(); if (isFar()) loadDay(ui.date); });
      els.tabs.appendChild(b);
    });
  }

  function renderMine(dayList) {
    var has = fav.sports.length || fav.teams.length;
    els.prompt.hidden = !!has || !allEvents().length;
    els.mine.hidden = !has;
    if (!has) return;
    _sets = favTeamSets();
    var teamEv = [], sportEv = [];
    dayList.forEach(function (e) {
      var m = favMatch(e, _sets);
      if (m === 'team') teamEv.push(e); else if (m === 'sport') sportEv.push(e);
    });
    teamEv.sort(cmp);
    var now = Date.now();
    sportEv.sort(function (a, b) { return SC.heat(b, now) - SC.heat(a, now); });
    sportEv = sportEv.slice(0, Math.max(0, 12 - teamEv.length));
    var list = teamEv.concat(sportEv.sort(cmp));
    els.mineGrid.textContent = '';
    els.mineNext.hidden = true;
    list.forEach(function (e) { els.mineGrid.appendChild(card(e, { tags: favMatch(e, _sets) === 'team' ? [{ k: 'fav', t: '\u2605 Your team' }] : [] })); });
    var teamsText = fav.teams.slice(0, 3).map(function (t) { return t.n; }).join(', ') + (fav.teams.length > 3 ? ' +' + (fav.teams.length - 3) : '');
    els.mineSub.textContent = teamEv.length ? teamEv.length + (teamEv.length === 1 ? ' game' : ' games') + ' for ' + (teamsText || 'your teams') + (sportEv.length ? ', plus top games in your sports.' : '.') : (list.length ? 'Top games in your favourite sports.' : 'Nothing from your favourites on ' + dayLabel(ui.date).toLowerCase() + '.');
    if (fav.teams.length && !teamEv.length) {
      // show the next game for each followed team, whenever it is
      var upcoming = allEvents().filter(function (e) { return e.state === 'pre' && !e.off && favMatch(e, _sets) === 'team' && Date.parse(e.date) > now; }).sort(cmp).slice(0, 3);
      if (upcoming.length) {
        els.mineNext.hidden = false; els.mineNext.textContent = '';
        els.mineNext.appendChild(el('h3', null, 'Coming up for your teams'));
        var g = el('div', 'sp-grid'); upcoming.forEach(function (e) { g.appendChild(card(e)); }); els.mineNext.appendChild(g);
      }
    }
    if (!list.length && els.mineNext.hidden) els.mineGrid.appendChild(el('div', 'sp-empty-s', 'No games from your teams or sports on this date. Try another day.'));
  }

  function tagsFor(e, now) {
    var out = [], mins = (Date.parse(e.date) - now) / 60000;
    if (e.state === 'in') out.push({ k: 'live', t: 'Live now' });
    else if (e.state === 'pre' && mins >= -5 && mins <= 180) out.push({ k: 'soon', t: mins < 60 ? 'Starting soon' : 'Today' });
    else if (e.state === 'post' && mins > -180) out.push({ k: 'done', t: 'Just finished' });
    if ((e.w || 0) >= 26) out.push({ k: 'big', t: 'Big competition' });
    if (e.state === 'in' && e.kind === 'match' && /^\d+$/.test(e.teams[0].score) && /^\d+$/.test(e.teams[1].score) &&
        Math.abs(+e.teams[0].score - +e.teams[1].score) <= (e.sport === 'basketball' || e.sport === 'football' ? 6 : 1)) out.push({ k: 'close', t: 'Close game' });
    if (SC.isNepal(e)) out.unshift({ k: 'np', t: 'Team Nepal' });
    if (_sets && favMatch(e, _sets) === 'team') out.push({ k: 'fav', t: '\u2605 Your team' });
    return out.slice(0, 3);
  }

  function renderHot(dayList) {
    var now = Date.now(), sets = _sets || favTeamSets();
    var ranked = dayList.filter(function (e) { return !e.off; }).map(function (e) {
      var h = SC.heat(e, now); if (favMatch(e, sets) === 'team') h += 40;
      return { e: e, h: h };
    }).sort(function (a, b) { return b.h - a.h; }).slice(0, 8);
    els.hot.hidden = !ranked.length || ui.q !== '' || ui.sport === '*';
    els.hotRow.textContent = '';
    ranked.forEach(function (r) { els.hotRow.appendChild(card(r.e, { big: true, tags: tagsFor(r.e, now) })); });
  }

  /* ---------- Team Nepal ---------- */
  var NEPAL_KEY = 'n:nepal';
  function nepalFollowed() { return fav.teams.some(function (t) { return t.k === NEPAL_KEY; }); }
  function toggleNepal() {
    if (nepalFollowed()) fav.teams = fav.teams.filter(function (t) { return t.k !== NEPAL_KEY; });
    else fav.teams.push({ k: NEPAL_KEY, n: 'Nepal', l: '', s: '' });
    saveFav(); renderAll(); if (!els.fav.hidden) renderFavModal();
  }
  function renderNepal(dayList) {
    var show = !ui.q && (ui.sport === '' || ui.sport === 'np') && (allEvents().length > 0);
    els.nepal.hidden = !show;
    if (!show) return;
    var on = nepalFollowed();
    els.nepalFollow.setAttribute('aria-pressed', String(on));
    els.nepalFollow.firstChild.textContent = on ? '\u2605 Following Nepal' : 'Follow Nepal';
    var now = Date.now(), today = dayList.filter(function (e) { return SC.isNepal(e); }).sort(cmp), list, sub;
    var dl = dayLabel(ui.date), onDay = (ui.date === todayKey() ? 'today' : /^(Yesterday|Tomorrow)$/.test(dl) ? dl.toLowerCase() : 'on ' + dl);
    if (today.length) { list = today; sub = today.length + (today.length === 1 ? ' Nepal game ' : ' Nepal games ') + onDay + '.'; }
    else {
      var all = allEvents().filter(function (e) { return SC.isNepal(e) && !e.off; });
      var next = all.filter(function (e) { return e.state !== 'post' && Date.parse(e.date) > now - 3 * 3600e3; }).sort(cmp).slice(0, 2);
      var last = all.filter(function (e) { return e.state === 'post'; }).sort(cmp).slice(0, 2);
      list = next.concat(last);
      sub = list.length ? 'No Nepal game ' + onDay + ' \u2014 here are the latest and next fixtures.' : 'No Nepal fixtures on the scoreboard right now. They appear here automatically as soon as they are listed.';
    }
    els.nepalSub.textContent = sub;
    els.nepalGrid.textContent = '';
    list.forEach(function (e) { els.nepalGrid.appendChild(card(e, { tags: [{ k: 'np', t: 'Team Nepal' }] })); });
  }
  els.nepalFollow.addEventListener('click', toggleNepal);

  function leagueOrder(a, b) {
    var fa = fav.sports.indexOf(a.sport) >= 0 ? 0 : 1, fb = fav.sports.indexOf(b.sport) >= 0 ? 0 : 1;
    var la = a.live ? 0 : 1, lb = b.live ? 0 : 1;
    return fa - fb || la - lb || (b.w - a.w) || (a.name < b.name ? -1 : 1);
  }

  function renderBoard(list) {
    els.board.textContent = '';
    var tk = todayKey();
    els.boardTitle.textContent = 'Scoreboard \u00b7 ' + dayLabel(ui.date);
    if (extraDays[ui.date] === 'loading' && !list.length) {
      var g0 = el('div', 'sp-grid'); for (var i = 0; i < 3; i++) g0.appendChild(el('div', 'nc-skel sp-skel')); els.board.appendChild(g0);
      els.boardSub.textContent = 'Looking up scores for this date\u2026'; return;
    }
    if (!list.length) {
      var e0 = el('div', 'nc-empty');
      e0.appendChild(el('i', 'fas fa-calendar-times'));
      e0.appendChild(el('strong', null, snapOk || allEvents().length ? 'No games match on ' + dayLabel(ui.date).toLowerCase() + '.' : 'Scores are being prepared.'));
      e0.appendChild(el('span', null, snapOk || allEvents().length ? 'Try another date, sport or status \u2014 or clear the search.' : 'The first scoreboard appears after the next scheduled update. Please check back shortly.'));
      els.board.appendChild(e0); els.boardSub.textContent = ''; return;
    }
    var groups = {};
    list.forEach(function (e) {
      var g = groups[e.lg] || (groups[e.lg] = { id: e.lg, name: e.league, sport: e.sport, w: e.w || 5, live: false, items: [] });
      g.items.push(e); if (e.state === 'in') g.live = true;
    });
    var order = Object.keys(groups).map(function (k) { return groups[k]; }).sort(leagueOrder);
    var live = list.filter(function (e) { return e.state === 'in'; }).length;
    els.boardSub.textContent = list.length + (list.length === 1 ? ' game' : ' games') + ' in ' + order.length + (order.length === 1 ? ' competition' : ' competitions') + (live ? ' \u00b7 ' + live + ' live now' : '');
    order.forEach(function (g) {
      var sec = el('section', 'sp-league');
      var head = el('div', 'sp-league__head');
      var h = el('h3'); h.appendChild(el('span', 'sp-card__ic', (SPORT[g.sport] || {}).icon || '')); h.appendChild(document.createTextNode(' ' + g.name));
      if (g.live) { var lv = el('span', 'sp-pill sp-pill--live'); lv.appendChild(el('span', 'sp-dot')); lv.appendChild(document.createTextNode(' Live')); h.appendChild(lv); }
      head.appendChild(h);
      var cfg = cfgs[g.id] || (snap.leagues.filter(function (l) { return l.id === g.id; })[0]);
      if (cfg && cfg.s) {
        var tb = el('button', 'sp-link', 'Table'); tb.type = 'button'; tb.setAttribute('aria-label', g.name + ' standings');
        tb.addEventListener('click', function () { openTable(g.id, g.name); }); head.appendChild(tb);
      }
      sec.appendChild(head);
      var grid = el('div', 'sp-grid');
      g.items.sort(function (a, b) {
        var fa = favMatchAny(a) === 'team' ? 0 : 1, fb = favMatchAny(b) === 'team' ? 0 : 1;
        return fa - fb || cmp(a, b);
      }).forEach(function (e) { grid.appendChild(card(e)); });
      sec.appendChild(grid);
      els.board.appendChild(sec);
    });
  }

  function renderFavCount() {
    var n = fav.sports.length + fav.teams.length;
    els.favCount.hidden = !n; els.favCount.textContent = n || '';
  }

  function renderAll() {
    _sets = favTeamSets();
    var allDay = forDate(allEvents(), ui.date);
    renderDates(); renderTabs(allDay); renderFavCount();
    var list = visible();
    renderMine(allDay.filter(function (e) { return !ui.q || list.indexOf(e) >= 0; }));
    renderNepal(allDay);
    renderHot(list);
    renderBoard(list);
    syncSeg();
    els.today.textContent = new Date().toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    syncUrl();
  }
  function syncSeg() {
    Array.prototype.forEach.call(els.seg.querySelectorAll('button'), function (b) {
      var on = b.getAttribute('data-st') === ui.st; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on));
    });
  }
  function syncUrl() {
    var p = new URLSearchParams();
    if (ui.sport && ui.sport !== '*') p.set('sport', ui.sport);
    if (ui.date !== todayKey()) p.set('date', ui.date);
    var s = p.toString();
    try { history.replaceState(history.state, '', location.pathname + (s ? '?' + s : '') + location.hash); } catch (e) {}
  }

  /* ---------- status line ---------- */
  function setStatus(kind, text) { els.live.className = 'nc-live is-' + kind; els.status.textContent = text; }
  function statusText() {
    var t = Math.max(Date.parse(snap.generatedAt) || 0, lastLive);
    if (!t) return 'Waiting for the first update';
    var liveNow = allEvents().filter(function (e) { return e.state === 'in'; }).length;
    return (liveNow ? liveNow + ' live \u00b7 ' : '') + (lastLive && !directBroken ? 'live scores ' : 'updated ') + C.ago(new Date(t).toISOString());
  }
  function refreshNote() {
    var n = '';
    if (directBroken && allEvents().some(function (e) { return e.state === 'in'; })) n = 'Live updates are unavailable from your network right now, so scores refresh with the site\u2019s scheduled snapshot (about every 30 minutes).';
    els.note.hidden = !n; els.note.textContent = n;
  }

  /* ---------- data: snapshot ---------- */
  function loadSnapshot(manual) {
    var v = manual ? Date.now() : Math.floor(Date.now() / 60000);
    return fetch('data/sports.json?v=' + v, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('snapshot ' + r.status); return r.json();
    }).then(function (d) {
      var changed = d.generatedAt !== snap.generatedAt;
      snap = { events: Array.isArray(d.events) ? d.events : [], leagues: Array.isArray(d.leagues) ? d.leagues : [], generatedAt: d.generatedAt || '' };
      snap.leagues.forEach(function (l) { if (!cfgs[l.id]) cfgs[l.id] = l; });
      snapOk = true;
      return changed;
    });
  }

  /* ---------- data: direct (live) ---------- */
  function fetchBoard(cfg, dateStr) {
    return fetch(SC.scoreboardUrl(cfg, dateStr)).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status); return r.json();
    }).then(function (j) { return SC.normalizeScoreboard(j, cfg); });
  }
  function livePass(force) {
    if (!force && (document.hidden || !els.auto.checked)) return Promise.resolve(false);
    if (directBroken && Date.now() - directBroken < DIRECT_RETRY) return Promise.resolve(false);
    var now = Date.now(), ids = {};
    allEvents().forEach(function (e) {
      var mins = (Date.parse(e.date) - now) / 60000;
      if (e.state === 'in' || (e.state === 'pre' && mins > -10 && mins < 20)) ids[e.lg] = 1;
    });
    var list = Object.keys(ids).map(function (id) { return cfgs[id]; }).filter(Boolean).slice(0, 10);
    if (!list.length) return Promise.resolve(false);
    var failures = 0, changed = false;
    return Promise.all(list.map(function (cfg) {
      return fetchBoard(cfg, '').then(function (items) {
        items.forEach(function (it) {
          var k = it.lg + ':' + it.id, prev = overlay[k] && overlay[k].ev;
          if (!prev || JSON.stringify(prev.teams) !== JSON.stringify(it.teams) || prev.detail !== it.detail || prev.state !== it.state) changed = true;
          overlay[k] = { t: Date.now(), ev: it };
        });
      }).catch(function () { failures++; });
    })).then(function () {
      if (failures === list.length) { directBroken = Date.now(); }
      else { directBroken = 0; lastLive = Date.now(); }
      return changed;
    });
  }

  /* ---------- data: other dates ---------- */
  function isFar() {
    var t = todayKey();
    return ui.date < addDays(t, -1) || ui.date > addDays(t, 1);
  }
  function loadDay(dk) {
    if (extraDays[dk] || !isFar()) return;
    extraDays[dk] = 'loading';
    var wanted;
    if (ui.sport === 'np') wanted = SC.LEAGUES.filter(function (l) { return l.sport === 'soccer' && /afc|worldq|friendly/.test(l.id); });
    else if (ui.sport && ui.sport !== '*') wanted = SC.LEAGUES.filter(function (l) { return l.sport === ui.sport; });
    else if (fav.sports.length) wanted = SC.LEAGUES.filter(function (l) { return fav.sports.indexOf(l.sport) >= 0; });
    else wanted = SC.LEAGUES.slice().sort(function (a, b) { return b.w - a.w; }).slice(0, 10);
    wanted = wanted.slice(0, 14);
    var dates = [addDays(dk, -1), dk, addDays(dk, 1)].map(ymdOfKey);
    var jobs = []; wanted.forEach(function (cfg) { dates.forEach(function (d) { jobs.push([cfg, d]); }); });
    renderAll();
    var i = 0, ok = 0;
    function worker() {
      if (i >= jobs.length) return Promise.resolve();
      var j = jobs[i++];
      return fetchBoard(j[0], j[1]).then(function (items) { ok++; items.forEach(function (it) { extra[it.lg + ':' + it.id] = it; }); }, function () {}).then(worker);
    }
    Promise.all([worker(), worker(), worker(), worker()]).then(function () {
      extraDays[dk] = 'done'; if (!ok) { directBroken = Date.now(); delete extraDays[dk]; C.toast('Could not look up scores for that date right now'); }
      renderAll();
    });
  }

  /* ---------- controls ---------- */
  function setDate(k) { ui.date = k; renderAll(); if (isFar()) loadDay(k); }
  els.prev.addEventListener('click', function () { setDate(addDays(ui.date, -1)); });
  els.next.addEventListener('click', function () { setDate(addDays(ui.date, 1)); });
  els.dateInput.addEventListener('change', function () { if (/^\d{4}-\d{2}-\d{2}$/.test(els.dateInput.value)) setDate(els.dateInput.value); });
  els.seg.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-st]'); if (!b) return; ui.st = b.getAttribute('data-st'); renderAll();
  });
  var qTimer;
  els.q.addEventListener('input', function () { clearTimeout(qTimer); qTimer = setTimeout(function () { ui.q = els.q.value.trim(); renderAll(); }, 150); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { if (!els.fav.hidden) closeModal(els.fav); else if (!els.table.hidden) closeModal(els.table); }
    else if (e.key === '/' && !/^(input|textarea|select)$/i.test(e.target.tagName || '') && !e.ctrlKey && !e.metaKey) { e.preventDefault(); els.q.focus(); }
  });

  /* ---------- modals ---------- */
  var lastFocus = null;
  function openModal(m) { lastFocus = document.activeElement; m.hidden = false; document.body.classList.add('sp-lock'); var f = m.querySelector('button, input'); if (f) setTimeout(function () { f.focus(); }, 30); }
  function closeModal(m) { m.hidden = true; document.body.classList.remove('sp-lock'); if (lastFocus && lastFocus.focus) lastFocus.focus(); }
  [els.fav, els.table].forEach(function (m) {
    m.addEventListener('click', function (e) { if (e.target.closest('[data-close]')) closeModal(m); });
  });

  function knownTeams() {
    var map = {};
    allEvents().forEach(function (e) {
      if (e.kind === 'match') e.teams.forEach(function (t) {
        if (!t.id || !t.name) return;
        var k = e.sport + ':' + t.id;
        if (!map[k]) map[k] = { k: k, n: t.name, l: t.logo, s: e.sport, lg: e.league, abbr: t.abbr, id: t.id, logo: t.logo, name: t.name };
      });
    });
    return Object.keys(map).map(function (k) { return map[k]; });
  }

  function renderFavModal() {
    els.favSports.textContent = '';
    SC.SPORTS.forEach(function (s) {
      var on = fav.sports.indexOf(s.id) >= 0;
      var b = el('button', 'sp-sportbtn' + (on ? ' is-on' : '')); b.type = 'button'; b.setAttribute('aria-pressed', String(on));
      b.appendChild(el('span', 'sp-sportbtn__ic', s.icon)); b.appendChild(el('span', null, s.label));
      b.addEventListener('click', function () {
        var i = fav.sports.indexOf(s.id); if (i >= 0) fav.sports.splice(i, 1); else fav.sports.push(s.id);
        saveFav(); renderFavModal(); renderAll();
      });
      els.favSports.appendChild(b);
    });
    els.favSel.textContent = '';
    fav.teams.forEach(function (t) {
      var chip = el('span', 'sp-selchip');
      chip.appendChild(logo({ name: t.n, logo: t.l }, 'sp-logo--s'));
      chip.appendChild(el('span', null, t.n));
      var x = el('button', null, '\u00d7'); x.type = 'button'; x.setAttribute('aria-label', 'Remove ' + t.n);
      x.addEventListener('click', function () { fav.teams = fav.teams.filter(function (f) { return f.k !== t.k; }); saveFav(); renderFavModal(); renderAll(); });
      chip.appendChild(x); els.favSel.appendChild(chip);
    });
    if (!nepalFollowed()) {
      var nb = el('button', 'sp-selchip sp-selchip--add'); nb.type = 'button';
      nb.appendChild(el('span', null, '\uD83C\uDFD4\uFE0F Follow Nepal (all teams)'));
      nb.addEventListener('click', toggleNepal); els.favSel.appendChild(nb);
    }
    var q = norm(els.favQ.value), have = {}; fav.teams.forEach(function (t) { have[t.k] = 1; });
    var teams = knownTeams().filter(function (t) {
      if (have[t.k]) return false;
      if (fav.sports.length && !q && fav.sports.indexOf(t.s) < 0) return false;
      return !q || norm(t.n + ' ' + t.abbr + ' ' + t.lg).indexOf(q) >= 0;
    }).sort(function (a, b) {
      var fa = fav.sports.indexOf(a.s) >= 0 ? 0 : 1, fb = fav.sports.indexOf(b.s) >= 0 ? 0 : 1;
      return fa - fb || (a.n < b.n ? -1 : 1);
    });
    els.favList.textContent = '';
    teams.slice(0, 40).forEach(function (t) {
      var row = el('button', 'sp-teamrow'); row.type = 'button';
      row.appendChild(logo({ name: t.n, logo: t.l }, 'sp-logo--s'));
      var tx = el('span', 'sp-teamrow__t'); tx.appendChild(el('strong', null, t.n)); tx.appendChild(el('small', null, ((SPORT[t.s] || {}).label || '') + (t.lg ? ' \u00b7 ' + t.lg : '')));
      row.appendChild(tx); row.appendChild(el('span', 'sp-teamrow__add', '+ Follow'));
      row.addEventListener('click', function () { toggleTeam(t.s, { id: t.id, name: t.n, logo: t.l }); });
      els.favList.appendChild(row);
    });
    var raw = els.favQ.value.trim();
    if (raw.length >= 2 && !teams.some(function (t) { return norm(t.n) === q; }) && !fav.teams.some(function (t) { return norm(t.n) === q; })) {
      var add = el('button', 'sp-teamrow sp-teamrow--name'); add.type = 'button';
      add.appendChild(el('span', 'sp-teamrow__t', 'Follow \u201c' + raw + '\u201d by name'));
      add.appendChild(el('span', 'sp-teamrow__add', '+ Follow'));
      add.addEventListener('click', function () {
        fav.teams.push({ k: 'n:' + norm(raw), n: raw, l: '', s: '' }); saveFav(); els.favQ.value = ''; renderFavModal(); renderAll();
      });
      els.favList.appendChild(add);
    }
    if (!els.favList.children.length) els.favList.appendChild(el('p', 'sp-hint', allEvents().length ? 'No other teams match. Type a name to follow it directly.' : 'Team suggestions appear once scores have loaded.'));
  }
  els.favOpen.addEventListener('click', function () { renderFavModal(); openModal(els.fav); });
  els.promptBtn.addEventListener('click', function () { renderFavModal(); openModal(els.fav); });
  els.mineEdit.addEventListener('click', function () { renderFavModal(); openModal(els.fav); });
  els.favQ.addEventListener('input', renderFavModal);
  els.favClear.addEventListener('click', function () { fav = { sports: [], teams: [] }; saveFav(); renderFavModal(); renderAll(); });
  els.fav.addEventListener('click', function (e) { if (e.target.closest('[data-close]')) renderAll(); });

  /* ---------- standings ---------- */
  var tableCache = {};
  function openTable(id, name) {
    var cfg = cfgs[id]; if (!cfg) return;
    els.tableTitle.textContent = name + ' \u00b7 Standings';
    els.tableBody.textContent = '';
    els.tableBody.appendChild(el('p', 'sp-hint', 'Loading standings\u2026'));
    openModal(els.table);
    var hit = tableCache[id];
    var p = hit && Date.now() - hit.t < 600000 ? Promise.resolve(hit.g) : fetch(SC.standingsUrl(cfg)).then(function (r) {
      if (!r.ok) throw new Error('http'); return r.json();
    }).then(function (j) { var g = SC.normalizeStandings(j); tableCache[id] = { t: Date.now(), g: g }; return g; });
    p.then(function (groups) {
      els.tableBody.textContent = '';
      if (!groups.length) { els.tableBody.appendChild(el('p', 'sp-hint', 'No standings are published for this competition right now.')); return; }
      var sets = favTeamSets();
      groups.slice(0, 8).forEach(function (g) {
        if (groups.length > 1 && g.name) els.tableBody.appendChild(el('h3', 'sp-table__grp', g.name));
        var wrap = el('div', 'sp-table__wrap'), tb = el('table', 'sp-table');
        var thead = el('thead'), tr = el('tr');
        ['#', 'Team'].concat(g.cols).forEach(function (h, i) { tr.appendChild(el('th', i === 1 ? 'is-team' : '', h)); });
        thead.appendChild(tr); tb.appendChild(thead);
        var tbody = el('tbody');
        g.rows.forEach(function (r) {
          var row = el('tr', (sets.ids[cfg.sport + ':' + r.id] || sets.names.some(function (n) { return n && norm(r.team).indexOf(n) >= 0; })) ? 'is-fav' : '');
          row.appendChild(el('td', 'is-rank', String(r.rank)));
          var td = el('td', 'is-team'); td.appendChild(logo({ name: r.team, logo: r.logo }, 'sp-logo--s')); td.appendChild(el('span', null, r.team)); row.appendChild(td);
          r.vals.forEach(function (v, i) { row.appendChild(el('td', g.cols[i] === 'PTS' ? 'is-pts' : '', v)); });
          tbody.appendChild(row);
        });
        tb.appendChild(tbody); wrap.appendChild(tb); els.tableBody.appendChild(wrap);
      });
    }).catch(function () {
      els.tableBody.textContent = '';
      els.tableBody.appendChild(el('p', 'sp-hint', 'Standings could not be loaded right now. Please try again in a moment.'));
    });
  }

  /* ---------- refresh wiring ---------- */
  function fullRefresh(manual) {
    if (busy) return Promise.resolve();
    busy = true; els.refresh.classList.add('is-busy'); els.refresh.disabled = true;
    if (manual) setStatus('busy', 'Updating scores\u2026');
    return loadSnapshot(manual).catch(function () { return null; }).then(function (snapChanged) {
      if (snapOk) renderAll();                         // paint the snapshot straight away
      return livePass(true).catch(function () { return false; }).then(function (liveChanged) { return [snapChanged, liveChanged]; });
    }).then(function (r) {
      busy = false; els.refresh.classList.remove('is-busy'); els.refresh.disabled = false;
      var ok = snapOk || allEvents().length;
      setStatus(ok ? 'ok' : 'error', ok ? statusText() : 'Couldn\u2019t load scores \u2014 will retry');
      refreshNote(); renderAll();
      if (manual && ok) C.toast(r[0] || r[1] ? 'Scores updated' : 'You\u2019re up to date');
    });
  }
  els.refresh.addEventListener('click', function () { fullRefresh(true); });

  setInterval(function () {
    if (document.hidden || !els.auto.checked) return;
    livePass(false).then(function (changed) { if (changed) renderAll(); setStatus('ok', statusText()); refreshNote(); });
  }, LIVE_EVERY);
  setInterval(function () {
    if (document.hidden || !els.auto.checked) return;
    loadSnapshot(false).then(function (c) { if (c) renderAll(); setStatus('ok', statusText()); }).catch(function () {});
  }, SNAP_EVERY);
  document.addEventListener('visibilitychange', function () { if (!document.hidden && els.auto.checked) fullRefresh(false); });
  setInterval(function () { if (!document.hidden && snapOk) setStatus('ok', statusText()); }, 30000);

  /* ---------- boot ---------- */
  (function init() {
    var p = new URLSearchParams(location.search);
    ui.date = /^\d{4}-\d{2}-\d{2}$/.test(p.get('date') || '') ? p.get('date') : todayKey();
    var sp = p.get('sport'); if (sp && (SPORT[sp] || sp === 'np')) ui.sport = sp;
    else if (fav.sports.length || fav.teams.length) ui.sport = '';
    renderAll();
    fullRefresh(false).then(function () { if (isFar()) loadDay(ui.date); });
  })();
})();
