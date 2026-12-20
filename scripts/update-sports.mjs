#!/usr/bin/env node
/**
 * Builds data/sports.json — the scoreboard snapshot behind the Sports page.
 *
 * Source: ESPN's public (unofficial) scoreboard JSON. No dependencies; needs Node 18+.
 * The snapshot covers yesterday, today and tomorrow (UTC) so the page can show any
 * viewer's local "today", even in Nepal (UTC+5:45). While the page is open the browser also
 * refreshes live games directly, so the snapshot is mainly the first paint and the fallback.
 *
 * Gentle by design: ~30 leagues x 3 days, a few requests at a time. If ESPN refuses or a league
 * is unknown, that league is skipped; if nothing at all could be fetched the old file is kept.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'data', 'sports.json');
const MIN_MINUTES = 20;   // don't refetch more often than this
const KEEP_HOURS = 60;    // drop events older than this

// Load the shared normaliser (a UMD file) regardless of this package's module type.
const src = await readFile(path.join(ROOT, 'js', 'sports-core.js'), 'utf8');
const mod = { exports: {} };
new Function('module', 'exports', src)(mod, mod.exports);
const SC = mod.exports;

const log = (...a) => console.log('[sports]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const BASE = process.env.ESPN_BASE;   // tests only: point the script at a mock server
async function getJson(url) {
  if (BASE) url = url.replace('https://site.api.espn.com', BASE);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
      if (res.status === 429) { await sleep(4000); continue; }
      if (!res.ok) return null;
      return await res.json();
    } catch { await sleep(800); }
  }
  return null;
}

async function pool(items, size, fn) {
  let i = 0;
  const workers = Array.from({ length: size }, async () => {
    while (i < items.length) { const it = items[i++]; await fn(it); await sleep(120); }
  });
  await Promise.all(workers);
}

async function main() {
  let existing = null;
  try { existing = JSON.parse(await readFile(OUT, 'utf8')); } catch {}
  if (existing && existing.generatedAt && !process.env.FORCE) {
    const age = (Date.now() - Date.parse(existing.generatedAt)) / 60000;
    if (age < MIN_MINUTES) { log(`snapshot is ${age.toFixed(0)} min old — skipping`); return; }
  }

  const now = new Date();
  const days = [-1, 0, 1].map((d) => SC.ymd(new Date(now.getTime() + d * 86400e3)));

  // cricket: the header feed tells us which series are on right now
  let leagues = SC.LEAGUES.slice();
  const hdr = await getJson(SC.CRICKET_HEADER);
  const cricket = hdr ? SC.cricketLeaguesFromHeader(hdr) : [];
  log(`cricket series found: ${cricket.length}`);
  leagues = leagues.concat(cricket);

  const jobs = [];
  for (const cfg of leagues) {
    if (cfg.sport === 'cricket') jobs.push({ cfg, date: '' });          // cricket: current matches only
    else for (const d of days) jobs.push({ cfg, date: d });
  }

  const found = new Map();
  let ok = 0, failed = 0;
  await pool(jobs, 4, async ({ cfg, date }) => {
    const json = await getJson(SC.scoreboardUrl(cfg, date));
    if (!json) { failed++; return; }
    ok++;
    for (const it of SC.normalizeScoreboard(json, cfg)) found.set(it.lg + ':' + it.id, it);
  });
  log(`requests ok=${ok} failed=${failed}; events=${found.size}`);

  if (!found.size) {
    if (existing) { log('nothing fetched — keeping the previous snapshot'); return; }
    log('nothing fetched and no previous file — writing an empty snapshot');
  }

  // carry over recent events that this run no longer returns (e.g. yesterday's finals) so history doesn't vanish
  const cutoff = Date.now() - KEEP_HOURS * 3600e3;
  if (existing && Array.isArray(existing.events)) {
    for (const it of existing.events) {
      const k = it.lg + ':' + it.id;
      if (!found.has(k) && Date.parse(it.date) >= cutoff && it.state === 'post') found.set(k, it);
    }
  }
  const events = [...found.values()].filter((e) => Date.parse(e.date) >= cutoff || e.state === 'in')
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const usedLeagues = new Set(events.map((e) => e.lg));
  const out = {
    generatedAt: now.toISOString(),
    source: 'ESPN',
    leagues: leagues.filter((l) => usedLeagues.has(l.id)).map((l) => ({ id: l.id, sport: l.sport, path: l.path, name: l.name, w: l.w, s: l.s ? 1 : 0, dynamic: l.dynamic ? 1 : 0 })),
    events
  };
  await mkdir(path.dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(out) + '\n', 'utf8');
  log(`wrote ${events.length} events from ${out.leagues.length} competitions`);
}

main().catch((e) => { console.error('[sports] unexpected error:', e); process.exit(0); });
