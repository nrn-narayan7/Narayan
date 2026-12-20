/* sports-core.js — shared by the Sports page (browser) and scripts/update-sports.mjs (Node).
   Turns ESPN's public scoreboard JSON into one small, predictable shape.
   ESPN's endpoints are unofficial, so every field is read defensively. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SportsCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SITE = 'https://site.api.espn.com/apis/site/v2/sports/';
  var V2 = 'https://site.api.espn.com/apis/v2/sports/';
  var CRICKET_HEADER = 'https://site.api.espn.com/apis/personalized/v2/scoreboard/header?sport=cricket&region=in&tz=Asia/Kathmandu';

  /* The sports shown as tabs. */
  var SPORTS = [
    { id: 'soccer',     label: 'Football',          icon: '\u26BD' },
    { id: 'cricket',    label: 'Cricket',           icon: '\uD83C\uDFCF' },
    { id: 'basketball', label: 'Basketball',        icon: '\uD83C\uDFC0' },
    { id: 'football',   label: 'American football', icon: '\uD83C\uDFC8' },
    { id: 'baseball',   label: 'Baseball',          icon: '\u26BE' },
    { id: 'hockey',     label: 'Ice hockey',        icon: '\uD83C\uDFD2' },
    { id: 'tennis',     label: 'Tennis',            icon: '\uD83C\uDFBE' },
    { id: 'mma',        label: 'MMA',               icon: '\uD83E\uDD4A' },
    { id: 'golf',       label: 'Golf',              icon: '\u26F3' },
    { id: 'racing',     label: 'Motorsport',        icon: '\uD83C\uDFCE\uFE0F' }
  ];

  /* Leagues we fetch. `w` = how "big" the league is, used for featured/trending ranking.
     `s` = standings available. Slugs that ESPN does not know simply return nothing. */
  var LEAGUES = [
    { id: 'fifa.world',          sport: 'soccer', path: 'soccer/fifa.world',          name: 'FIFA World Cup',        w: 40, s: 1 },
    { id: 'uefa.champions',      sport: 'soccer', path: 'soccer/uefa.champions',      name: 'UEFA Champions League', w: 32, s: 1 },
    { id: 'eng.1',               sport: 'soccer', path: 'soccer/eng.1',               name: 'Premier League',        w: 28, s: 1 },
    { id: 'esp.1',               sport: 'soccer', path: 'soccer/esp.1',               name: 'La Liga',               w: 26, s: 1 },
    { id: 'ger.1',               sport: 'soccer', path: 'soccer/ger.1',               name: 'Bundesliga',            w: 22, s: 1 },
    { id: 'ita.1',               sport: 'soccer', path: 'soccer/ita.1',               name: 'Serie A',               w: 22, s: 1 },
    { id: 'fra.1',               sport: 'soccer', path: 'soccer/fra.1',               name: 'Ligue 1',               w: 18, s: 1 },
    { id: 'uefa.europa',         sport: 'soccer', path: 'soccer/uefa.europa',         name: 'UEFA Europa League',    w: 20, s: 1 },
    { id: 'uefa.europa.conf',    sport: 'soccer', path: 'soccer/uefa.europa.conf',    name: 'Conference League',     w: 12, s: 1 },
    { id: 'eng.fa',              sport: 'soccer', path: 'soccer/eng.fa',              name: 'FA Cup',                w: 14 },
    { id: 'eng.league_cup',      sport: 'soccer', path: 'soccer/eng.league_cup',      name: 'EFL Cup',               w: 10 },
    { id: 'eng.2',               sport: 'soccer', path: 'soccer/eng.2',               name: 'Championship',          w: 10, s: 1 },
    { id: 'usa.1',               sport: 'soccer', path: 'soccer/usa.1',               name: 'MLS',                   w: 14, s: 1 },
    { id: 'ind.1',               sport: 'soccer', path: 'soccer/ind.1',               name: 'Indian Super League',   w: 12, s: 1 },
    { id: 'ned.1',               sport: 'soccer', path: 'soccer/ned.1',               name: 'Eredivisie',            w: 8,  s: 1 },
    { id: 'por.1',               sport: 'soccer', path: 'soccer/por.1',               name: 'Primeira Liga',         w: 8,  s: 1 },
    { id: 'conmebol.libertadores', sport: 'soccer', path: 'soccer/conmebol.libertadores', name: 'Copa Libertadores', w: 14 },
    { id: 'fifa.friendly',       sport: 'soccer', path: 'soccer/fifa.friendly',       name: 'International friendlies', w: 8 },
    { id: 'fifa.worldq.afc',     sport: 'soccer', path: 'soccer/fifa.worldq.afc',     name: 'World Cup Qualifying \u00b7 AFC', w: 16, s: 1 },
    { id: 'afc.asian.cup',       sport: 'soccer', path: 'soccer/afc.asian.cup',       name: 'AFC Asian Cup',         w: 18, s: 1 },
    { id: 'afc.champions',       sport: 'soccer', path: 'soccer/afc.champions',       name: 'AFC Champions League',  w: 12, s: 1 },
    { id: 'afc.cup',             sport: 'soccer', path: 'soccer/afc.cup',             name: 'AFC Cup',               w: 8,  s: 1 },
    { id: 'nba',                 sport: 'basketball', path: 'basketball/nba',         name: 'NBA',                   w: 26, s: 1 },
    { id: 'wnba',                sport: 'basketball', path: 'basketball/wnba',        name: 'WNBA',                  w: 12, s: 1 },
    { id: 'mens-college-basketball', sport: 'basketball', path: 'basketball/mens-college-basketball', name: 'NCAA Men\u2019s Basketball', w: 10, cap: 30 },
    { id: 'nfl',                 sport: 'football', path: 'football/nfl',             name: 'NFL',                   w: 28, s: 1 },
    { id: 'college-football',    sport: 'football', path: 'football/college-football', name: 'College Football',     w: 12, cap: 30 },
    { id: 'mlb',                 sport: 'baseball', path: 'baseball/mlb',             name: 'MLB',                   w: 20, s: 1 },
    { id: 'nhl',                 sport: 'hockey',   path: 'hockey/nhl',               name: 'NHL',                   w: 18, s: 1 },
    { id: 'atp',                 sport: 'tennis',   path: 'tennis/atp',               name: 'ATP Tour',              w: 18, cap: 30 },
    { id: 'wta',                 sport: 'tennis',   path: 'tennis/wta',               name: 'WTA Tour',              w: 16, cap: 30 },
    { id: 'ufc',                 sport: 'mma',      path: 'mma/ufc',                  name: 'UFC',                   w: 18, cap: 16 },
    { id: 'pga',                 sport: 'golf',     path: 'golf/pga',                 name: 'PGA Tour',              w: 14 },
    { id: 'lpga',                sport: 'golf',     path: 'golf/lpga',                name: 'LPGA Tour',             w: 8 },
    { id: 'eur',                 sport: 'golf',     path: 'golf/eur',                 name: 'DP World Tour',         w: 8 },
    { id: 'f1',                  sport: 'racing',   path: 'racing/f1',                name: 'Formula 1',             w: 26 }
  ];
  var LEAGUE_BY_ID = {};
  LEAGUES.forEach(function (l) { LEAGUE_BY_ID[l.id] = l; });

  /* Team Nepal: the national sides plus the well-known Nepali clubs and Nepal Premier League franchises.
     Matched on names, because ESPN has no "country" field on a competitor. */
  var NEPAL_RE = /\bnepal\b|kathmandu gurkhas|pokhara avengers|chitwan rhinos|biratnagar kings|janakpur bolts|lumbini lions|sudurpaschim royals|karnali yaks|manang marshyangdi|three star club|machhindra/i;
  function isNepal(it) {
    if (!it) return false;
    var n = (it.teams || []).concat(it.field || []);
    for (var i = 0; i < n.length; i++) if (NEPAL_RE.test(str(n[i].name))) return true;
    return NEPAL_RE.test(str(it.league) + ' ' + str(it.name));
  }

  /* ---------- tiny helpers ---------- */
  function str(x) { return x === undefined || x === null ? '' : String(x); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()); }
  function httpsUrl(u) {
    u = str(u);
    if (u.indexOf('http://') === 0) u = 'https://' + u.slice(7);
    return /^https:\/\//.test(u) ? u : '';
  }
  function color(c) { c = str(c).replace('#', ''); return /^[0-9a-f]{6}$/i.test(c) ? '#' + c : ''; }
  function arr(x) { return Array.isArray(x) ? x : []; }

  var US_STYLE = { basketball: 1, football: 1, baseball: 1, hockey: 1 };
  var OFF = /postpon|cancel|delay|suspend|abandon|forfeit|walkover|no result|retire/i;

  function readStatus(st) {
    st = st || {};
    var t = st.type || {};
    var state = t.state === 'in' || t.state === 'post' ? t.state : 'pre';
    var name = str(t.name);
    var label = str(t.shortDetail || t.description);
    var off = OFF.test(name) || OFF.test(str(t.description));
    if (off) state = (t.state === 'in') ? 'in' : 'post';
    return {
      state: state,
      off: off && t.state !== 'in',
      detail: state === 'pre' ? '' : label,
      long: str(t.detail || t.description),
      clock: str(st.displayClock),
      summary: str(st.summary)
    };
  }

  function readCompetitor(c) {
    c = c || {};
    var team = c.team || c.athlete || {};
    var flag = c.athlete && c.athlete.flag && c.athlete.flag.href;
    var rec = '';
    arr(c.records).forEach(function (r) { if (!rec && (r.type === 'total' || r.name === 'overall' || !r.type)) rec = str(r.summary); });
    var name = str(team.displayName || team.shortDisplayName || team.fullName || team.name || team.location);
    var line = arr(c.linescores).map(function (l) { return str(l.displayValue !== undefined ? l.displayValue : l.value); }).filter(function (v) { return v !== ''; });
    return {
      id: str(team.id || c.id),
      name: name,
      short: str(team.shortDisplayName || team.shortName || team.name || name),
      abbr: str(team.abbreviation || ''),
      logo: httpsUrl(team.logo || (arr(team.logos)[0] || {}).href || flag || ''),
      color: color(team.color),
      score: str(c.score && c.score.displayValue !== undefined ? c.score.displayValue : c.score),
      winner: c.winner === true,
      home: c.homeAway === 'home',
      order: typeof c.order === 'number' ? c.order : 0,
      record: rec,
      line: line.length > 1 ? line : []
    };
  }

  function broadcastNames(comp) {
    var out = [];
    arr(comp.broadcasts).forEach(function (b) { arr(b.names).forEach(function (n) { if (out.indexOf(n) < 0) out.push(n); }); });
    arr(comp.geoBroadcasts).forEach(function (b) { var n = b && b.media && b.media.shortName; if (n && out.indexOf(n) < 0) out.push(n); });
    return out.slice(0, 3);
  }

  /* ---------- one ESPN event -> zero or more normalised items ---------- */
  function normalizeEvent(ev, cfg, leagueName) {
    var out = [];
    if (!ev || !ev.id) return out;
    var comps = arr(ev.competitions).slice();
    arr(ev.groupings).forEach(function (g) { arr(g.competitions).forEach(function (c) { c._group = g.grouping && g.grouping.displayName; comps.push(c); }); });
    if (!comps.length) return out;
    var league = leagueName || cfg.name;
    var base = function (comp, idSuffix) {
      var st = readStatus(comp.status || ev.status);
      var venue = comp.venue || ev.venue || {};
      var city = venue.address && (venue.address.city || venue.address.country);
      var note = '';
      arr(comp.notes).concat(arr(ev.notes)).forEach(function (n) { if (!note && n && n.headline) note = str(n.headline); });
      if (!note && comp._group) note = str(comp._group);
      return {
        id: str(comp.id && comp.id !== ev.id ? ev.id + '-' + comp.id : ev.id) + (idSuffix || ''),
        lg: cfg.id, sport: cfg.sport, league: league, w: cfg.w || 5,
        date: str(comp.date || comp.startDate || ev.date),
        state: st.state, off: st.off, detail: st.detail, long: st.long, clock: st.clock, summary: st.summary,
        venue: str(venue.fullName) + (city && venue.fullName ? ', ' + city : ''),
        tv: broadcastNames(comp), note: note,
        link: httpsUrl((arr(ev.links).filter(function (l) { return arr(l.rel).indexOf('summary') >= 0 || arr(l.rel).indexOf('desktop') >= 0; })[0] || {}).href)
      };
    };

    var matchComps = comps.filter(function (c) { return arr(c.competitors).length === 2; });
    var fieldComps = comps.filter(function (c) { return arr(c.competitors).length > 2; });

    if (matchComps.length) {
      matchComps.forEach(function (c) {
        var it = base(c);
        it.kind = 'match';
        it.teams = arr(c.competitors).map(readCompetitor).sort(function (a, b) { return a.order - b.order; });
        // US sports read "away at home"; everything else lists the home side first
        if (US_STYLE[cfg.sport] && it.teams[0].home && !it.teams[1].home) it.teams.reverse();
        else if (!US_STYLE[cfg.sport] && it.teams[1].home && !it.teams[0].home) it.teams.reverse();
        // finished games: if ESPN did not flag a winner, take the higher number score
        if (it.state === 'post' && !it.off && !it.teams[0].winner && !it.teams[1].winner &&
            /^\d+$/.test(it.teams[0].score) && /^\d+$/.test(it.teams[1].score) && it.teams[0].score !== it.teams[1].score) {
          it.teams[Number(it.teams[1].score) > Number(it.teams[0].score) ? 1 : 0].winner = true;
        }
        if (it.teams[0].name && it.teams[1].name) out.push(it);
      });
    } else if (fieldComps.length) {
      // golf / racing: one card for the whole event
      var pick = fieldComps.filter(function (c) { return str(c.status && c.status.type && c.status.type.state) === 'in'; })[0]
        || fieldComps.filter(function (c) { return /race/i.test(str(c.type && (c.type.abbreviation || c.type.text))); })[0]
        || fieldComps[fieldComps.length - 1];
      var f = base(pick, '-f');
      f.kind = 'field';
      f.name = str(ev.name || ev.shortName);
      f.session = str(pick.type && (pick.type.text || pick.type.abbreviation));
      f.field = arr(pick.competitors).map(readCompetitor)
        .sort(function (a, b) { return a.order - b.order; }).slice(0, 5)
        .map(function (c) { return { name: c.name, score: c.score, logo: c.logo, winner: c.winner, id: c.id }; });
      if (f.name) out.push(f);
    }
    return out;
  }

  function normalizeScoreboard(json, cfg) {
    var res = [], seen = {};
    var leagueName = json && arr(json.leagues)[0] && str(arr(json.leagues)[0].name);
    arr(json && json.events).forEach(function (ev) {
      normalizeEvent(ev, cfg, leagueName && cfg.dynamic ? leagueName : cfg.name).forEach(function (it) {
        var k = it.lg + ':' + it.id;
        if (!seen[k]) { seen[k] = 1; res.push(it); }
      });
    });
    if (cfg.cap && res.length > cfg.cap) {
      var rank = { in: 0, pre: 1, post: 2 };
      res.sort(function (a, b) { return rank[a.state] - rank[b.state] || (a.date < b.date ? -1 : 1); });
      res = res.slice(0, cfg.cap);
    }
    return res;
  }

  function scoreboardUrl(cfg, dateStr) {
    return SITE + cfg.path + '/scoreboard' + (dateStr ? '?dates=' + dateStr : '') + (cfg.cap ? (dateStr ? '&' : '?') + 'limit=100' : '');
  }
  function standingsUrl(cfg) { return V2 + cfg.path + '/standings'; }

  /* Cricket leagues are numeric series ids that change all the time; ESPN's header feed lists the current ones. */
  function cricketLeaguesFromHeader(json) {
    var out = [];
    var sport = arr(json && json.sports)[0] || {};
    arr(sport.leagues).forEach(function (l) {
      if (!l || !l.id) return;
      var intl = /india|australia|england|pakistan|south africa|new zealand|sri lanka|bangladesh|west indies|afghanistan|zimbabwe|ireland|nepal|netherlands|icc|world cup|asia cup|tour of|tri-?series/i.test(str(l.name));
      var np = NEPAL_RE.test(str(l.name));
      out.push({ id: 'cricket.' + l.id, num: str(l.id), sport: 'cricket', path: 'cricket/' + l.id, name: str(l.name) || 'Cricket', w: np ? 40 : (intl ? 32 : 20), dynamic: true, np: np });
    });
    // Nepal series always make the cut, however many other series are on
    out.sort(function (a, b) { return (b.np ? 1 : 0) - (a.np ? 1 : 0); });
    return out.slice(0, 20);
  }

  /* ---------- standings -> { groups:[{name, cols:[], rows:[{team, logo, vals:[]}]}] } ---------- */
  var STAT_COLS = [
    ['gamesPlayed', 'P'], ['wins', 'W'], ['ties', 'D'], ['draws', 'D'], ['losses', 'L'], ['otLosses', 'OTL'],
    ['pointDifferential', '+/-'], ['pointsFor', 'PF'], ['pointsAgainst', 'PA'], ['winPercent', 'PCT'], ['gamesBehind', 'GB'], ['points', 'PTS']
  ];
  function normalizeStandings(json) {
    var groups = [];
    function walk(node, trail) {
      if (!node) return;
      var entries = node.standings && arr(node.standings.entries);
      if (entries && entries.length) {
        var present = {};
        entries.forEach(function (e) { arr(e.stats).forEach(function (s) { present[s.name] = 1; }); });
        var cols = [], seen = {};
        STAT_COLS.forEach(function (c) { if (present[c[0]] && !seen[c[1]]) { seen[c[1]] = 1; cols.push(c); } });
        var rows = entries.map(function (e, i) {
          var by = {}; arr(e.stats).forEach(function (s) { by[s.name] = s.displayValue !== undefined ? s.displayValue : s.value; });
          var rank = by.rank !== undefined ? by.rank : i + 1;
          var team = e.team || {};
          return { rank: Number(rank) || i + 1, team: str(team.displayName || team.name), id: str(team.id), logo: httpsUrl(arr(team.logos)[0] && team.logos[0].href), vals: cols.map(function (c) { return str(by[c[0]]); }) };
        });
        rows.sort(function (a, b) { return a.rank - b.rank; });
        groups.push({ name: trail || str(node.name), cols: cols.map(function (c) { return c[1]; }), rows: rows });
      }
      arr(node.children).forEach(function (ch) { walk(ch, str(ch.name)); });
    }
    walk(json, '');
    return groups;
  }

  /* ---------- ranking for "featured & trending" ---------- */
  function heat(it, now) {
    var t = Date.parse(it.date) || 0, mins = (t - now) / 60000, h = it.w || 5;
    if (it.off) return 0;
    if (isNepal(it)) h += 50;                          // Nepal games are always front and centre
    if (it.state === 'in') {
      h += 60;
      if (it.kind === 'match' && it.teams.length === 2 && /^\d+$/.test(it.teams[0].score) && /^\d+$/.test(it.teams[1].score)) {
        var diff = Math.abs(Number(it.teams[0].score) - Number(it.teams[1].score));
        if (diff <= (it.sport === 'basketball' || it.sport === 'football' ? 6 : 1)) h += 15;   // close game
      }
    } else if (it.state === 'pre') {
      if (mins >= -5 && mins <= 180) h += 35 - mins / 8;     // starting soon
      else if (mins > 180 && mins < 1440) h += 8;
    } else {
      if (mins > -150) h += 22; else if (mins > -600) h += 6;   // just finished
    }
    return h;
  }

  return {
    SPORTS: SPORTS, LEAGUES: LEAGUES, LEAGUE_BY_ID: LEAGUE_BY_ID, CRICKET_HEADER: CRICKET_HEADER,
    scoreboardUrl: scoreboardUrl, standingsUrl: standingsUrl, ymd: ymd,
    normalizeScoreboard: normalizeScoreboard, normalizeStandings: normalizeStandings,
    cricketLeaguesFromHeader: cricketLeaguesFromHeader, heat: heat, isNepal: isNepal, NEPAL_RE: NEPAL_RE
  };
});
