#!/usr/bin/env node
/**
 * scripts/update-news.mjs
 *
 * Daily automation for the Articles page and the "Trending" block on the
 * News page.
 *
 * What it does:
 *   1. Downloads the public RSS/Atom feeds listed in SOURCES below
 *      (Nepal in English and Nepali, world news, technology, geomatics/GIS).
 *   2. Keeps only headline, a short plain-text summary, thumbnail URL, date
 *      and the link back to the original article. Nothing is copied in full,
 *      every card on the website links to the publisher's own page.
 *   3. Merges the new items into data/articles.json (the searchable archive),
 *      drops items older than RETAIN_DAYS and caps the archive size.
 *   4. Works out what is "trending" for Nepal / Nepali / World and writes
 *      data/trending.json. Trending = how many different outlets are covering
 *      the same story, how fresh it is, and how prominently the outlet placed
 *      it in its own feed.
 *
 * It has no npm dependencies. It needs the open internet, which a GitHub
 * Actions runner has: see .github/workflows/news-update.yml.
 *
 * Usage:   node scripts/update-news.mjs
 * Env:     NEWS_FIXTURE_DIR  (testing only) read <dir>/<source-id>.xml instead
 *                            of the network
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const ARTICLES_PATH = path.join(ROOT, 'data', 'articles.json');
const TRENDING_PATH = path.join(ROOT, 'data', 'trending.json');
const FIXTURE_DIR = process.env.NEWS_FIXTURE_DIR || '';

const RETAIN_DAYS = 45;          // how long an article stays searchable
const MAX_ARTICLES = 1400;       // hard cap on archive size
const PER_FEED_LIMIT = 40;       // newest items read from each feed
const TRENDING_WINDOW_HOURS = 72;
const TRENDING_SIZE = 12;
const FETCH_TIMEOUT_MS = 20000;
const UA = 'Mozilla/5.0 (compatible; NarayanTripathiNewsBot/1.0; +https://narayantripathi.com.np/articles)';

/* ------------------------------------------------------------------ *
 * Sources. To add or remove a source, edit this list and nothing else.
 *   section: nepal | world | tech | geo
 *   lang:    en | ne
 * A feed that is down on a given day is simply skipped.
 * ------------------------------------------------------------------ */
const SOURCES = [
  // Nepal, English
  { id: 'kp',        name: 'The Kathmandu Post',    url: 'https://kathmandupost.com/rss',                  section: 'nepal', lang: 'en' },
  { id: 'ok-en',     name: 'Onlinekhabar English',  url: 'https://english.onlinekhabar.com/feed',          section: 'nepal', lang: 'en' },
  { id: 'tht',       name: 'The Himalayan Times',   url: 'https://thehimalayantimes.com/rssFeed/14',       section: 'nepal', lang: 'en' },
  { id: 'ktm-trib',  name: 'Kathmandu Tribune',     url: 'https://kathmandutribune.com/feed/',             section: 'nepal', lang: 'en' },
  { id: 'khabarhub', name: 'Khabarhub English',    url: 'https://english.khabarhub.com/feed/',            section: 'nepal', lang: 'en' },
  // Nepal, Nepali
  { id: 'ok-ne',     name: 'अनलाइनखबर',              url: 'https://www.onlinekhabar.com/feed',              section: 'nepal', lang: 'ne' },
  { id: 'setopati',  name: 'सेतोपाटी',                url: 'https://www.setopati.com/feed',                  section: 'nepal', lang: 'ne' },
  { id: 'ratopati',  name: 'रातोपाटी',                url: 'https://www.ratopati.com/feed',                  section: 'nepal', lang: 'ne' },
  { id: 'rajdhani',  name: 'राजधानी',                 url: 'https://rajdhanidaily.com/feed/',                section: 'nepal', lang: 'ne' },
  { id: 'arthasarokar', name: 'अर्थ सरोकार',          url: 'https://arthasarokar.com/feed',                  section: 'nepal', lang: 'ne' },
  // World
  { id: 'bbc',       name: 'BBC News',              url: 'https://feeds.bbci.co.uk/news/world/rss.xml',    section: 'world', lang: 'en' },
  { id: 'aljazeera', name: 'Al Jazeera',            url: 'https://www.aljazeera.com/xml/rss/all.xml',      section: 'world', lang: 'en' },
  { id: 'guardian',  name: 'The Guardian',          url: 'https://www.theguardian.com/world/rss',          section: 'world', lang: 'en' },
  { id: 'dw',        name: 'DW',                    url: 'https://rss.dw.com/rdf/rss-en-all',              section: 'world', lang: 'en' },
  { id: 'npr',       name: 'NPR',                   url: 'https://feeds.npr.org/1004/rss.xml',             section: 'world', lang: 'en' },
  { id: 'france24',  name: 'France 24',             url: 'https://www.france24.com/en/rss',                section: 'world', lang: 'en' },
  // Technology
  { id: 'techpana',  name: 'TechPana',              url: 'https://techpana.com/feed/',                     section: 'tech', lang: 'en' },
  { id: 'techcrunch',name: 'TechCrunch',            url: 'https://techcrunch.com/feed/',                   section: 'tech', lang: 'en' },
  { id: 'wired',     name: 'WIRED',                 url: 'https://www.wired.com/feed/rss',                 section: 'tech', lang: 'en' },
  { id: 'verge',     name: 'The Verge',             url: 'https://www.theverge.com/rss/index.xml',         section: 'tech', lang: 'en' },
  { id: 'arstechnica', name: 'Ars Technica',       url: 'https://feeds.arstechnica.com/arstechnica/index', section: 'tech', lang: 'en' },
  // Geomatics / GIS
  { id: 'gislounge', name: 'GIS Lounge',            url: 'https://www.gislounge.com/feed/',                section: 'geo', lang: 'en' },
  { id: 'geoworld',  name: 'Geospatial World',      url: 'https://www.geospatialworld.net/feed/',          section: 'geo', lang: 'en' },
  { id: 'geoawesome', name: 'Geoawesomeness',      url: 'https://geoawesomeness.com/feed/',               section: 'geo', lang: 'en' },
  { id: 'nasa-eo',   name: 'NASA Earth Observatory', url: 'https://earthobservatory.nasa.gov/feeds/earth-observatory.rss', section: 'geo', lang: 'en' },
];

/* ------------------------------------------------------------------ *
 * Small, dependency-free RSS / Atom reader
 * ------------------------------------------------------------------ */

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  hellip: '…', copy: '©', reg: '®', trade: '™', laquo: '«', raquo: '»',
};

function decodeEntities(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(code); } catch { return ''; }
    }
    const k = e.toLowerCase();
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, k) ? NAMED_ENTITIES[k] : m;
  });
}

/** Strip CDATA wrapper, tags, entities, whitespace → plain text. */
function toText(raw) {
  let s = String(raw || '');
  s = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  // Entity-encoded markup (&lt;p&gt;) becomes real markup after decoding, and is then
  // stripped. Done twice because some feeds double-encode.
  for (let i = 0; i < 2; i++) {
    s = decodeEntities(s)
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/p>/gi, ' ')
      .replace(/<\/?[a-z][^>]*>/gi, ' ');
  }
  return s.replace(/\s+/g, ' ').trim();
}

function tagContent(block, names) {
  for (const n of names) {
    const re = new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i');
    const m = block.match(re);
    if (m && m[1].trim()) return m[1];
  }
  return '';
}

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'));
  return m ? decodeEntities(m[2] ?? m[3] ?? '') : '';
}

function absUrl(u, base) {
  if (!u) return '';
  try {
    const x = new URL(decodeEntities(u).trim(), base);
    if (x.protocol !== 'http:' && x.protocol !== 'https:') return '';
    return x.href;
  } catch { return ''; }
}

const httpsify = (u) => (u ? u.replace(/^http:\/\//i, 'https://') : '');

function pickImage(block, base) {
  // media:content / media:thumbnail / enclosure(image)
  const tags = block.match(/<(media:content|media:thumbnail|enclosure|itunes:image)\b[^>]*>/gi) || [];
  let best = '';
  for (const t of tags) {
    const url = attr(t, 'url') || attr(t, 'href');
    if (!url) continue;
    const type = attr(t, 'type').toLowerCase();
    const medium = attr(t, 'medium').toLowerCase();
    const looksImage = /^image\//.test(type) || medium === 'image' || /\.(jpe?g|png|webp|gif|avif)(\?|$)/i.test(url) || /media:thumbnail/i.test(t);
    if (!looksImage) continue;
    if (/^video\//.test(type) || /^audio\//.test(type)) continue;
    best = url;
    break;
  }
  if (!best) {
    // first <img> in content:encoded / description
    const html = decodeEntities(
      (tagContent(block, ['content:encoded']) + ' ' + tagContent(block, ['description', 'summary', 'content'])).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    );
    const m = html.match(/<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/i);
    if (m) best = m[1];
  }
  return httpsify(absUrl(best, base));
}

function pickLink(block, base) {
  // RSS <link>text</link>
  const plain = tagContent(block, ['link']);
  if (plain && !/^\s*<link/i.test(plain)) {
    const u = absUrl(toText(plain), base);
    if (u) return u;
  }
  // Atom <link href=… rel="alternate"/>
  const links = block.match(/<link\b[^>]*>/gi) || [];
  let fallback = '';
  for (const l of links) {
    const href = attr(l, 'href');
    if (!href) continue;
    const rel = attr(l, 'rel').toLowerCase();
    if (!rel || rel === 'alternate') return absUrl(href, base);
    if (!fallback) fallback = href;
  }
  if (fallback) return absUrl(fallback, base);
  const guid = toText(tagContent(block, ['guid', 'id']));
  return /^https?:\/\//i.test(guid) ? absUrl(guid, base) : '';
}

function parseDate(block) {
  const raw = toText(tagContent(block, ['pubDate', 'dc:date', 'published', 'updated', 'date']));
  if (!raw) return null;
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function parseFeed(xml, src) {
  const items = [];
  const blocks = xml.match(/<(item|entry)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi) || [];
  for (const b of blocks.slice(0, PER_FEED_LIMIT)) {
    const title = toText(tagContent(b, ['title']));
    const url = pickLink(b, src.url);
    if (!title || !url) continue;
    const summarySrc = tagContent(b, ['description', 'summary', 'content:encoded', 'content']);
    let summary = toText(summarySrc);
    // Many feeds append "The post X appeared first on Y."
    summary = summary.replace(/\s*The post .{0,200} appeared first on .{0,120}$/i, '').trim();
    if (summary.length > 240) summary = summary.slice(0, 237).replace(/\s+\S*$/, '') + '…';
    if (summary.toLowerCase() === title.toLowerCase()) summary = '';
    items.push({
      title: title.slice(0, 220),
      summary,
      url,
      image: pickImage(b, src.url),
      date: parseDate(b),
    });
  }
  return items;
}

/* ------------------------------------------------------------------ *
 * Fetching
 * ------------------------------------------------------------------ */

async function fetchFeed(src) {
  if (FIXTURE_DIR) {
    return fs.readFile(path.join(FIXTURE_DIR, `${src.id}.xml`), 'utf8');
  }
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(src.url, {
        headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        redirect: 'follow',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      lastErr = e;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw lastErr;
}

/* ------------------------------------------------------------------ *
 * Trending
 * ------------------------------------------------------------------ */

const STOP = new Set(('the a an and or of to in on at for with by from as is are was were be been it its this that these those ' +
  'after before over under into about amid says said say new will would could may might has have had not no more most than also ' +
  'how why what who when where which their his her our your up out off one two three live latest news update').split(' '));
const NE_STOP = new Set(['र', 'को', 'का', 'की', 'मा', 'ले', 'लाई', 'बाट', 'देखि', 'सम्म', 'पनि', 'नै', 'हो', 'छ', 'छन्', 'भयो', 'गरे', 'गर्न', 'गरेको', 'एक', 'यो', 'त्यो', 'तथा', 'वा', 'भने', 'अब', 'फेरि']);

function tokens(title) {
  return new Set(
    title.toLowerCase().normalize('NFC')
      .split(/[^\p{L}\p{N}\p{M}]+/u)
      .filter((w) => w.length > 2 && !STOP.has(w) && !NE_STOP.has(w))
  );
}

function similar(a, b) {
  if (!a.size || !b.size) return false;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  const jac = shared / (a.size + b.size - shared);
  return jac >= 0.45 || (shared >= 4 && jac >= 0.3);
}

function buildTrending(articles, section, lang, now) {
  const cutoff = now - TRENDING_WINDOW_HOURS * 3600e3;
  const pool = articles.filter((a) => a.section === section && a.lang === lang && Date.parse(a.date) >= cutoff);
  const clusters = [];
  for (const a of pool) {
    const tk = tokens(a.title);
    let hit = null;
    for (const c of clusters) {
      if (similar(tk, c.tk) || c.members.some((m) => similar(tk, m._tk))) { hit = c; break; }
    }
    const withTk = Object.assign({}, a, { _tk: tk });
    if (hit) { hit.members.push(withTk); for (const t of tk) hit.tk.add(t); }
    else clusters.push({ tk: new Set(tk), members: [withTk] });
  }
  const scored = clusters.map((c) => {
    const outlets = [...new Set(c.members.map((m) => m.source))];
    const newest = Math.max(...c.members.map((m) => Date.parse(m.date)));
    const ageH = Math.max(0, (now - newest) / 3600e3);
    const recency = Math.pow(0.5, ageH / 12);                     // half-life 12h
    const prominence = Math.max(...c.members.map((m) => m.rank ?? 0));
    const score = (outlets.length - 1) * 3 + recency * 5 + prominence * 2;
    // Representative = a member with an image if possible, else the freshest.
    const rep = [...c.members].sort((x, y) =>
      (y.image ? 1 : 0) - (x.image ? 1 : 0) || Date.parse(y.date) - Date.parse(x.date))[0];
    return { score, outlets, rep, newest };
  });
  scored.sort((a, b) => b.score - a.score || b.newest - a.newest);
  return scored.slice(0, TRENDING_SIZE).map((s) => ({
    id: s.rep.id,
    title: s.rep.title,
    summary: s.rep.summary.length > 180 ? s.rep.summary.slice(0, 177).replace(/\s+\S*$/, '') + '…' : s.rep.summary,
    url: s.rep.url,
    source: s.rep.source,
    image: s.rep.image || '',
    date: s.rep.date,
    coverage: s.outlets.length,
    outlets: s.outlets.slice(0, 6),
  }));
}

/* ------------------------------------------------------------------ *
 * Main
 * ------------------------------------------------------------------ */

const idFor = (url) => crypto.createHash('sha1').update(url).digest('hex').slice(0, 10);

async function readJson(p, fallback) {
  try { return JSON.parse(await fs.readFile(p, 'utf8')); } catch { return fallback; }
}

async function main() {
  const now = Date.now();
  const previous = await readJson(ARTICLES_PATH, { articles: [] });
  const byUrl = new Map((previous.articles || []).map((a) => [a.url, a]));

  const status = [];
  const results = await Promise.allSettled(SOURCES.map(async (src) => {
    const xml = await fetchFeed(src);
    const items = parseFeed(xml, src);
    if (!items.length) throw new Error('no items parsed');
    return { src, items };
  }));

  let okFeeds = 0;
  results.forEach((r, i) => {
    const src = SOURCES[i];
    if (r.status !== 'fulfilled') {
      status.push({ id: src.id, ok: false, error: String(r.reason && r.reason.message || r.reason).slice(0, 80) });
      console.warn(`✗ ${src.name}: ${r.reason && r.reason.message || r.reason}`);
      return;
    }
    okFeeds++;
    const { items } = r.value;
    status.push({ id: src.id, ok: true, items: items.length });
    console.log(`✓ ${src.name}: ${items.length} items`);
    items.forEach((it, idx) => {
      const prev = byUrl.get(it.url);
      let date = it.date && it.date.getTime() <= now + 36e5 ? it.date : null;
      const iso = (date || (prev ? new Date(prev.date) : new Date(now))).toISOString();
      byUrl.set(it.url, {
        id: idFor(it.url),
        title: it.title,
        summary: it.summary,
        url: it.url,
        image: it.image || (prev && prev.image) || '',
        source: src.name,
        sourceId: src.id,
        section: src.section,
        lang: src.lang,
        date: iso,
        // position in the outlet's own feed: 1 = very top, 0 = bottom
        rank: Number((1 - idx / Math.max(items.length, 1)).toFixed(2)),
      });
    });
  });

  if (okFeeds === 0) {
    console.error('No feed could be read. Leaving existing data untouched.');
    process.exit(1);
  }

  const cutoff = now - RETAIN_DAYS * 86400e3;
  const articles = [...byUrl.values()]
    .filter((a) => Date.parse(a.date) >= cutoff)
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    .slice(0, MAX_ARTICLES);

  // Automatic "featured": the strongest Nepal + world stories plus the freshest tech / GIS pieces.
  const trending = {
    nepal: buildTrending(articles, 'nepal', 'en', now),
    nepali: buildTrending(articles, 'nepal', 'ne', now),
    world: buildTrending(articles, 'world', 'en', now),
  };
  const featuredIds = [];
  const push = (list, n) => { for (const t of list) { if (n <= 0) break; if (!featuredIds.includes(t.id)) { featuredIds.push(t.id); n--; } } };
  push(trending.nepal, 2);
  push(trending.world, 2);
  push(articles.filter((a) => a.section === 'geo'), 1);
  push(articles.filter((a) => a.section === 'tech'), 1);

  const sourceList = SOURCES.map(({ id, name, section, lang }) => ({ id, name, section, lang }));

  const articlesOut = { generatedAt: new Date(now).toISOString(), sources: sourceList, featured: featuredIds, feedStatus: status, articles };
  const trendingOut = { generatedAt: new Date(now).toISOString(), ...trending };

  // Only touch the files when the content really changed, to avoid empty commits.
  const strip = (o) => JSON.stringify({ ...o, generatedAt: undefined, feedStatus: undefined });
  const oldArticles = await readJson(ARTICLES_PATH, null);
  const oldTrending = await readJson(TRENDING_PATH, null);
  let wrote = false;
  if (!oldArticles || strip(oldArticles) !== strip(articlesOut)) {
    await fs.writeFile(ARTICLES_PATH, JSON.stringify(articlesOut) + '\n');
    wrote = true;
  }
  if (!oldTrending || strip(oldTrending) !== strip(trendingOut)) {
    await fs.writeFile(TRENDING_PATH, JSON.stringify(trendingOut) + '\n');
    wrote = true;
  }
  console.log(`${okFeeds}/${SOURCES.length} feeds ok · ${articles.length} articles · trending nepal=${trending.nepal.length} nepali=${trending.nepali.length} world=${trending.world.length} · ${wrote ? 'data written' : 'no change'}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
