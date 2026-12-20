#!/usr/bin/env node
/**
 * Builds data/research.json — the scholarly archive behind the Articles page.
 *
 * Source: OpenAlex (https://openalex.org), a free, open catalogue of research papers.
 * No dependencies; needs Node 18+ (built-in fetch).
 *
 * Optional environment variables:
 *   OPENALEX_API_KEY   free key from https://openalex.org/settings/api — raises the daily request
 *                      budget 10x. Store it as a GitHub secret of the same name. Works without it too.
 *   FORCE=1            refresh even if the file was built less than MIN_HOURS ago.
 *
 * Behaviour is deliberately gentle: if OpenAlex refuses (rate limit, outage) the existing
 * file is kept and the script still exits 0, so the workflow never turns red for that.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'data', 'research.json');
const API = (process.env.OPENALEX_BASE || 'https://api.openalex.org') + '/works';   // OPENALEX_BASE: for tests only
const KEY = (process.env.OPENALEX_API_KEY || '').trim();

const MIN_HOURS = 11;          // don't hit the API more often than this
const RECENT_DAYS = 150;       // "new research" window
const KEEP_DAYS = 420;         // how long ordinary papers stay in the archive
const CAP = 1500;              // maximum papers stored
const PER_TOPIC_RECENT = 40;
const PER_TOPIC_CLASSIC = 12;  // most-cited papers of the last few years
const CLASSIC_YEARS = 6;
const MAX_ABSTRACT = 900;

// Collections shown as chips on the Articles page. Boolean search syntax (AND / OR / quotes).
const TOPICS = [
  { id: 'gis',      label: 'GIS & Geospatial',        q: '"geographic information system" OR "geographic information systems" OR geospatial OR "spatial analysis" OR "web GIS"' },
  { id: 'rs',       label: 'Remote Sensing',          q: '"remote sensing" OR "Earth observation" OR "satellite imagery" OR LiDAR OR Sentinel OR Landsat' },
  { id: 'land',     label: 'Land & Cadastre',         q: 'cadastre OR cadastral OR "land administration" OR "land tenure" OR "land registration" OR "land records"' },
  { id: 'survey',   label: 'Surveying & Geodesy',     q: 'surveying OR geodesy OR GNSS OR photogrammetry OR "digital elevation model" OR UAV OR "drone mapping"' },
  { id: 'nepal',    label: 'Nepal',                   q: 'Nepal' },
  { id: 'hazards',  label: 'Himalayan Hazards',       q: '(Himalaya OR Himalayan OR Nepal) AND (landslide OR earthquake OR flood OR glacier OR "glacial lake" OR "disaster risk")' },
  { id: 'climate',  label: 'Climate & Water',         q: '(Himalaya OR Himalayan OR "South Asia" OR Nepal) AND ("climate change" OR "water resources" OR hydrology OR "land use change")' },
  { id: 'urban',    label: 'Urban & Spatial Planning', q: '"urban planning" OR "spatial planning" OR "urban growth" OR "smart city" OR "spatial data infrastructure"' },
  { id: 'governance', label: 'Public Administration', q: '(Nepal OR "South Asia") AND ("public administration" OR "civil service" OR "public service" OR "local government" OR federalism)' }
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log('[research]', ...a);

/* ---------- helpers ---------- */
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function clean(s) {
  return String(s || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
      }
      return ENT[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function rebuildAbstract(inv) {
  if (!inv || typeof inv !== 'object') return '';
  const words = [];
  for (const [w, positions] of Object.entries(inv)) {
    if (!Array.isArray(positions)) continue;
    for (const p of positions) if (Number.isInteger(p) && p >= 0 && p < 20000) words[p] = w;
  }
  let t = clean(words.filter((x) => x !== undefined).join(' '));
  t = t.replace(/^abstract[:.\s-]+/i, '');
  if (t.length > MAX_ABSTRACT) {
    const cut = t.slice(0, MAX_ABSTRACT);
    const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
    t = (stop > MAX_ABSTRACT * 0.55 ? cut.slice(0, stop + 1) : cut.replace(/\s+\S*$/, '') + '\u2026');
  }
  return t;
}

const httpsUrl = (u) => {
  try { const x = new URL(String(u)); return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : ''; } catch { return ''; }
};

function shape(w, topic, classic) {
  const title = clean(w.display_name || w.title);
  const abstract = rebuildAbstract(w.abstract_inverted_index);
  const doi = String(w.doi || '').replace(/^https?:\/\/doi\.org\//i, '');
  const loc = w.primary_location || {};
  const url = httpsUrl(doi ? 'https://doi.org/' + doi : '') || httpsUrl(loc.landing_page_url) || httpsUrl(w.id);
  if (!title || !abstract || !url) return null;
  const authorships = Array.isArray(w.authorships) ? w.authorships : [];
  const authors = authorships.map((a) => clean(a && a.author && a.author.display_name)).filter(Boolean);
  const oa = w.open_access || {};
  const oaUrl = httpsUrl(oa.oa_url);
  const tags = (Array.isArray(w.topics) ? w.topics : []).map((t) => clean(t && t.display_name)).filter(Boolean).slice(0, 3);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(w.publication_date || '') ? w.publication_date : (w.publication_year ? w.publication_year + '-01-01' : '');
  if (!date) return null;
  return {
    id: String(w.id || url).replace('https://openalex.org/', ''),
    title, abstract,
    authors: authors.slice(0, 8), authorCount: authors.length,
    journal: clean(loc.source && loc.source.display_name) || '',
    type: w.type === 'preprint' ? 'preprint' : 'article',
    date, year: Number(date.slice(0, 4)),
    doi, url,
    oa: !!oa.is_oa, oaUrl: oa.is_oa && oaUrl && oaUrl !== url ? oaUrl : '',
    cited: Number(w.cited_by_count) || 0,
    topic: topic.id, tags,
    classic: !!classic
  };
}

const SELECT = 'id,doi,display_name,publication_date,publication_year,type,cited_by_count,open_access,primary_location,authorships,topics,abstract_inverted_index';

class Blocked extends Error {}

async function api(params) {
  const u = new URL(API);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set('select', SELECT);
  if (KEY) u.searchParams.set('api_key', KEY);
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(u, { headers: { 'User-Agent': 'narayantripathi.com.np research-feed/1.0', Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
    if (res.status === 429 || res.status === 403) throw new Blocked('HTTP ' + res.status);
    if (res.status >= 500 && attempt === 0) { await sleep(3000); continue; }
    if (!res.ok) { const e = new Error('HTTP ' + res.status); e.status = res.status; throw e; }
    return res.json();
  }
  throw new Error('failed');
}

/* ---------- main ---------- */
async function readExisting() {
  try { return JSON.parse(await readFile(OUT, 'utf8')); } catch { return null; }
}

async function main() {
  const existing = await readExisting();
  if (existing && existing.generatedAt && !process.env.FORCE) {
    const age = (Date.now() - Date.parse(existing.generatedAt)) / 3600e3;
    if (age < MIN_HOURS) { log(`data is ${age.toFixed(1)} h old (< ${MIN_HOURS} h) — nothing to do`); return; }
  }

  const now = new Date();
  const from = new Date(now.getTime() - RECENT_DAYS * 86400e3).toISOString().slice(0, 10);
  const yr = now.getUTCFullYear();
  const found = new Map();
  const status = [];
  let blocked = false;

  for (const t of TOPICS) {
    if (blocked) break;
    const jobs = [
      { kind: 'recent',
        params: { search: t.q, filter: `type:article,from_publication_date:${from}`, per_page: String(PER_TOPIC_RECENT) },
        fallback: { search: t.q, filter: `type:article,publication_year:${yr - 1}-${yr}`, per_page: String(PER_TOPIC_RECENT) } },
      { kind: 'classic',
        params: { search: t.q, filter: `type:article,publication_year:${yr - CLASSIC_YEARS}-${yr}`, sort: 'cited_by_count:desc', per_page: String(PER_TOPIC_CLASSIC) } }
    ];
    for (const job of jobs) {
      try {
        let data;
        try { data = await api(job.params); }
        catch (e) { if (e.status === 400 && job.fallback) data = await api(job.fallback); else throw e; }
        let n = 0;
        for (const w of data.results || []) {
          const item = shape(w, t, job.kind === 'classic');
          if (!item) continue;
          const prev = found.get(item.id);
          if (prev) { prev.classic = prev.classic || item.classic; prev.cited = Math.max(prev.cited, item.cited); continue; }
          found.set(item.id, item); n++;
        }
        status.push({ topic: t.id, kind: job.kind, ok: true, items: n });
        log(`${t.id}/${job.kind}: +${n}`);
      } catch (e) {
        status.push({ topic: t.id, kind: job.kind, ok: false, error: e.message });
        log(`${t.id}/${job.kind}: ${e.message}`);
        if (e instanceof Blocked) { blocked = true; break; }
      }
      await sleep(1300);   // OpenAlex limits search requests to ~1/second without a key
    }
  }

  if (blocked) log('OpenAlex rate limit reached — keeping what we already have. (Add a free OPENALEX_API_KEY secret to avoid this.)');
  if (!found.size && existing) { log('nothing fetched — existing file kept'); return; }

  // merge with what we already had, refresh citation counts, expire old items
  const merged = new Map();
  for (const a of (existing && existing.articles) || []) merged.set(a.id, a);
  for (const a of found.values()) {
    const old = merged.get(a.id);
    merged.set(a.id, old ? { ...old, ...a, classic: old.classic || a.classic } : a);
  }
  const cutoff = Date.now() - KEEP_DAYS * 86400e3;
  let list = [...merged.values()].filter((a) => a.classic || Date.parse(a.date) >= cutoff);
  list.sort((x, y) => (y.date < x.date ? -1 : y.date > x.date ? 1 : 0));
  list = list.slice(0, CAP);

  const out = {
    generatedAt: now.toISOString(),
    source: 'OpenAlex',
    topics: TOPICS.map(({ id, label }) => ({ id, label })),
    featured: [],
    feedStatus: status,
    articles: list
  };

  await mkdir(path.dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(out) + '\n', 'utf8');
  log(`wrote ${list.length} papers (${found.size} fetched this run)`);
}

main().catch((e) => { console.error('[research] unexpected error:', e); process.exit(0); });
