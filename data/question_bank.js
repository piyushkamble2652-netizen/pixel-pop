/**
 * Krillion & Puffer Party Question Bank Loader
 *
 * Fast, lazy-indexed loader for window.PP_KRILLION_PACKS:
 *   everyday, pop, world, food, nature, brands
 *
 * Each pack array contains tuples:
 *   [id, promptText, [commonArr, uncommonArr, rareArr, deepArr, mythicArr]]
 *
 * Exports:
 *   window.PP_BANK = { prompts, byId, packs, pickNext, check, getEntries, registerDynamic, learnAnswer };
 *   (and CommonJS module.exports when running in Node)
 */
(function (root) {
  'use strict';

  var M = root && root.PP_MATCHER;
  if (!M && typeof require === 'function') {
    try {
      M = require('./matcher.js');
    } catch (_) {
      M = null;
    }
  }

  var RAW_PACKS = (root && root.PP_KRILLION_PACKS) || {};
  var PACK_ORDER = ['everyday', 'pop', 'world', 'food', 'nature', 'brands'];
  var TIER_NAMES = ['common', 'uncommon', 'rare', 'deep', 'mythic'];
  var MIN_ENTRIES = 10;
  var MAX_CACHE = 16;
  var MAX_DYNAMIC = 60;
  var RECENT_WINDOW = 60;

  var UNIVERSAL_FUN_RE = /\b(?:movie|movies|film|films|tv show|show|cartoon|anime|food|foods|dish|dishes|snack|snacks|dessert|desserts|fruit|fruits|vegetable|vegetables|drink|drinks|beverage|animal|animals|dog|cat|bird|fish|insect|brand|brands|company|companies|logo|app|apps|job|jobs|career|profession|occupation|country|countries|city|cities|capital|capitals|music|song|songs|singer|band|instrument|sport|sports|olympic|game|games|video game|board game|toy|toys|everyday|household|kitchen|bathroom|school|office|travel|beach|holiday|starts with|start with|starting with|begins with|begin with|ends with|end with|ends in|end in|vowel|consonant|letter|one-word|single-word)\b/i;

  var US_OBSCURE_RE = /\b(?:u\.s\.\s+state|american\s+president|college\s+football|thanksgiving|u\.?s\.?\s+congress|senator|governor\s+of|american\s+civil\s+war|american\s+revolution|nickelodeon\s+90s)\b|\b(?:nfl|mlb|nhl)\s|\b(?:sat|act)\s/i;

  var prompts = [];
  var byId = new Map();
  var packs = {
    all: [],
    everyday: [],
    pop: [],
    world: [],
    food: [],
    nature: [],
    brands: []
  };

  // Lazy LRU cache of compiled PP_MATCHER indexes (max 16)
  var idxCache = new Map();
  // FIFO queue of live AI dynamic prompt IDs (max 60)
  var dynamicQueue = [];

  function scorePromptQuality(rec) {
    var q = 1.0;
    var text = rec && rec.prompt ? String(rec.prompt) : '';
    var len = text.length;
    if (len >= 16 && len <= 68) {
      q += 0.15;
    }

    var total = rec && typeof rec.totalCount === 'number' ? rec.totalCount : 0;
    if (total >= 80) {
      q += 0.3;
    }
    if (total >= 180) {
      q += 0.2;
    }

    if (rec && Array.isArray(rec.tiers)) {
      var populated = 0;
      for (var t = 0; t < 5; t++) {
        if (Array.isArray(rec.tiers[t]) && rec.tiers[t].length > 0) {
          populated++;
        }
      }
      if (populated === 5) {
        q += 0.25;
      }
    }

    if (UNIVERSAL_FUN_RE.test(text)) {
      q += 0.15;
    }

    if (US_OBSCURE_RE.test(text)) {
      q *= 0.45;
    }

    if (q < 0.35) q = 0.35;
    if (q > 1.8) q = 1.8;
    return q;
  }

  function makeName(promptText) {
    var s = String(promptText || '').trim();
    if (!s) return '';
    var cleaned = s
      .replace(/^(?:name|list|give|mention)\s+(?:me\s+)?(?:something|someone|an?|the|any|some|one)\s+/i, '')
      .replace(/^(?:name|list|give|mention)\s+(?:me\s+)?/i, '')
      .replace(/[.?!:;,\s]+$/g, '')
      .trim();
    if (!cleaned) {
      cleaned = s.replace(/[.?!:;,\s]+$/g, '').trim();
    }
    if (!cleaned) return s;
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }

  function expandEntries(promptObj) {
    if (!promptObj || !Array.isArray(promptObj.tiers)) return [];
    var out = [];
    var tiers = promptObj.tiers;
    for (var t = 0; t < 5; t++) {
      var arr = tiers[t];
      if (!Array.isArray(arr) || !arr.length) continue;
      var tierStr = TIER_NAMES[t];
      for (var i = 0; i < arr.length; i++) {
        var word = arr[i];
        if (word == null) continue;
        var text = typeof word === 'string' ? word : String(word);
        if (!text) continue;
        out.push([text, tierStr, []]);
      }
    }
    return out;
  }

  var PROMPT_PROTO = Object.defineProperty({}, 'entries', {
    get: function () {
      return expandEntries(this);
    },
    enumerable: false,
    configurable: true
  });

  // Build prompt metadata records quickly without expanding answer lists
  for (var pIdx = 0; pIdx < PACK_ORDER.length; pIdx++) {
    var packKey = PACK_ORDER[pIdx];
    var rawList = RAW_PACKS[packKey];
    if (!Array.isArray(rawList) || !rawList.length) continue;

    var targetPack = packs[packKey];
    for (var i = 0; i < rawList.length; i++) {
      var tuple = rawList[i];
      if (!Array.isArray(tuple) || tuple.length < 3) continue;

      var id = tuple[0];
      var promptText = tuple[1];
      var rawTiers = tuple[2];
      if (!id || !promptText || !Array.isArray(rawTiers)) continue;
      if (byId.has(id)) continue;

      var tiers = [
        Array.isArray(rawTiers[0]) ? rawTiers[0] : [],
        Array.isArray(rawTiers[1]) ? rawTiers[1] : [],
        Array.isArray(rawTiers[2]) ? rawTiers[2] : [],
        Array.isArray(rawTiers[3]) ? rawTiers[3] : [],
        Array.isArray(rawTiers[4]) ? rawTiers[4] : []
      ];

      var totalCount =
        tiers[0].length +
        tiers[1].length +
        tiers[2].length +
        tiers[3].length +
        tiers[4].length;

      if (totalCount < MIN_ENTRIES) continue;

      var rec = Object.create(PROMPT_PROTO);
      rec.id = id;
      rec.pack = packKey;
      rec.name = makeName(promptText);
      rec.prompt = String(promptText);
      rec.tiers = tiers;
      rec.totalCount = totalCount;
      rec.quality = scorePromptQuality(rec);

      prompts.push(rec);
      byId.set(id, rec);
      targetPack.push(rec);
      packs.all.push(rec);
    }
  }

  function registerDynamic(promptObj) {
    if (!promptObj || typeof promptObj !== 'object') return null;
    var id = promptObj.id ? String(promptObj.id).trim() : '';
    var promptText = promptObj.prompt ? String(promptObj.prompt).trim() : '';
    var rawTiers = promptObj.tiers;
    if (!id || !promptText || !Array.isArray(rawTiers)) return null;

    if (byId.has(id)) {
      return byId.get(id);
    }

    var tiers = [[], [], [], [], []];
    var totalCount = 0;
    for (var t = 0; t < 5; t++) {
      var arr = rawTiers[t];
      if (!Array.isArray(arr)) continue;
      for (var i = 0; i < arr.length; i++) {
        var val = arr[i];
        if (val == null) continue;
        var text = String(val).trim();
        if (!text) continue;
        tiers[t].push(text);
        totalCount++;
      }
    }

    var packKey =
      promptObj.pack && packs[promptObj.pack] && promptObj.pack !== 'all'
        ? promptObj.pack
        : 'everyday';

    var rec = Object.create(PROMPT_PROTO);
    rec.id = id;
    rec.pack = packKey;
    rec.name = makeName(promptText);
    rec.prompt = promptText;
    rec.tiers = tiers;
    rec.totalCount = totalCount;
    rec.isDynamic = true;
    rec.quality = 1.4;

    byId.set(id, rec);
    dynamicQueue.push(id);

    while (dynamicQueue.length > MAX_DYNAMIC) {
      var evictId = dynamicQueue.shift();
      if (evictId && byId.has(evictId)) {
        var evRec = byId.get(evictId);
        if (evRec && evRec.isDynamic) {
          byId.delete(evictId);
          idxCache.delete(evictId);
        }
      }
    }

    return rec;
  }

  function learnAnswer(promptId, canonical, tier, rawTyped) {
    var id = promptId && typeof promptId === 'object' ? promptId.id : promptId;
    var rec = byId.get(id);
    var cleanCanon = canonical != null ? String(canonical).trim() : '';
    if (!rec || !cleanCanon) return false;

    var tIdx = 2; // default 'rare'
    if (typeof tier === 'number' && tier >= 0 && tier <= 4) {
      tIdx = Math.floor(tier);
    } else if (typeof tier === 'string') {
      var found = TIER_NAMES.indexOf(tier.toLowerCase());
      if (found !== -1) tIdx = found;
    }
    var tierName = TIER_NAMES[tIdx];

    if (!Array.isArray(rec.tiers[tIdx])) {
      rec.tiers[tIdx] = [];
    }

    var lowerCanon = cleanCanon.toLowerCase();
    var exists = false;
    var targetArr = rec.tiers[tIdx];
    for (var i = 0; i < targetArr.length; i++) {
      var existing = targetArr[i];
      if (typeof existing === 'string' && existing.trim().toLowerCase() === lowerCanon) {
        exists = true;
        break;
      }
    }

    if (!exists) {
      targetArr.push(cleanCanon);
      rec.totalCount = (rec.totalCount || 0) + 1;
    }

    if (idxCache.has(rec.id) && M && typeof M.addToIndex === 'function') {
      M.addToIndex(idxCache.get(rec.id), cleanCanon, tierName, rawTyped ? [rawTyped] : []);
    }

    return true;
  }

  function getEntries(promptId) {
    var id = promptId && typeof promptId === 'object' ? promptId.id : promptId;
    var rec = byId.get(id);
    return rec ? expandEntries(rec) : [];
  }

  function getOrBuildIndex(rec) {
    var cached = idxCache.get(rec.id);
    if (cached) {
      // Refresh recency order in Map LRU
      idxCache.delete(rec.id);
      idxCache.set(rec.id, cached);
      return cached;
    }

    var idx = M.buildIndex({ entries: expandEntries(rec) });
    idxCache.set(rec.id, idx);

    if (idxCache.size > MAX_CACHE) {
      var oldestKey = idxCache.keys().next().value;
      idxCache.delete(oldestKey);
    }
    return idx;
  }

  function check(promptId, rawInput, usedKeys) {
    var id = promptId && typeof promptId === 'object' ? promptId.id : promptId;
    var rec = byId.get(id);
    if (!rec || !M) {
      return { status: 'miss', typed: rawInput };
    }
    var idx = getOrBuildIndex(rec);
    return M.checkAnswer({ _idx: idx }, rawInput, usedKeys);
  }

  function toRecentList(recentIds) {
    if (!recentIds) return [];
    if (Array.isArray(recentIds)) return recentIds;
    if (typeof recentIds.forEach === 'function') {
      var arr = [];
      recentIds.forEach(function (v) { arr.push(v); });
      return arr;
    }
    return [];
  }

  function filterAvailable(pool, recentWindow) {
    if (!pool.length) return pool;
    if (!recentWindow.length) return pool;

    var recentSet = new Set(recentWindow);
    var avail = [];
    for (var i = 0; i < pool.length; i++) {
      if (!recentSet.has(pool[i].id)) {
        avail.push(pool[i]);
      }
    }
    if (avail.length > 0) return avail;

    // Fallback cleanly when pack has <= RECENT_WINDOW prompts:
    // keep the newest possible tail exclusion without starving the pool.
    var maxExclude = Math.min(recentWindow.length, pool.length - 1);
    if (maxExclude <= 0) return pool;

    var tailSet = new Set();
    for (var j = recentWindow.length - 1; j >= 0 && tailSet.size < maxExclude; j--) {
      var rid = recentWindow[j];
      var rRec = byId.get(rid);
      if (rRec && pool.indexOf(rRec) !== -1) {
        tailSet.add(rid);
      }
    }
    var fallback = [];
    for (var k = 0; k < pool.length; k++) {
      if (!tailSet.has(pool[k].id)) {
        fallback.push(pool[k]);
      }
    }
    return fallback.length ? fallback : pool;
  }

  function pickWeighted(list) {
    if (!list || !list.length) return null;
    if (list.length === 1) return list[0];
    var total = 0;
    for (var i = 0; i < list.length; i++) {
      var w = list[i] && typeof list[i].quality === 'number' && list[i].quality > 0
        ? list[i].quality
        : 1.0;
      total += w;
    }
    if (total <= 0) {
      return list[Math.floor(Math.random() * list.length)];
    }
    var r = Math.random() * total;
    var acc = 0;
    for (var j = 0; j < list.length; j++) {
      var wj = list[j] && typeof list[j].quality === 'number' && list[j].quality > 0
        ? list[j].quality
        : 1.0;
      acc += wj;
      if (r < acc) return list[j];
    }
    return list[list.length - 1];
  }

  function pickNext(pack, round, recentIds) {
    var packKey = pack && packs[pack] ? pack : 'all';
    var fullRecent = toRecentList(recentIds);
    var recentWindow =
      fullRecent.length > RECENT_WINDOW
        ? fullRecent.slice(fullRecent.length - RECENT_WINDOW)
        : fullRecent;

    if (packKey !== 'all') {
      var pool = packs[packKey];
      if (!pool || !pool.length) return null;
      var avail = filterAvailable(pool, recentWindow);
      return pickWeighted(avail);
    }

    // Balanced pick across the 6 packs, preferring packs with fewer recent picks
    var recentPackCounts = {
      everyday: 0,
      pop: 0,
      world: 0,
      food: 0,
      nature: 0,
      brands: 0
    };
    for (var r = 0; r < recentWindow.length; r++) {
      var prev = byId.get(recentWindow[r]);
      if (prev && recentPackCounts[prev.pack] !== undefined) {
        recentPackCounts[prev.pack]++;
      }
    }

    var recentSet = new Set(recentWindow);
    var candidatePacks = [];
    var nonEmptyPacks = [];
    var minCount = Infinity;

    for (var p = 0; p < PACK_ORDER.length; p++) {
      var key = PACK_ORDER[p];
      var list = packs[key];
      if (!list || !list.length) continue;
      nonEmptyPacks.push(key);

      var hasFresh = false;
      for (var q = 0; q < list.length; q++) {
        if (!recentSet.has(list[q].id)) {
          hasFresh = true;
          break;
        }
      }
      if (!hasFresh) continue;

      var count = recentPackCounts[key];
      if (count < minCount) {
        minCount = count;
        candidatePacks = [key];
      } else if (count === minCount) {
        candidatePacks.push(key);
      }
    }

    if (!nonEmptyPacks.length) return null;

    var chosenPackKey;
    if (candidatePacks.length) {
      chosenPackKey = candidatePacks[Math.floor(Math.random() * candidatePacks.length)];
    } else {
      // Every prompt across all packs is in recentWindow; pick lowest-count non-empty pack
      minCount = Infinity;
      for (var n = 0; n < nonEmptyPacks.length; n++) {
        var nk = nonEmptyPacks[n];
        if (recentPackCounts[nk] < minCount) {
          minCount = recentPackCounts[nk];
          candidatePacks = [nk];
        } else if (recentPackCounts[nk] === minCount) {
          candidatePacks.push(nk);
        }
      }
      chosenPackKey = candidatePacks[Math.floor(Math.random() * candidatePacks.length)];
    }

    var chosenPool = packs[chosenPackKey];
    var chosenAvail = filterAvailable(chosenPool, recentWindow);
    return pickWeighted(chosenAvail);
  }

  var API = {
    prompts: prompts,
    byId: byId,
    packs: packs,
    pickNext: pickNext,
    check: check,
    getEntries: getEntries,
    registerDynamic: registerDynamic,
    learnAnswer: learnAnswer
  };

  if (root) {
    root.PP_BANK = API;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = API;
  }
})(typeof window !== 'undefined' ? window : globalThis);
