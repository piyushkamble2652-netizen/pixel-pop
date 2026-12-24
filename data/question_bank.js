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
 *   window.PP_BANK = { prompts, byId, packs, pickNext, check, getEntries };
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
  var RECENT_WINDOW = 60;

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

      prompts.push(rec);
      byId.set(id, rec);
      targetPack.push(rec);
      packs.all.push(rec);
    }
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
      return avail[Math.floor(Math.random() * avail.length)];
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
    return chosenAvail[Math.floor(Math.random() * chosenAvail.length)];
  }

  var API = {
    prompts: prompts,
    byId: byId,
    packs: packs,
    pickNext: pickNext,
    check: check,
    getEntries: getEntries
  };

  if (root) {
    root.PP_BANK = API;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = API;
  }
})(typeof window !== 'undefined' ? window : globalThis);
