/**
 * Krillion-grade answer normalization, canonical alias resolution,
 * weighted QWERTY Damerau-Levenshtein + phonetic skeleton autocorrect engine.
 *
 * Exports:
 *   window.PP_MATCHER = {
 *     norm, normJoined, stemPlural, phoneticKey, weightedEditDist, buildIndex, checkAnswer
 *   };
 */
(function (root) {
  'use strict';

  var SPELL_MAP = {
    colour: 'color',
    grey: 'gray',
    flavour: 'flavor',
    yoghurt: 'yogurt',
    doughnut: 'donut',
    aluminium: 'aluminum',
    sulphur: 'sulfur',
    tyre: 'tire',
    pyjamas: 'pajamas',
    jewellery: 'jewelry',
    chilli: 'chili',
    aeroplane: 'airplane',
    programme: 'program',
    cheque: 'check',
    catalogue: 'catalog',
    theatre: 'theater',
    centre: 'center',
    defence: 'defense',
    offence: 'offense',
    favour: 'favor',
    honour: 'honor',
    neighbour: 'neighbor',
    humour: 'humor',
    rumour: 'rumor',
    labour: 'labor',
    harbour: 'harbor',
    parlour: 'parlor',
    travelling: 'traveling',
    cancelled: 'canceled',
    moustache: 'mustache',
    omelette: 'omelet',
    pappad: 'papad',
    biriyani: 'biryani'
  };

  var PLURAL_EXCEPTIONS = new Set([
    'mars', 'venus', 'paris', 'chess', 'tennis', 'hummus', 'adidas', 'lexus',
    'crocs', 'lays', 'doritos', 'pringles', 'tcs', 'tvs', 'louis', 'hermes',
    'asics', 'bus', 'gas', 'glass', 'grass', 'moss', 'dress', 'swiss', 'wales',
    'laos', 'cyprus', 'barbados', 'honduras', 'bahamas', 'maldives',
    'philippines', 'netherlands', 'seychelles', 'comoros', 'mauritius',
    'cactus', 'octopus', 'platypus', 'walrus', 'hippopotamus', 'hibiscus',
    'lotus', 'iris', 'ibis', 'lynx', 'orion', 'basis', 'oasis', 'crisis',
    'lens', 'news', 'atlas', 'texas', 'kansas', 'arkansas', 'illinois',
    'mercedes', 'levis', 'dominos', 'popeyes', 'starbucks', 'cheetos'
  ]);

  var QWERTY_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
  var QWERTY_NEIGHBORS = (function buildNeighborMap() {
    var map = Object.create(null);
    var r, c, ch;
    var rowOffsets = [0, 0.25, 0.75];
    var coords = Object.create(null);

    for (r = 0; r < QWERTY_ROWS.length; r++) {
      for (c = 0; c < QWERTY_ROWS[r].length; c++) {
        ch = QWERTY_ROWS[r][c];
        coords[ch] = { x: c + rowOffsets[r], y: r };
        map[ch] = Object.create(null);
      }
    }

    var keys = Object.keys(coords);
    for (var i = 0; i < keys.length; i++) {
      var k1 = keys[i];
      var p1 = coords[k1];
      for (var j = 0; j < keys.length; j++) {
        if (i === j) continue;
        var k2 = keys[j];
        var p2 = coords[k2];
        var dx = p1.x - p2.x;
        var dy = p1.y - p2.y;
        if (dx * dx + dy * dy <= 1.85) {
          map[k1][k2] = true;
        }
      }
    }
    return map;
  })();

  var VOWELS = { a: true, e: true, i: true, o: true, u: true };

  var TIER_INFO = {
    1: { tier: 'common', rank: 1, pts: 10 },
    2: { tier: 'uncommon', rank: 2, pts: 30 },
    3: { tier: 'rare', rank: 3, pts: 60 },
    4: { tier: 'deep', rank: 4, pts: 85 },
    5: { tier: 'mythic', rank: 5, pts: 100 },
    common: { tier: 'common', rank: 1, pts: 10 },
    uncommon: { tier: 'uncommon', rank: 2, pts: 30 },
    rare: { tier: 'rare', rank: 3, pts: 60 },
    deep: { tier: 'deep', rank: 4, pts: 85 },
    mythic: { tier: 'mythic', rank: 5, pts: 100 }
  };

  function resolveTier(rawTier) {
    if (typeof rawTier === 'string') {
      var key = rawTier.trim().toLowerCase();
      if (TIER_INFO[key]) return TIER_INFO[key];
      var n = parseInt(key, 10);
      if (TIER_INFO[n]) return TIER_INFO[n];
    } else if (typeof rawTier === 'number' && TIER_INFO[rawTier]) {
      return TIER_INFO[rawTier];
    }
    return TIER_INFO[1];
  }

  /**
   * Normalize a string for matching:
   * lowercase, NFD diacritic strip, '&' -> ' and ', strip non-alphanumeric,
   * strip leading articles, collapse spaces, UK/US/Indian spelling normalizer.
   */
  function norm(s) {
    if (s == null) return '';
    var t = String(s)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

    if (!t) return '';
    t = t.replace(/^(the|a|an)\s+/, '');
    if (!t) return '';

    var parts = t.split(' ');
    for (var i = 0; i < parts.length; i++) {
      var mapped = SPELL_MAP[parts[i]];
      if (mapped) parts[i] = mapped;
    }
    return parts.join(' ');
  }

  /**
   * Normalized string with all whitespace removed.
   */
  function normJoined(s) {
    return norm(s).replace(/\s+/g, '');
  }

  /**
   * Safe word-end depluralizer (respects proper nouns / brand exceptions).
   */
  function stemPlural(s) {
    var t = norm(s);
    if (!t) return '';

    var parts = t.split(' ');
    var last = parts[parts.length - 1];
    if (last.length <= 3 || PLURAL_EXCEPTIONS.has(last)) {
      return t;
    }

    var stemmed = last;
    if (last === 'samosas') {
      stemmed = 'samosa';
    } else if (last.length > 4 && last.endsWith('ies')) {
      stemmed = last.slice(0, -3) + 'y';
    } else if (
      last.length > 4 &&
      (last.endsWith('oes') || last.endsWith('ches') || last.endsWith('shes') || last.endsWith('xes'))
    ) {
      stemmed = last.slice(0, -2);
    } else if (
      last.endsWith('s') &&
      !last.endsWith('ss') &&
      !last.endsWith('us') &&
      !last.endsWith('is') &&
      !last.endsWith('as')
    ) {
      stemmed = last.slice(0, -1);
    }

    parts[parts.length - 1] = stemmed;
    return parts.join(' ');
  }

  /**
   * Phonetic skeleton for words of length >= 6.
   */
  function phoneticKey(s) {
    var t = normJoined(s);
    if (t.length < 6) return '';

    t = t
      .replace(/ph/g, 'f')
      .replace(/ck/g, 'k')
      .replace(/q/g, 'k')
      .replace(/c([eiy])/g, 's$1')
      .replace(/z/g, 's')
      .replace(/v/g, 'w')
      .replace(/y/g, 'i')
      .replace(/([bcdfghjklmnpqrstvwxz])h/g, '$1')
      .replace(/(.)\1+/g, '$1');

    if (t.length > 1) {
      t = t[0] + t.slice(1).replace(/[aeiou]/g, '');
    }
    return t;
  }

  function isQwertyNeighbor(a, b) {
    return !!(QWERTY_NEIGHBORS[a] && QWERTY_NEIGHBORS[a][b]);
  }

  function subCost(a, b) {
    if (a === b) return 0;
    if (isQwertyNeighbor(a, b)) return 0.55;
    if (VOWELS[a] && VOWELS[b]) return 0.65;
    return 1.0;
  }

  /**
   * Optimal String Alignment (Damerau-Levenshtein) with weighted costs:
   * - Adjacent transposition: 0.85
   * - QWERTY keyboard neighbor substitution: 0.55
   * - Vowel-to-vowel substitution: 0.65
   * - Repeated-letter insertion/deletion: 0.50
   * - All other operations: 1.0
   */
  function weightedEditDist(a, b) {
    if (a === b) return 0;
    var m = a.length;
    var n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;

    var dp = new Array(m + 1);
    var i, j;
    for (i = 0; i <= m; i++) {
      dp[i] = new Array(n + 1);
      dp[i][0] = i === 0 ? 0 : dp[i - 1][0] + (i > 1 && a[i - 1] === a[i - 2] ? 0.5 : 1.0);
    }
    for (j = 1; j <= n; j++) {
      dp[0][j] = dp[0][j - 1] + (j > 1 && b[j - 1] === b[j - 2] ? 0.5 : 1.0);
    }

    for (i = 1; i <= m; i++) {
      var ai = a[i - 1];
      var delCost = i > 1 && ai === a[i - 2] ? 0.5 : 1.0;
      for (j = 1; j <= n; j++) {
        var bj = b[j - 1];
        var insCost = j > 1 && bj === b[j - 2] ? 0.5 : 1.0;
        var sCost = subCost(ai, bj);

        var best = dp[i - 1][j] + delCost;
        var ins = dp[i][j - 1] + insCost;
        if (ins < best) best = ins;
        var sub = dp[i - 1][j - 1] + sCost;
        if (sub < best) best = sub;

        if (i > 1 && j > 1 && ai === b[j - 2] && a[i - 2] === bj) {
          var trans = dp[i - 2][j - 2] + 0.85;
          if (trans < best) best = trans;
        }
        dp[i][j] = best;
      }
    }
    return dp[m][n];
  }

  function isPreferred(candidate, existing) {
    if (!existing) return true;
    if (candidate.tierRank !== existing.tierRank) {
      return candidate.tierRank < existing.tierRank;
    }
    if (candidate.isAlias !== existing.isAlias) {
      return !candidate.isAlias;
    }
    return false;
  }

  function setPreferred(map, key, entry) {
    if (!key) return;
    if (isPreferred(entry, map.get(key))) {
      map.set(key, entry);
    }
  }

  /**
   * Build search index for a prompt object.
   * Supports entries as [canonical, tier, aliases?] tuples
   * or { word, n, canonical, name, tier, aliases } objects.
   */
  function buildIndex(promptObj) {
    var exactMap = new Map();
    var joinedMap = new Map();
    var stemMap = new Map();
    var phoneticMap = new Map();
    var byCanonical = new Map();
    var forms = [];
    var seenForms = new Set();

    var entries = (promptObj && promptObj.entries) || [];
    for (var i = 0; i < entries.length; i++) {
      var raw = entries[i];
      var canonical, rawTier, aliases;

      if (Array.isArray(raw)) {
        canonical = raw[0];
        rawTier = raw[1];
        aliases = raw[2] || [];
      } else if (raw && typeof raw === 'object') {
        canonical = raw.canonical || raw.word || raw.n || raw.name || '';
        rawTier = raw.tier;
        aliases = raw.aliases || [];
      } else {
        continue;
      }

      if (!canonical) continue;
      canonical = String(canonical);

      var tInfo = resolveTier(rawTier);
      var canonicalKey = norm(canonical);
      if (!canonicalKey) continue;

      var canonicalMeta = {
        canonical: canonical,
        canonicalKey: canonicalKey,
        tier: tInfo.tier,
        tierRank: tInfo.rank,
        pts: tInfo.pts,
        origForm: canonical,
        isAlias: false
      };

      if (!byCanonical.has(canonicalKey) || isPreferred(canonicalMeta, byCanonical.get(canonicalKey))) {
        byCanonical.set(canonicalKey, canonicalMeta);
      }

      var allForms = [{ text: canonical, isAlias: false }];
      if (Array.isArray(aliases)) {
        for (var a = 0; a < aliases.length; a++) {
          if (aliases[a]) allForms.push({ text: String(aliases[a]), isAlias: true });
        }
      } else if (typeof aliases === 'string' && aliases) {
        allForms.push({ text: aliases, isAlias: true });
      }

      for (var f = 0; f < allForms.length; f++) {
        var origForm = allForms[f].text;
        var isAlias = allForms[f].isAlias;
        var nf = norm(origForm);
        if (!nf) continue;

        var nj = nf.replace(/\s+/g, '');
        var ns = stemPlural(nf);
        var nsj = ns.replace(/\s+/g, '');
        var pk = nj.length >= 6 ? phoneticKey(nj) : '';

        var rec = {
          canonical: canonical,
          canonicalKey: canonicalKey,
          tier: tInfo.tier,
          tierRank: tInfo.rank,
          pts: tInfo.pts,
          origForm: origForm,
          isAlias: isAlias
        };

        setPreferred(exactMap, nf, rec);
        setPreferred(joinedMap, nj, rec);
        setPreferred(stemMap, ns, rec);
        setPreferred(stemMap, nsj, rec);

        var formDedupKey = nf + '\0' + canonicalKey;
        if (!seenForms.has(formDedupKey)) {
          seenForms.add(formDedupKey);
          var formObj = {
            norm: nf,
            joined: nj,
            stem: ns,
            phonetic: pk,
            canonical: canonical,
            canonicalKey: canonicalKey,
            tier: tInfo.tier,
            tierRank: tInfo.rank,
            pts: tInfo.pts,
            origForm: origForm,
            isAlias: isAlias
          };
          forms.push(formObj);
          if (pk) {
            var bucket = phoneticMap.get(pk);
            if (!bucket) {
              bucket = [];
              phoneticMap.set(pk, bucket);
            }
            bucket.push(formObj);
          }
        }
      }
    }

    return {
      exactMap: exactMap,
      joinedMap: joinedMap,
      stemMap: stemMap,
      phoneticMap: phoneticMap,
      forms: forms,
      byCanonical: byCanonical
    };
  }

  function isUsed(usedCanonicalSet, key) {
    if (!usedCanonicalSet) return false;
    if (typeof usedCanonicalSet.has === 'function') {
      return usedCanonicalSet.has(key);
    }
    if (Array.isArray(usedCanonicalSet)) {
      return usedCanonicalSet.indexOf(key) !== -1;
    }
    return false;
  }

  function firstCharCompatible(a, b) {
    if (!a || !b) return false;
    if (a[0] === b[0]) return true;
    return a.length > 1 && b.length > 1 && a[0] === b[1] && a[1] === b[0];
  }

  /**
   * Check a user's answer against a prompt object.
   * Returns { status: 'ok'|'used'|'close'|'miss', ... }.
   */
  function checkAnswer(promptObj, rawInput, usedCanonicalSet) {
    if (!promptObj || rawInput == null) {
      return { status: 'miss', typed: rawInput };
    }

    if (!promptObj._idx) {
      promptObj._idx = buildIndex(promptObj);
    }
    var idx = promptObj._idx;

    var c = norm(rawInput);
    if (!c) {
      return { status: 'miss', typed: rawInput };
    }
    var cj = c.replace(/\s+/g, '');
    var cs = stemPlural(c);
    var csj = cs.replace(/\s+/g, '');

    // Step 1: exact -> joined -> plural stem lookup
    var hit = null;
    var matchedVia = 'exact';

    if (idx.exactMap.has(c)) {
      hit = idx.exactMap.get(c);
      matchedVia = hit.isAlias ? 'alias' : 'exact';
    } else if (idx.joinedMap.has(cj)) {
      hit = idx.joinedMap.get(cj);
      matchedVia = hit.isAlias ? 'alias' : 'norm';
    } else if (idx.stemMap.has(cs)) {
      hit = idx.stemMap.get(cs);
      matchedVia = hit.isAlias ? 'alias' : 'norm';
    } else if (idx.stemMap.has(csj)) {
      hit = idx.stemMap.get(csj);
      matchedVia = hit.isAlias ? 'alias' : 'norm';
    }

    if (hit) {
      if (isUsed(usedCanonicalSet, hit.canonicalKey)) {
        return { status: 'used', canonical: hit.canonical, canonicalKey: hit.canonicalKey };
      }
      return {
        status: 'ok',
        canonical: hit.canonical,
        canonicalKey: hit.canonicalKey,
        tier: hit.tier,
        pts: hit.pts,
        corrected: false,
        typed: rawInput,
        matchedVia: matchedVia
      };
    }

    // Step 2: Fuzzy autocorrect pass ONLY for length >= 4
    if (c.length < 4 || cj.length < 4) {
      return { status: 'miss', typed: rawInput };
    }

    var len = c.length;
    var maxD;
    if (len <= 5) {
      maxD = 1.05;
    } else if (len <= 8) {
      maxD = 1.80;
    } else {
      maxD = Math.min(2.6, len * 0.24);
    }

    var maxLenDelta = Math.ceil(maxD) + 1;
    var bestForm = null;
    var bestScore = Infinity;
    var bestRawDist = Infinity;
    var bestVia = 'fuzzy';
    var bestCandLen = 0;

    var forms = idx.forms;
    for (var i = 0; i < forms.length; i++) {
      var f = forms[i];
      if (
        Math.abs(c.length - f.norm.length) > maxLenDelta &&
        Math.abs(cj.length - f.joined.length) > maxLenDelta
      ) {
        continue;
      }

      var dNorm = weightedEditDist(c, f.norm);
      var dJoined = weightedEditDist(cj, f.joined);
      var d, useNorm;
      if (dNorm <= dJoined) {
        d = dNorm;
        useNorm = true;
      } else {
        d = dJoined;
        useNorm = false;
      }

      var cmpA = useNorm ? c : cj;
      var cmpB = useNorm ? f.norm : f.joined;
      if (len <= 5 && !firstCharCompatible(cmpA, cmpB)) {
        continue;
      }

      // Reject cross-entity near-misses like "australia" -> "austria"
      if (
        cmpA.length >= 6 &&
        Math.abs(cmpA.length - cmpB.length) >= 2 &&
        d >= 1.8 &&
        d / Math.max(cmpA.length, cmpB.length) > 0.20
      ) {
        continue;
      }

      if (
        d < bestScore - 1e-9 ||
        (Math.abs(d - bestScore) <= 1e-9 && bestForm && f.tierRank < bestForm.tierRank)
      ) {
        bestScore = d;
        bestRawDist = d;
        bestForm = f;
        bestVia = 'fuzzy';
        bestCandLen = cmpB.length;
      }
    }

    // Phonetic fallback for length >= 6
    if (cj.length >= 6) {
      var pk = phoneticKey(cj);
      var phoneticCap = Math.min(3.5, cj.length * 0.34);
      if (pk && idx.phoneticMap.has(pk)) {
        var bucket = idx.phoneticMap.get(pk);
        for (var j = 0; j < bucket.length; j++) {
          var pf = bucket[j];
          var pdNorm = weightedEditDist(c, pf.norm);
          var pdJoined = weightedEditDist(cj, pf.joined);
          var pd = pdNorm <= pdJoined ? pdNorm : pdJoined;
          if (pd > phoneticCap) continue;

          var pCandLen = pdNorm <= pdJoined ? pf.norm.length : pf.joined.length;
          var pInLen = pdNorm <= pdJoined ? c.length : cj.length;
          if (
            pInLen >= 6 &&
            Math.abs(pInLen - pCandLen) >= 2 &&
            pd >= 1.8 &&
            pd / Math.max(pInLen, pCandLen) > 0.20
          ) {
            continue;
          }

          var pScore = pd + 0.25;
          if (
            pScore < bestScore - 1e-9 ||
            (Math.abs(pScore - bestScore) <= 1e-9 && bestForm && pf.tierRank < bestForm.tierRank)
          ) {
            bestScore = pScore;
            bestRawDist = pd;
            bestForm = pf;
            bestVia = 'phonetic';
            bestCandLen = pCandLen;
          }
        }
      }
    }

    if (bestForm) {
      var accepted = bestVia === 'phonetic'
        ? bestRawDist <= Math.min(3.5, cj.length * 0.34)
        : bestRawDist <= maxD;

      if (accepted) {
        if (isUsed(usedCanonicalSet, bestForm.canonicalKey)) {
          return { status: 'used', canonical: bestForm.canonical, canonicalKey: bestForm.canonicalKey };
        }
        return {
          status: 'ok',
          canonical: bestForm.canonical,
          canonicalKey: bestForm.canonicalKey,
          tier: bestForm.tier,
          pts: bestForm.pts,
          corrected: true,
          typed: rawInput,
          matchedVia: bestVia
        };
      }

      if (bestRawDist <= maxD + 0.85) {
        return { status: 'close', typed: rawInput };
      }
    }

    return { status: 'miss', typed: rawInput };
  }

  var api = {
    norm: norm,
    normJoined: normJoined,
    stemPlural: stemPlural,
    phoneticKey: phoneticKey,
    weightedEditDist: weightedEditDist,
    buildIndex: buildIndex,
    checkAnswer: checkAnswer
  };

  if (root) {
    root.PP_MATCHER = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
