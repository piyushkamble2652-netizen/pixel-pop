#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------
const CONCURRENCY = 10;
const MAX_RETRIES = 2;
const TIMEOUT_MS = 15_000;
const RETRY_BASE_MS = 400;

const DIVE_START = '2026-07-16';
const DIVE_END = '2026-12-24';

const KRILLION_GAME_INDEX = 'https://krilliongame.com/krillion-answers/';
const KRILLION_GAME_BASE = 'https://krilliongame.com';

const KRILLION_ANSWERS_BASE = 'https://krillionanswers.com';
const KRILLION_ANSWERS_LISTINGS = [
  'https://krillionanswers.com/answers/unlimited/',
  'https://krillionanswers.com/answers/movies/',
  'https://krillionanswers.com/answers/sports/',
  'https://krillionanswers.com/answers/geography/',
];
const KRILLION_ANSWERS_SITEMAP = 'https://krillionanswers.com/sitemap.xml';

const DATA_DIR = path.resolve(__dirname, '..', 'data');
const PACKS = ['everyday', 'pop', 'world', 'food', 'nature', 'brands'];

const MIN_ANSWERS_PER_PROMPT = 12;
const LONG_ANSWER_THRESHOLD = 42;
const LONG_ANSWER_PROMPT_MIN = 25;
const MAX_SINGLE_COMMON_TIER = 220;
const MAX_MYTHIC_TIER = 50;
const MAX_TOTAL_ANSWERS = 380;

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// ---------------------------------------------------------------------------
// HTML entity decoding & text cleaning
// ---------------------------------------------------------------------------
const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  rsquo: '\u2019',
  lsquo: '\u2018',
  rdquo: '\u201D',
  ldquo: '\u201C',
  sbquo: '\u201A',
  bdquo: '\u201E',
  ndash: '\u2013',
  mdash: '\u2014',
  hellip: '\u2026',
  bull: '\u2022',
  middot: '\u00B7',
  copy: '\u00A9',
  reg: '\u00AE',
  trade: '\u2122',
  deg: '\u00B0',
  times: '\u00D7',
  divide: '\u00F7',
  frac12: '\u00BD',
  frac14: '\u00BC',
  frac34: '\u00BE',
  prime: '\u2032',
  Prime: '\u2033',
  eacute: '\u00E9',
  Eacute: '\u00C9',
  egrave: '\u00E8',
  Egrave: '\u00C8',
  ecirc: '\u00EA',
  euml: '\u00EB',
  aacute: '\u00E1',
  Aacute: '\u00C1',
  agrave: '\u00E0',
  acirc: '\u00E2',
  auml: '\u00E4',
  atilde: '\u00E3',
  aring: '\u00E5',
  aelig: '\u00E6',
  iacute: '\u00ED',
  Iacute: '\u00CD',
  igrave: '\u00EC',
  icirc: '\u00EE',
  iuml: '\u00EF',
  oacute: '\u00F3',
  Oacute: '\u00D3',
  ograve: '\u00F2',
  ocirc: '\u00F4',
  ouml: '\u00F6',
  otilde: '\u00F5',
  oslash: '\u00F8',
  uacute: '\u00FA',
  Uacute: '\u00DA',
  ugrave: '\u00F9',
  ucirc: '\u00FB',
  uuml: '\u00FC',
  ntilde: '\u00F1',
  Ntilde: '\u00D1',
  ccedil: '\u00E7',
  Ccedil: '\u00C7',
  szlig: '\u00DF',
  yacute: '\u00FD',
  yuml: '\u00FF',
  oelig: '\u0153',
  OElig: '\u0152',
  euro: '\u20AC',
  pound: '\u00A3',
  yen: '\u00A5',
  cent: '\u00A2',
  iexcl: '\u00A1',
  iquest: '\u00BF',
  laquo: '\u00AB',
  raquo: '\u00BB',
  shy: '',
  zwj: '',
  zwnj: '',
};

function decodeHtmlEntities(input) {
  if (typeof input !== 'string' || !input) return '';
  let str = input;
  // Decode up to 2 passes to handle double-encoded entities like &amp;#39;
  for (let pass = 0; pass < 2; pass++) {
    const next = str
      .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
        const cp = parseInt(hex, 16);
        return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      })
      .replace(/&#(\d+);/g, (_, dec) => {
        const cp = parseInt(dec, 10);
        return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      })
      .replace(/&([a-zA-Z][a-zA-Z0-9]+);/g, (match, name) => {
        if (Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, name)) {
          return NAMED_ENTITIES[name];
        }
        return match;
      });
    if (next === str) break;
    str = next;
  }
  return str;
}

const CONTROL_CHAR_RE = /[\x00-\x1F\x7F\uFFFD]/;
const MOJIBAKE_RE = /(?:Ã[\x80-\xBF]|â€[\x80-\xBF\u2018-\u203A]|Â[\xA0-\xBF]|Ð[\x80-\xBF]|Ñ[\x80-\xBF])/;

function cleanPromptText(raw) {
  if (typeof raw !== 'string') return '';
  let text = decodeHtmlEntities(raw.replace(/<[^>]+>/g, ' '));
  text = text
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Strip noisy IMDb vote metadata suffixes
  text = text.replace(/\s*\(\s*\d[\d,]*\+?\s*IMDb\s+votes?\s*\)/gi, '');
  // Strip trailing periods and normalize whitespace again
  text = text.replace(/\s+/g, ' ').replace(/\.+$/, '').trim();
  return text;
}

function promptKey(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function cleanAnswerText(raw) {
  if (typeof raw !== 'string') return '';
  let text = decodeHtmlEntities(raw);
  text = text
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';
  if (CONTROL_CHAR_RE.test(text)) return '';
  if (MOJIBAKE_RE.test(text)) return '';
  return text;
}

function answerCleanlinessCompare(a, b) {
  // Prefer shorter answers, then answers without parentheticals/slashes, then alphabetical
  const aParen = /[()\/]/.test(a) ? 1 : 0;
  const bParen = /[()\/]/.test(b) ? 1 : 0;
  if (a.length !== b.length) return a.length - b.length;
  if (aParen !== bParen) return aParen - bParen;
  return a.localeCompare(b);
}

function selectBalancedByFirstLetter(items, limit) {
  if (limit <= 0) return [];
  if (items.length <= limit) return items;

  const buckets = new Map();
  for (const item of items) {
    const ch = String(item).trim().charAt(0).toLowerCase();
    const key = /^[a-z]$/.test(ch) ? ch : '#';
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(item);
  }

  for (const list of buckets.values()) {
    list.sort(answerCleanlinessCompare);
  }

  const keys = Array.from(buckets.keys()).sort((a, b) => {
    if (a === '#') return 1;
    if (b === '#') return -1;
    return a.localeCompare(b);
  });

  const selected = [];
  let round = 0;
  while (selected.length < limit) {
    let added = false;
    for (const key of keys) {
      const list = buckets.get(key);
      if (round < list.length) {
        selected.push(list[round]);
        added = true;
        if (selected.length >= limit) break;
      }
    }
    if (!added) break;
    round++;
  }
  return selected;
}

// ---------------------------------------------------------------------------
// Tier mapping helpers
// ---------------------------------------------------------------------------
function mapTier(tierOrScore, scoreFallback) {
  if (typeof tierOrScore === 'string') {
    const t = tierOrScore.toLowerCase().replace(/[\s_-]+/g, '');
    if (t === 'krillion' || t === 'mythic' || t === 'legendary') return 4;
    if (t === 'deepcut' || t === 'deep') return 3;
    if (t === 'rare') return 2;
    if (t === 'schooler' || t === 'tooclever' || t === 'uncommon') return 1;
    if (t === 'plankton' || t === 'common') return 0;
    const parsed = Number(t);
    if (Number.isFinite(parsed)) return mapScore(parsed);
  }
  if (typeof tierOrScore === 'number' && Number.isFinite(tierOrScore)) {
    // Handle direct tier index 0..4 vs score 10/15/30/60/85/100
    if (tierOrScore >= 0 && tierOrScore <= 4 && Number.isInteger(tierOrScore)) {
      return tierOrScore;
    }
    return mapScore(tierOrScore);
  }
  if (typeof scoreFallback === 'number' && Number.isFinite(scoreFallback)) {
    return mapScore(scoreFallback);
  }
  if (typeof scoreFallback === 'string') {
    const n = Number(scoreFallback);
    if (Number.isFinite(n)) return mapScore(n);
  }
  return null;
}

function mapScore(score) {
  if (score === 100 || score >= 95) return 4;
  if (score === 85 || score >= 75) return 3;
  if (score === 60 || score >= 45) return 2;
  if (score === 30 || score === 15 || score >= 12) return 1;
  if (score === 10 || score >= 0) return 0;
  return null;
}

function percentileTier(index, total) {
  // Items sorted descending by pick count (index 0 = most popular)
  if (total <= 0) return 2;
  const pct = (index / total) * 100;
  if (pct < 12) return 0; // top 12% -> common
  if (pct < 32) return 1; // next 20% -> uncommon
  if (pct < 57) return 2; // next 25% -> rare
  if (pct < 90) return 3; // next 33% -> deep
  return 4;               // bottom 10% -> mythic
}

// ---------------------------------------------------------------------------
// Pack classification heuristics
// ---------------------------------------------------------------------------
const PACK_RULES = [
  {
    pack: 'brands',
    patterns: [
      /\b(?:brands?|compan(?:y|ies)|logos?|airlines?|automakers?|sneakers?|fashion houses?|banks?|retailers?|stores?|chains?|apps?|software|websites?|tech compan(?:y|ies)|smartphones?|soda brands?|toy brands?|car brands?|shoe brands?|clothing brands?|luxury brands?|fast[- ]?food chains?|supermarkets?)\b/i,
      /\b(?:car|shoe|phone|tech|clothing|makeup|watch|luxury|airline|bank)\s+(?:brand|company|maker|manufacturer)\b/i,
    ],
  },
  {
    pack: 'food',
    patterns: [
      /\b(?:cand(?:y|ies)|foods?|dish(?:es)?|drinks?|fruits?|vegetables?|veggies?|desserts?|snacks?|breads?|cheeses?|pizzas?|pastas?|soups?|sauces?|spices?|herbs?|meats?|beers?|wines?|coffees?|teas?|cookies?|cakes?|restaurants?|fast food|cereals?|breakfasts?|meals?|bake[sd]?|baking|fr(?:y|ied)|cook(?:ed|ing)?|kitchens?|ice creams?|flavou?rs?|chocolates?|pastr(?:y|ies)|beverages?|sodas?|cocktails?|condiments?|sandwiches?|burgers?|salads?|pies?|noodles?|seafood|sushis?|tacos?|breakfast|lunch|dinner|edible|sweet|sour|spicy|salty)\b/i,
    ],
  },
  {
    pack: 'world',
    patterns: [
      /\b(?:countr(?:y|ies)|cit(?:y|ies)|capitals?|states?|rivers?|mountains?|lakes?|oceans?|seas?|islands?|deserts?|continents?|borders?|coastlines?|flags?|languages?|currenc(?:y|ies)|empires?|landmarks?|wonders?|national parks?|territor(?:y|ies)|regions?|europe(?:an)?|asia(?:n)?|africa(?:n)?|america(?:n)?|india(?:n)?|geograph(?:y|ic)|peninsulas?|volcano(?:es)?|strait|bay|gulf|glacier|canyon|archipelago|time zones?|provinces?|prefectures?|subcontinents?)\b/i,
      /\b(?:U\.S\.|US|U\.K\.|UK|USA|EU|UN)\b/,
    ],
  },
  {
    pack: 'nature',
    patterns: [
      /\b(?:animals?|mammals?|birds?|fish(?:es)?|reptiles?|insects?|bugs?|dogs?|cats?|plants?|trees?|flowers?|elements?|planets?|space|stars?|galax(?:y|ies)|science|chemicals?|bones?|organs?|bod(?:y|ies)|weather|clouds?|rocks?|minerals?|gems?|gemstones?|dinosaurs?|sea creatures?|ocean creatures?|amphibians?|species|wildlife|marsupials?|rodents?|primates?|sharks?|whales?|snakes?|spiders?|butterflies|constellations?|moons?|metals?|gases?|atoms?|molecules?|fossils?|habitats?|biomes?|storms?|disasters?|anatomy|muscles?)\b/i,
    ],
  },
  {
    pack: 'pop',
    patterns: [
      /\b(?:movies?|films?|tv|television|shows?|sitcoms?|anime|cartoons?|characters?|actors?|actresses?|directors?|songs?|singers?|bands?|music|albums?|rappers?|k-?pop|sports?|nba|nfl|mlb|nhl|fifa|olympics?|athletes?|teams?|games?|video games?|nintendo|pok[eé]mon|superhero(?:es)?|villains?|comics?|books?|novels?|authors?|myths?|mythology|disney|pixar|marvel|dc|oscar|grammy|emmy|billboard|soundtracks?|musicals?|operas?|plays?|novels?|poets?|wizards?|franchises?|consoles?|board games?|arcade|stadiums?|tournaments?|champions?|coaches?|players?|mascots?|celebrities|youtubers?|streamers?|podcasts?|memes?)\b/i,
    ],
  },
];

function classifyPack(promptText) {
  for (const rule of PACK_RULES) {
    for (const re of rule.patterns) {
      if (re.test(promptText)) {
        return rule.pack;
      }
    }
  }
  return 'everyday';
}

// ---------------------------------------------------------------------------
// Networking helpers
// ---------------------------------------------------------------------------
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchText(url, options = {}) {
  const { accept = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } = options;
  let lastErr = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: accept,
          'Accept-Language': 'en-US,en;q=0.9',
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status === 404) {
        return { ok: false, status: 404, text: '' };
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const text = await res.text();
      return { ok: true, status: res.status, text };
    } catch (err) {
      lastErr = err;
      if (attempt < MAX_RETRIES) {
        await sleep(RETRY_BASE_MS * (attempt + 1));
      }
    }
  }
  return { ok: false, status: 0, text: '', error: lastErr ? lastErr.message : 'Unknown error' };
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const count = Math.min(limit, items.length);
  const runners = Array.from({ length: count }, async () => {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

// ---------------------------------------------------------------------------
// Source 1: krilliongame.com daily dives
// ---------------------------------------------------------------------------
function generateDateRange(startIso, endIso) {
  const dates = [];
  const cur = new Date(`${startIso}T00:00:00Z`);
  const end = new Date(`${endIso}T00:00:00Z`);
  while (cur <= end) {
    dates.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 1);
  }
  return dates;
}

function extractDiveUrlsFromIndex(html, targetDates) {
  const urlByDate = new Map();
  const hrefRe = /href\s*=\s*["']([^"']*\/krillion-answers\/[^"']*)["']/gi;
  let m;
  while ((m = hrefRe.exec(html)) !== null) {
    let rawHref = decodeHtmlEntities(m[1]).trim();
    if (!rawHref) continue;
    if (rawHref.startsWith('/')) rawHref = KRILLION_GAME_BASE + rawHref;
    const dateMatch = rawHref.match(/(20\d{2}-\d{2}-\d{2})/);
    if (dateMatch) {
      const date = dateMatch[1];
      if (!urlByDate.has(date)) {
        urlByDate.set(date, rawHref);
      }
    }
  }
  // Ensure every date in our requested range has a URL to try
  for (const date of targetDates) {
    if (!urlByDate.has(date)) {
      urlByDate.set(date, `${KRILLION_GAME_BASE}/krillion-answers/${date}/`);
    }
  }
  return Array.from(urlByDate.entries()).sort((a, b) => a[0].localeCompare(b[0]));
}

function parsePracticeDataFromHtml(html) {
  // Primary format: <script type="application/json" id="krilling-practice-data">...</script>
  const scriptRe = /<script\b[^>]*id\s*=\s*["']krill(?:ing|ion)-practice-data["'][^>]*>([\s\S]*?)<\/script>/i;
  const match = html.match(scriptRe);
  if (!match) return null;
  try {
    const json = JSON.parse(match[1].trim());
    const prompts = Array.isArray(json.prompts) ? json.prompts : [];
    const out = [];
    for (const p of prompts) {
      const text = p.text || p.prompt || p.question || '';
      if (!text) continue;
      const rawAnswers = Array.isArray(p.answers) ? p.answers : [];
      const pairs = [];
      for (const a of rawAnswers) {
        if (typeof a === 'object' && a !== null && !Array.isArray(a)) {
          const ans = a.answer ?? a.text ?? a.name ?? a.label ?? '';
          const tier = mapTier(a.tier, a.score);
          if (ans && tier !== null) pairs.push([String(ans), tier]);
        } else if (Array.isArray(a) && a.length >= 2) {
          const tier = mapTier(a[1], a[2]);
          if (a[0] && tier !== null) pairs.push([String(a[0]), tier]);
        }
      }
      if (pairs.length > 0) {
        out.push({ text, pairs });
      }
    }
    return out;
  } catch {
    return null;
  }
}

function parseDataLabelsFromHtml(html) {
  // Match data-labels="..." or data-labels='...'
  const matchDouble = html.match(/\bdata-labels\s*=\s*"([^"]+)"/i);
  const matchSingle = !matchDouble ? html.match(/\bdata-labels\s*=\s*'([^']+)'/i) : null;
  const rawAttr = matchDouble ? matchDouble[1] : matchSingle ? matchSingle[1] : null;
  if (!rawAttr) return null;
  try {
    return JSON.parse(decodeHtmlEntities(rawAttr));
  } catch {
    return null;
  }
}

function normalizeLabelPromptList(labelsJson) {
  // Returns array of { id, text }
  const out = [];
  const src = labelsJson && labelsJson.prompts ? labelsJson.prompts : labelsJson;
  if (Array.isArray(src)) {
    for (let i = 0; i < src.length; i++) {
      const item = src[i];
      if (typeof item === 'string') {
        out.push({ id: `p${i + 1}`, text: item });
      } else if (item && typeof item === 'object') {
        const id = item.id || `p${i + 1}`;
        const text = item.text || item.prompt || item.question || item.label || '';
        if (text) out.push({ id: String(id), text: String(text) });
      }
    }
  } else if (src && typeof src === 'object') {
    for (const [id, val] of Object.entries(src)) {
      if (typeof val === 'string') {
        out.push({ id, text: val });
      } else if (val && typeof val === 'object') {
        const text = val.text || val.prompt || val.question || val.label || '';
        if (text) out.push({ id, text: String(text) });
      }
    }
  }
  return out;
}

async function parseFallbackDive(date, html) {
  const labelsJson = parseDataLabelsFromHtml(html);
  if (!labelsJson) return null;
  const labelPrompts = normalizeLabelPromptList(labelsJson);
  if (labelPrompts.length === 0) return null;

  const selUrl = `${KRILLION_GAME_BASE}/data/player-selections-${date}.json`;
  const selRes = await fetchText(selUrl, { accept: 'application/json,*/*;q=0.8' });
  if (!selRes.ok || !selRes.text) return null;

  let selJson;
  try {
    selJson = JSON.parse(selRes.text);
  } catch {
    return null;
  }

  const selPrompts = selJson && selJson.prompts ? selJson.prompts : selJson;
  if (!selPrompts || typeof selPrompts !== 'object') return null;

  const out = [];
  for (let i = 0; i < labelPrompts.length; i++) {
    const { id, text } = labelPrompts[i];
    const entries =
      selPrompts[id] ||
      selPrompts[`p${i + 1}`] ||
      selPrompts[String(i + 1)] ||
      selPrompts[String(i)];
    if (!Array.isArray(entries) || entries.length === 0) continue;

    const normalized = [];
    for (const entry of entries) {
      if (Array.isArray(entry) && entry.length >= 2) {
        const ans = String(entry[0] ?? '').trim();
        const picks = Number(entry[1]);
        if (ans && Number.isFinite(picks)) normalized.push({ ans, picks });
      } else if (entry && typeof entry === 'object') {
        const ans = String(entry.answer ?? entry.text ?? entry.name ?? '').trim();
        const picks = Number(entry.picks ?? entry.count ?? entry.selections ?? 0);
        if (ans && Number.isFinite(picks)) normalized.push({ ans, picks });
      }
    }
    if (normalized.length === 0) continue;

    // Sort descending by pick count
    normalized.sort((a, b) => b.picks - a.picks || a.ans.localeCompare(b.ans));
    const total = normalized.length;
    const pairs = normalized.map((item, idx) => [item.ans, percentileTier(idx, total)]);
    out.push({ text, pairs });
  }

  return out.length > 0 ? out : null;
}

async function fetchAllDives() {
  const targetDates = generateDateRange(DIVE_START, DIVE_END);
  const indexRes = await fetchText(KRILLION_GAME_INDEX);
  const diveEntries = indexRes.ok
    ? extractDiveUrlsFromIndex(indexRes.text, targetDates)
    : targetDates.map((d) => [d, `${KRILLION_GAME_BASE}/krillion-answers/${d}/`]);

  const stats = {
    listedDates: diveEntries.length,
    fetched: 0,
    failed: 0,
    primaryParsed: 0,
    fallbackParsed: 0,
    unparsed: 0,
    promptsExtracted: 0,
  };

  const results = await mapLimit(diveEntries, CONCURRENCY, async ([date, url]) => {
    const res = await fetchText(url);
    if (!res.ok) {
      stats.failed++;
      return [];
    }
    stats.fetched++;

    const primary = parsePracticeDataFromHtml(res.text);
    if (primary && primary.length > 0) {
      stats.primaryParsed++;
      stats.promptsExtracted += primary.length;
      return primary;
    }

    const fallback = await parseFallbackDive(date, res.text);
    if (fallback && fallback.length > 0) {
      stats.fallbackParsed++;
      stats.promptsExtracted += fallback.length;
      return fallback;
    }

    stats.unparsed++;
    return [];
  });

  const allPrompts = [];
  for (const list of results) {
    for (const p of list) allPrompts.push(p);
  }
  return { prompts: allPrompts, stats };
}

// ---------------------------------------------------------------------------
// Source 2: krillionanswers.com
// ---------------------------------------------------------------------------
function extractQuestionSlugs(text, slugSet) {
  // Handle normal HTML URLs and escaped RSC JSON strings like \/questions\/slug\/
  const normalized = text.replace(/\\\//g, '/');
  const re = /\/questions\/([a-zA-Z0-9][a-zA-Z0-9_-]*)\/?/g;
  let m;
  while ((m = re.exec(normalized)) !== null) {
    const slug = m[1];
    if (slug && slug !== 'index' && slug !== 'page') {
      slugSet.add(slug);
    }
  }
}

function unescapeRscPayloads(html) {
  const chunks = [];
  // Extract Next.js App Router self.__next_f.push([1,"..."]) string chunks
  const rscRe = /self\.__next_f\.push\(\[\s*\d+\s*,\s*("(?:\\.|[^"\\])*")\s*\]\)/g;
  let m;
  while ((m = rscRe.exec(html)) !== null) {
    try {
      chunks.push(JSON.parse(m[1]));
    } catch {
      // Ignore malformed chunk
    }
  }
  return chunks;
}

function extractBalancedJson(text, startIdx) {
  const open = text[startIdx];
  const close = open === '[' ? ']' : '}';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = startIdx; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === open) {
      depth++;
    } else if (ch === close) {
      depth--;
      if (depth === 0) return text.slice(startIdx, i + 1);
    }
  }
  return null;
}

function extractQuestionTitle(html, rscText) {
  // 1. Prefer <h1>...</h1>
  const h1Match = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  if (h1Match) {
    const cleaned = cleanPromptText(h1Match[1]);
    if (cleaned.length >= 5) return cleaned;
  }

  // 2. Try JSON "question" or "title" in RSC chunks
  const sources = [rscText, html];
  for (const src of sources) {
    if (!src) continue;
    const qMatch = src.match(/"question"\s*:\s*"((?:\\.|[^"\\]){5,240})"/);
    if (qMatch) {
      try {
        const val = JSON.parse(`"${qMatch[1]}"`);
        const cleaned = cleanPromptText(val);
        if (cleaned.length >= 5) return cleaned;
      } catch {
        // ignore
      }
    }
    const tMatch = src.match(/"title"\s*:\s*"((?:\\.|[^"\\]){5,240})"/);
    if (tMatch) {
      try {
        const val = JSON.parse(`"${tMatch[1]}"`);
        const cleaned = cleanPromptText(val.replace(/\s*[-|–—]\s*Krillion\s*Answers.*$/i, ''));
        if (cleaned.length >= 5) return cleaned;
      } catch {
        // ignore
      }
    }
  }

  // 3. Fallback <title>
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch) {
    const cleaned = cleanPromptText(
      titleMatch[1].replace(/\s*[-|–—]\s*Krillion\s*Answers.*$/i, '')
    );
    if (cleaned.length >= 5) return cleaned;
  }
  return '';
}

function extractAnswerPairsFromBlob(blob, seenPairs) {
  if (!blob) return;

  // Pattern A: tuple pairs ["Answer", 85] or ["Answer", 100, ...]
  const tupleRe = /\[\s*"((?:\\.|[^"\\]){1,80})"\s*,\s*(10|15|30|60|85|100)\b(?:\s*,[^\]]*)?\]/g;
  let m;
  while ((m = tupleRe.exec(blob)) !== null) {
    try {
      const ans = JSON.parse(`"${m[1]}"`);
      const score = Number(m[2]);
      const tier = mapScore(score);
      if (ans && tier !== null) {
        seenPairs.push([ans, tier]);
      }
    } catch {
      // skip
    }
  }

  // Pattern B: object forms {"answer":"...","score":85} or {"text":"...","score":100} or {"name":"...","tier":"..."}
  const objScoreRe = /\{\s*"(?:answer|text|name|label)"\s*:\s*"((?:\\.|[^"\\]){1,80})"\s*,\s*[^{}]{0,80}?"score"\s*:\s*(10|15|30|60|85|100)\b/g;
  while ((m = objScoreRe.exec(blob)) !== null) {
    try {
      const ans = JSON.parse(`"${m[1]}"`);
      const tier = mapScore(Number(m[2]));
      if (ans && tier !== null) seenPairs.push([ans, tier]);
    } catch {
      // skip
    }
  }

  // Pattern C: reversed order {"score":85,"answer":"..."}
  const objScoreRevRe = /\{\s*"score"\s*:\s*(10|15|30|60|85|100)\b\s*,\s*[^{}]{0,80}?"(?:answer|text|name|label)"\s*:\s*"((?:\\.|[^"\\]){1,80})"/g;
  while ((m = objScoreRevRe.exec(blob)) !== null) {
    try {
      const ans = JSON.parse(`"${m[2]}"`);
      const tier = mapScore(Number(m[1]));
      if (ans && tier !== null) seenPairs.push([ans, tier]);
    } catch {
      // skip
    }
  }

  // Pattern D: {"answers": [...]} JSON array with nested objects/tuples
  const answersKeyRe = /"answers"\s*:\s*\[/g;
  while ((m = answersKeyRe.exec(blob)) !== null) {
    const arrStart = m.index + m[0].length - 1;
    const rawArr = extractBalancedJson(blob, arrStart);
    if (!rawArr || rawArr.length > 500_000) continue;
    try {
      const parsed = JSON.parse(rawArr);
      if (!Array.isArray(parsed)) continue;
      for (const item of parsed) {
        if (Array.isArray(item) && item.length >= 2) {
          const tier = mapTier(item[1], item[2]);
          if (typeof item[0] === 'string' && tier !== null) {
            seenPairs.push([item[0], tier]);
          }
        } else if (item && typeof item === 'object') {
          const ans = item.answer ?? item.text ?? item.name ?? item.label ?? '';
          const tier = mapTier(item.tier, item.score);
          if (typeof ans === 'string' && ans && tier !== null) {
            seenPairs.push([ans, tier]);
          }
        }
      }
    } catch {
      // ignore non-strict JSON
    }
  }
}

function parseKrillionAnswersPage(html) {
  const rscChunks = unescapeRscPayloads(html);
  const rscText = rscChunks.join('\n');

  const title = extractQuestionTitle(html, rscText);
  if (!title) return null;

  const pairs = [];
  if (rscText) extractAnswerPairsFromBlob(rscText, pairs);
  // Also scan script/HTML directly (unescaping JSON quotes if needed)
  extractAnswerPairsFromBlob(html, pairs);

  if (pairs.length === 0) return null;
  return { text: title, pairs };
}

async function fetchAllKrillionAnswers() {
  const slugSet = new Set();
  const stats = {
    listingsFetched: 0,
    sitemapFetched: false,
    uniqueSlugs: 0,
    pagesFetched: 0,
    pagesFailed: 0,
    pagesParsed: 0,
    pagesEmpty: 0,
    promptsExtracted: 0,
  };

  // 1. Fetch category listings
  const listingResults = await mapLimit(KRILLION_ANSWERS_LISTINGS, CONCURRENCY, async (url) => {
    return fetchText(url);
  });
  for (const res of listingResults) {
    if (res.ok) {
      stats.listingsFetched++;
      extractQuestionSlugs(res.text, slugSet);
      for (const chunk of unescapeRscPayloads(res.text)) {
        extractQuestionSlugs(chunk, slugSet);
      }
    }
  }

  // 2. Fetch sitemap.xml to catch every /questions/<slug>/
  const sitemapRes = await fetchText(KRILLION_ANSWERS_SITEMAP, {
    accept: 'application/xml,text/xml,*/*;q=0.8',
  });
  if (sitemapRes.ok) {
    stats.sitemapFetched = true;
    extractQuestionSlugs(sitemapRes.text, slugSet);
    // If sitemap index references child sitemaps, fetch those too
    const childUrls = [];
    const locRe = /<loc>\s*(https?:\/\/[^<]*sitemap[^<]*\.xml)\s*<\/loc>/gi;
    let m;
    while ((m = locRe.exec(sitemapRes.text)) !== null) {
      const childUrl = decodeHtmlEntities(m[1]).trim();
      if (childUrl && childUrl !== KRILLION_ANSWERS_SITEMAP) childUrls.push(childUrl);
    }
    if (childUrls.length > 0) {
      const childResults = await mapLimit(childUrls, CONCURRENCY, (u) =>
        fetchText(u, { accept: 'application/xml,text/xml,*/*;q=0.8' })
      );
      for (const r of childResults) {
        if (r.ok) extractQuestionSlugs(r.text, slugSet);
      }
    }
  }

  const slugs = Array.from(slugSet).sort();
  stats.uniqueSlugs = slugs.length;

  const pageResults = await mapLimit(slugs, CONCURRENCY, async (slug) => {
    const url = `${KRILLION_ANSWERS_BASE}/questions/${slug}/`;
    const res = await fetchText(url);
    if (!res.ok) {
      stats.pagesFailed++;
      return null;
    }
    stats.pagesFetched++;
    const parsed = parseKrillionAnswersPage(res.text);
    if (!parsed) {
      stats.pagesEmpty++;
      return null;
    }
    stats.pagesParsed++;
    stats.promptsExtracted++;
    return parsed;
  });

  const prompts = pageResults.filter(Boolean);
  return { prompts, stats };
}

// ---------------------------------------------------------------------------
// Merge, normalize, deduplicate & apply tier budgets
// ---------------------------------------------------------------------------
function mergeAndNormalize(rawPrompts) {
  const promptMap = new Map(); // key -> { text, answers: Map(lowerAns -> { text, tier }) }

  for (const item of rawPrompts) {
    const text = cleanPromptText(item.text);
    if (!text) continue;
    const key = promptKey(text);
    if (!key) continue;

    let entry = promptMap.get(key);
    if (!entry) {
      entry = { text, answers: new Map() };
      promptMap.set(key, entry);
    }

    for (const [rawAns, rawTier] of item.pairs) {
      const ans = cleanAnswerText(rawAns);
      if (!ans) continue;
      const tier = Number.isInteger(rawTier) && rawTier >= 0 && rawTier <= 4 ? rawTier : null;
      if (tier === null) continue;

      const lower = ans.toLowerCase();
      const existing = entry.answers.get(lower);
      if (!existing) {
        entry.answers.set(lower, { text: ans, tier });
      } else if (tier < existing.tier) {
        // Keep lowest / most-common tier if duplicated
        existing.tier = tier;
      }
    }
  }

  let droppedSmall = 0;
  const finalEntries = [];

  for (const entry of promptMap.values()) {
    let candidates = Array.from(entry.answers.values());

    // Drop answers > 42 chars when prompt has >= 25 answers
    if (candidates.length >= LONG_ANSWER_PROMPT_MIN) {
      candidates = candidates.filter((a) => a.text.length <= LONG_ANSWER_THRESHOLD);
    }

    // Group into 5 tiers
    const tiers = [[], [], [], [], []];
    for (const c of candidates) {
      tiers[c.tier].push(c.text);
    }

    // Keep 100% of common (0), uncommon (1), rare (2) — cap extreme outliers > MAX_SINGLE_COMMON_TIER
    for (let t = 0; t <= 2; t++) {
      if (tiers[t].length > MAX_SINGLE_COMMON_TIER) {
        tiers[t].sort(answerCleanlinessCompare);
        tiers[t] = tiers[t].slice(0, MAX_SINGLE_COMMON_TIER);
      }
    }

    // Keep up to MAX_MYTHIC_TIER mythic (4) answers
    if (tiers[4].length > MAX_MYTHIC_TIER) {
      tiers[4].sort(answerCleanlinessCompare);
      tiers[4] = tiers[4].slice(0, MAX_MYTHIC_TIER);
    }

    // Fill remaining budget up to MAX_TOTAL_ANSWERS with A-Z balanced deep (3) answers
    const usedWithoutDeep = tiers[0].length + tiers[1].length + tiers[2].length + tiers[4].length;
    const deepBudget = Math.max(0, MAX_TOTAL_ANSWERS - usedWithoutDeep);
    if (tiers[3].length > deepBudget) {
      tiers[3] = selectBalancedByFirstLetter(tiers[3], deepBudget);
    }

    const totalCount =
      tiers[0].length + tiers[1].length + tiers[2].length + tiers[3].length + tiers[4].length;

    if (totalCount < MIN_ANSWERS_PER_PROMPT) {
      droppedSmall++;
      continue;
    }

    const pack = classifyPack(entry.text);
    finalEntries.push({
      text: entry.text,
      pack,
      tiers,
      totalCount,
    });
  }

  return { entries: finalEntries, droppedSmall, rawUniqueCount: promptMap.size };
}

// ---------------------------------------------------------------------------
// Writer
// ---------------------------------------------------------------------------
function writePackFiles(entries) {
  fs.mkdirSync(DATA_DIR, { recursive: true });

  const byPack = {};
  for (const p of PACKS) byPack[p] = [];

  let idCounter = 1;
  for (const entry of entries) {
    const id = `kr_${String(idCounter++).padStart(4, '0')}`;
    byPack[entry.pack].push([id, entry.text, entry.tiers]);
  }

  const fileStats = [];
  let totalBytes = 0;

  for (const pack of PACKS) {
    const rows = byPack[pack];
    const jsonStr = JSON.stringify(rows)
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'")
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
    const content = `(function(r){r.PP_KRILLION_PACKS=r.PP_KRILLION_PACKS||{};r.PP_KRILLION_PACKS.${pack}=JSON.parse('${jsonStr}');})(typeof window!=='undefined'?window:globalThis);\n`;

    const filePath = path.join(DATA_DIR, `kr_${pack}.js`);
    fs.writeFileSync(filePath, content, 'utf8');
    const bytes = Buffer.byteLength(content, 'utf8');
    totalBytes += bytes;
    fileStats.push({
      pack,
      file: `data/kr_${pack}.js`,
      prompts: rows.length,
      kb: (bytes / 1024).toFixed(1),
    });
  }

  return { byPack, fileStats, totalBytes };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const started = Date.now();
  console.log('Fetching real Krillion prompts & answers...');

  const [diveResult, kaResult] = await Promise.all([
    fetchAllDives(),
    fetchAllKrillionAnswers(),
  ]);

  const combinedRaw = [...diveResult.prompts, ...kaResult.prompts];
  const { entries, droppedSmall, rawUniqueCount } = mergeAndNormalize(combinedRaw);
  const { byPack, fileStats, totalBytes } = writePackFiles(entries);

  const tierTotals = [0, 0, 0, 0, 0];
  let totalAnswers = 0;
  for (const e of entries) {
    for (let t = 0; t < 5; t++) {
      tierTotals[t] += e.tiers[t].length;
    }
    totalAnswers += e.totalCount;
  }

  const elapsedSec = ((Date.now() - started) / 1000).toFixed(1);

  console.log('\n=== Build Summary ===');
  console.log(`Elapsed: ${elapsedSec}s`);
  console.log('\nSource 1 (krilliongame.com daily dives):');
  console.log(`  Dates targeted:   ${diveResult.stats.listedDates}`);
  console.log(`  Dives fetched:    ${diveResult.stats.fetched} (failed/404: ${diveResult.stats.failed})`);
  console.log(`  Primary parsed:   ${diveResult.stats.primaryParsed}`);
  console.log(`  Fallback parsed:  ${diveResult.stats.fallbackParsed}`);
  console.log(`  Unparsed dives:   ${diveResult.stats.unparsed}`);
  console.log(`  Prompts extracted:${diveResult.stats.promptsExtracted}`);

  console.log('\nSource 2 (krillionanswers.com):');
  console.log(`  Listings fetched: ${kaResult.stats.listingsFetched}/${KRILLION_ANSWERS_LISTINGS.length}`);
  console.log(`  Sitemap fetched:  ${kaResult.stats.sitemapFetched ? 'yes' : 'no'}`);
  console.log(`  Unique slugs:     ${kaResult.stats.uniqueSlugs}`);
  console.log(`  Pages fetched:    ${kaResult.stats.pagesFetched} (failed: ${kaResult.stats.pagesFailed})`);
  console.log(`  Pages parsed:     ${kaResult.stats.pagesParsed} (empty: ${kaResult.stats.pagesEmpty})`);

  console.log('\nTotals:');
  console.log(`  Raw unique prompts:    ${rawUniqueCount}`);
  console.log(`  Dropped (<${MIN_ANSWERS_PER_PROMPT} answers): ${droppedSmall}`);
  console.log(`  Final unique prompts:  ${entries.length}`);
  console.log(`  Total answers:         ${totalAnswers}`);
  console.log(`  Per-tier answers:      [common=${tierTotals[0]}, uncommon=${tierTotals[1]}, rare=${tierTotals[2]}, deep=${tierTotals[3]}, mythic=${tierTotals[4]}]`);
  console.log(`  Total output size:     ${(totalBytes / 1024).toFixed(1)} KB (${(totalBytes / (1024 * 1024)).toFixed(2)} MB)`);

  console.log('\nPer-pack files:');
  for (const s of fileStats) {
    console.log(`  ${s.file.padEnd(20)} ${String(s.prompts).padStart(5)} prompts  ${s.kb.padStart(7)} KB`);
  }

  console.log('\nSample prompts (20):');
  const step = Math.max(1, Math.floor(entries.length / 20));
  const samples = [];
  let idxCounter = 0;
  for (const pack of PACKS) {
    for (const row of byPack[pack]) {
      if (idxCounter % step === 0 && samples.length < 20) {
        const count = row[2].reduce((sum, arr) => sum + arr.length, 0);
        samples.push(`  [${row[0]}] (${pack.padEnd(8)} | ${String(count).padStart(3)} ans) ${row[1]}`);
      }
      idxCounter++;
    }
  }
  for (const line of samples) console.log(line);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
