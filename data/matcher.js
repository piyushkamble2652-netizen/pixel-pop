/**
 * Krillion-grade answer normalization, canonical alias resolution,
 * weighted QWERTY Damerau-Levenshtein + phonetic skeleton autocorrect engine.
 *
 * Exports:
 *   window.PP_MATCHER = {
 *     norm, normJoined, stemPlural, phoneticKey, weightedEditDist,
 *     buildIndex, addToIndex, checkAnswer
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
    biriyani: 'biryani',
    pao: 'pav',
    paav: 'pav',
    shwarma: 'shawarma',
    pumkin: 'pumpkin',
    resturant: 'restaurant',
    chappati: 'chapati',
    parota: 'paratha',
    parotta: 'paratha',
    dosai: 'dosa'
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

  var STOPWORDS = new Set([
    'the', 'a', 'an', 'of', 'in', 'on', 'at', 'to', 'for', 'and', 'or', 'with', 'by'
  ]);

  var SLANG_PAIRS = [
    ['tv', 'television'],
    ['fridge', 'refrigerator'],
    ['ac', 'air conditioner'],
    ['specs', 'glasses'],
    ['xmas', 'christmas'],
    ['veggie', 'vegetable'],
    ['choco', 'chocolate'],
    ['choc', 'chocolate'],
    ['doc', 'doctor'],
    ['vet', 'veterinarian'],
    ['cop', 'police officer'],
    ['cab', 'taxi'],
    ['nyc', 'new york city'],
    ['la', 'los angeles'],
    ['usa', 'united states'],
    ['us', 'united states'],
    ['uk', 'united kingdom'],
    ['uae', 'united arab emirates'],
    ['bttf', 'back to the future'],
    ['lotr', 'lord of the rings'],
    ['hp', 'harry potter'],
    ['got', 'game of thrones'],
    ['spidey', 'spider man'],
    ['bball', 'basketball'],
    ['vball', 'volleyball'],
    ['fball', 'football'],
    ['bbq', 'barbecue'],
    ['mac n cheese', 'macaroni and cheese'],
    ['pbj', 'peanut butter and jelly'],
    ['ro technician', 'water purifier mechanic'],
    ['ro mechanic', 'water purifier mechanic'],
    ['fridge mechanic', 'refrigerator technician'],
    ['ac guy', 'hvac technician'],
    ['ac mechanic', 'hvac technician'],
    ['wifi', 'wi fi'],
    ['cell', 'cell phone'],
    ['mic', 'microphone'],
    ['pic', 'picture'],
    ['photo', 'photograph'],
    ['bike', 'bicycle'],
    ['moto', 'motorcycle'],
    // Indian / Hinglish / South-Asian
    ['bhindi', 'okra'],
    ['brinjal', 'eggplant'],
    ['aubergine', 'eggplant'],
    ['capsicum', 'bell pepper'],
    ['coriander', 'cilantro'],
    ['curd', 'yogurt'],
    ['groundnut', 'peanut'],
    ['maize', 'corn'],
    ['roti', 'chapati'],
    ['golgappa', 'pani puri'],
    ['puchka', 'pani puri'],
    ['vada pao', 'vada pav'],
    ['paav bhaji', 'pav bhaji'],
    ['chai', 'tea'],
    ['aloo', 'potato'],
    ['gobhi', 'cauliflower'],
    ['chole', 'chickpeas'],
    ['paneer', 'cottage cheese'],
    ['auto', 'auto rickshaw'],
    ['rickshaw', 'auto rickshaw'],
    ['diwali', 'deepavali'],
    ['ganesh', 'ganesha'],
    // UK / Commonwealth / Everyday
    ['biscuit', 'cookie'],
    ['chips', 'french fries'],
    ['lift', 'elevator'],
    ['lorry', 'truck'],
    ['flat', 'apartment'],
    ['petrol', 'gasoline'],
    ['torch', 'flashlight'],
    ['rubber', 'eraser'],
    ['dustbin', 'trash can'],
    ['chemist', 'pharmacy'],
    ['loo', 'toilet'],
    ['pram', 'stroller'],
    ['jumper', 'sweater'],
    ['trainers', 'sneakers'],
    ['holiday', 'vacation'],
    ['courgette', 'zucchini'],
    ['prawns', 'shrimp'],
    ['footballer', 'soccer player'],
    // Pop-culture / Tech / Jobs / Sports
    ['ro technician', 'water purifier technician'],
    ['water purifier mechanic', 'ro technician'],
    ['ro mechanic', 'ro technician'],
    ['hvac technician', 'ac guy'],
    ['ac mechanic', 'hvac technician'],
    ['ac technician', 'hvac technician'],
    ['electrician', 'wireman'],
    ['carpenter', 'woodworker'],
    ['landscaper', 'gardener'],
    ['gta', 'grand theft auto'],
    ['cod', 'call of duty'],
    ['bgmi', 'battlegrounds mobile india'],
    ['pubg', 'playerunknowns battlegrounds'],
    ['mcu', 'marvel cinematic universe'],
    ['ipl', 'indian premier league'],
    ['csk', 'chennai super kings'],
    ['rcb', 'royal challengers bangalore'],
    ['mi', 'mumbai indians'],
    ['kkr', 'kolkata knight riders'],
    ['f1', 'formula one'],
    ['wwe', 'world wrestling entertainment'],
    ['ufc', 'ultimate fighting championship'],
    ['sw', 'star wars'],
    ['atla', 'avatar the last airbender'],
    ['dbz', 'dragon ball z'],
    ['aot', 'attack on titan'],
    ['jjk', 'jujutsu kaisen'],
    ['frieren', 'sousou no frieren'],
    ['kfc', 'kentucky fried chicken'],
    ['mcd', 'mcdonalds'],
    ['maccas', 'mcdonalds'],
    ['bk', 'burger king'],
    ['dominoes', 'dominos']
  ];

  // Build bidirectional canonical synonym map (longest phrase first).
  // Applied only as an extra indexed/lookup variant; never alters norm() output.
  var SLANG_SYNONYMS = (function buildSlangMap() {
    var parent = Object.create(null);
    function find(x) {
      if (!(x in parent)) parent[x] = x;
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    }
    function union(a, b) {
      var ra = find(a);
      var rb = find(b);
      if (ra === rb) return;
      // Prefer longer canonical phrase (then lexicographical) for stability
      if (rb.length > ra.length || (rb.length === ra.length && rb < ra)) {
        parent[ra] = rb;
      } else {
        parent[rb] = ra;
      }
    }

    for (var i = 0; i < SLANG_PAIRS.length; i++) {
      var p = SLANG_PAIRS[i];
      union(p[0], p[1]);
    }

    var map = Object.create(null);
    var keys = Object.keys(parent);
    var maxLen = 1;
    for (var j = 0; j < keys.length; j++) {
      var k = keys[j];
      var rootKey = find(k);
      map[k] = rootKey;
      var wc = k.split(' ').length;
      if (wc > maxLen) maxLen = wc;
    }

    return { map: map, maxPhraseLen: maxLen };
  })();

  function contentTokens(normStr) {
    if (!normStr) return [];
    var parts = normStr.split(' ');
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var tok = parts[i];
      if (tok && !STOPWORDS.has(tok)) {
        out.push(tok);
      }
    }
    return out;
  }

  function sortedTokenKey(normStr) {
    var toks = contentTokens(normStr);
    if (toks.length === 0) return '';
    return toks.slice().sort().join(' ');
  }

  /**
   * Expand known slang/abbreviations using longest-phrase-first left-to-right scan.
   * Does not modify norm(); returns canonicalized synonym form.
   */
  function synonymExpand(normStr) {
    if (!normStr) return '';
    var map = SLANG_SYNONYMS.map;
    if (map[normStr]) return map[normStr];

    var tokens = normStr.split(' ');
    var n = tokens.length;
    var maxLen = SLANG_SYNONYMS.maxPhraseLen;
    var out = [];
    var changed = false;

    for (var i = 0; i < n; ) {
      var matched = false;
      var limit = Math.min(maxLen, n - i);
      for (var l = limit; l >= 1; l--) {
        var phrase = l === 1 ? tokens[i] : tokens.slice(i, i + l).join(' ');
        var mapped = map[phrase];
        if (mapped) {
          var mParts = mapped.split(' ');
          for (var m = 0; m < mParts.length; m++) {
            out.push(mParts[m]);
          }
          if (mapped !== phrase) changed = true;
          i += l;
          matched = true;
          break;
        }
      }
      if (!matched) {
        out.push(tokens[i]);
        i++;
      }
    }

    return changed ? out.join(' ') : normStr;
  }

  function extractVariantForms(origText, isAlias) {
    var list = [{ text: origText, isAlias: isAlias }];
    // Parenthetical-stripped variant: e.g. "Spider-Man (2002)" -> "Spider-Man"
    var noParen = origText.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
    if (noParen && noParen !== origText) {
      list.push({ text: noParen, isAlias: true });
    }
    // Colon-subtitle-stripped variant: e.g. "Avengers: Endgame" -> "Endgame" (>= 5 chars)
    var colonIdx = origText.indexOf(':');
    if (colonIdx !== -1) {
      var afterColon = origText.slice(colonIdx + 1).replace(/\([^)]*\)/g, ' ').trim();
      var afterNorm = norm(afterColon);
      if (afterNorm && afterNorm.length >= 5) {
        list.push({ text: afterColon, isAlias: true });
      }
    }
    return list;
  }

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
   * Index a single entry (canonical + optional tier + aliases) into an existing index object.
   * Shared by buildIndex() and runtime addToIndex().
   */
  function indexEntry(idx, canonical, rawTier, aliases) {
    if (!idx || !canonical) return idx;
    canonical = String(canonical);

    var tInfo = resolveTier(rawTier);
    var canonicalKey = norm(canonical);
    if (!canonicalKey) return idx;

    var canonicalMeta = {
      canonical: canonical,
      canonicalKey: canonicalKey,
      tier: tInfo.tier,
      tierRank: tInfo.rank,
      pts: tInfo.pts,
      origForm: canonical,
      isAlias: false
    };

    if (!idx.byCanonical.has(canonicalKey) || isPreferred(canonicalMeta, idx.byCanonical.get(canonicalKey))) {
      idx.byCanonical.set(canonicalKey, canonicalMeta);
    }

    var seedForms = [{ text: canonical, isAlias: false }];
    if (Array.isArray(aliases)) {
      for (var a = 0; a < aliases.length; a++) {
        if (aliases[a]) seedForms.push({ text: String(aliases[a]), isAlias: true });
      }
    } else if (typeof aliases === 'string' && aliases) {
      seedForms.push({ text: aliases, isAlias: true });
    }

    var allForms = [];
    for (var sf = 0; sf < seedForms.length; sf++) {
      var expanded = extractVariantForms(seedForms[sf].text, seedForms[sf].isAlias);
      for (var ef = 0; ef < expanded.length; ef++) {
        allForms.push(expanded[ef]);
      }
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

      setPreferred(idx.exactMap, nf, rec);
      setPreferred(idx.joinedMap, nj, rec);
      setPreferred(idx.stemMap, ns, rec);
      setPreferred(idx.stemMap, nsj, rec);

      var rawWords = nf.split(' ');
      var cToks = contentTokens(nf);

      // Auto-initialism indexing for forms with >= 3 words
      if (rawWords.length >= 3) {
        var fullInit = '';
        for (var rw = 0; rw < rawWords.length; rw++) {
          if (rawWords[rw]) fullInit += rawWords[rw][0];
        }
        if (fullInit.length >= 3 && fullInit.length <= 6) {
          setPreferred(idx.acronymMap, fullInit, rec);
        }
        if (cToks.length >= 3) {
          var contentInit = '';
          for (var cw = 0; cw < cToks.length; cw++) {
            if (cToks[cw]) contentInit += cToks[cw][0];
          }
          if (contentInit.length >= 3 && contentInit.length <= 6 && contentInit !== fullInit) {
            setPreferred(idx.acronymMap, contentInit, rec);
          }
        }
      }

      // Order-independent exact matching key (sorted non-stopword tokens)
      if (cToks.length >= 2) {
        var sKey = cToks.slice().sort().join(' ');
        setPreferred(idx.sortedTokenMap, sKey, rec);

        // Inverted index for safe multi-word token overlap + multiWordForms for Step 5b
        var tokDedup = sKey + '\0' + canonicalKey;
        if (!idx.seenTokenSets.has(tokDedup)) {
          idx.seenTokenSets.add(tokDedup);
          var uniqueToks = new Set(cToks);
          var uniqueTokArr = Array.from(uniqueToks);
          var tokEntry = {
            tokens: uniqueToks,
            tokenArr: uniqueTokArr,
            size: uniqueToks.size,
            canonical: canonical,
            canonicalKey: canonicalKey,
            tier: tInfo.tier,
            tierRank: tInfo.rank,
            pts: tInfo.pts,
            origForm: origForm,
            isAlias: isAlias
          };
          idx.multiWordForms.push(tokEntry);
          uniqueToks.forEach(function (tok) {
            if (tok.length < 3) return;
            var tBucket = idx.tokenInv.get(tok);
            if (!tBucket) {
              tBucket = [];
              idx.tokenInv.set(tok, tBucket);
            }
            tBucket.push(tokEntry);
          });
        }
      }

      // Synonym-expanded forms (kept in separate maps so matchedVia='synonym')
      var synForm = synonymExpand(nf);
      if (synForm) {
        setPreferred(idx.synonymMap, synForm, rec);
        var synSorted = sortedTokenKey(synForm);
        if (synSorted && contentTokens(synForm).length >= 2) {
          setPreferred(idx.synonymSortedMap, synSorted, rec);
        }
      }
      var synStem = synonymExpand(ns);
      if (synStem && synStem !== synForm) {
        setPreferred(idx.synonymMap, synStem, rec);
      }

      var formDedupKey = nf + '\0' + canonicalKey;
      if (!idx.seenForms.has(formDedupKey)) {
        idx.seenForms.add(formDedupKey);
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
        idx.forms.push(formObj);
        if (pk) {
          var bucket = idx.phoneticMap.get(pk);
          if (!bucket) {
            bucket = [];
            idx.phoneticMap.set(pk, bucket);
          }
          bucket.push(formObj);
        }
      }
    }

    return idx;
  }

  /**
   * Runtime learning API: add a canonical entry (with optional tier and aliases)
   * directly into an existing built index in O(forms).
   */
  function addToIndex(idx, canonical, rawTier, aliases) {
    if (!idx || !canonical) return idx;
    if (!idx.acronymMap) idx.acronymMap = new Map();
    if (!idx.multiWordForms) idx.multiWordForms = [];
    if (!idx.seenForms) idx.seenForms = new Set();
    if (!idx.seenTokenSets) idx.seenTokenSets = new Set();
    return indexEntry(idx, canonical, rawTier, aliases);
  }

  /**
   * Build search index for a prompt object.
   * Supports entries as [canonical, tier, aliases?] tuples
   * or { word, n, canonical, name, tier, aliases } objects.
   */
  function buildIndex(promptObj) {
    var idx = {
      exactMap: new Map(),
      joinedMap: new Map(),
      stemMap: new Map(),
      sortedTokenMap: new Map(),
      synonymMap: new Map(),
      synonymSortedMap: new Map(),
      acronymMap: new Map(),
      tokenInv: new Map(),
      multiWordForms: [],
      phoneticMap: new Map(),
      forms: [],
      byCanonical: new Map(),
      seenForms: new Set(),
      seenTokenSets: new Set()
    };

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
      indexEntry(idx, canonical, rawTier, aliases);
    }

    return idx;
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
    var isCorrected = false;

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

    // Step 3: order-independent sorted-token exact match
    var qToks = contentTokens(c);
    if (!hit && qToks.length >= 2) {
      var qSorted = qToks.slice().sort().join(' ');
      if (idx.sortedTokenMap.has(qSorted)) {
        hit = idx.sortedTokenMap.get(qSorted);
        matchedVia = 'token-order';
        isCorrected = true;
      }
    }

    // Step 4: synonym-expanded lookup (slang / abbreviations)
    if (!hit) {
      var cSyn = synonymExpand(c);
      var csSyn = synonymExpand(cs);
      if (cSyn && idx.synonymMap.has(cSyn)) {
        hit = idx.synonymMap.get(cSyn);
        matchedVia = 'synonym';
        isCorrected = true;
      } else if (csSyn && idx.synonymMap.has(csSyn)) {
        hit = idx.synonymMap.get(csSyn);
        matchedVia = 'synonym';
        isCorrected = true;
      } else if (cSyn && contentTokens(cSyn).length >= 2) {
        var cSynSorted = sortedTokenKey(cSyn);
        if (cSynSorted && idx.synonymSortedMap.has(cSynSorted)) {
          hit = idx.synonymSortedMap.get(cSynSorted);
          matchedVia = 'synonym';
          isCorrected = true;
        }
      }
    }

    // Step 4b: auto-initialism / acronym lookup (3..6 chars)
    if (!hit && idx.acronymMap && cj.length >= 3 && cj.length <= 6 && idx.acronymMap.has(cj)) {
      hit = idx.acronymMap.get(cj);
      matchedVia = 'acronym';
      isCorrected = true;
    }

    // Step 5: safe multi-word token overlap (>=2 shared, >=66% of BOTH query & candidate)
    if (!hit && qToks.length >= 2) {
      var qSet = new Set(qToks);
      var qSize = qSet.size;
      if (qSize >= 2) {
        var counts = new Map();
        qSet.forEach(function (tok) {
          if (tok.length < 3) return;
          var tBucket = idx.tokenInv.get(tok);
          if (!tBucket) return;
          for (var b = 0; b < tBucket.length; b++) {
            var te = tBucket[b];
            counts.set(te, (counts.get(te) || 0) + 1);
          }
        });

        var bestOverlap = null;
        var bestCovScore = -1;
        var bestShared = 0;
        counts.forEach(function (shared, te) {
          if (shared < 2) return;
          var qCov = shared / qSize;
          var cCov = shared / te.size;
          if (qCov < 0.66 || cCov < 0.66) return;
          var avgCov = (qCov + cCov) / 2;
          if (
            avgCov > bestCovScore + 1e-9 ||
            (Math.abs(avgCov - bestCovScore) <= 1e-9 && shared > bestShared) ||
            (Math.abs(avgCov - bestCovScore) <= 1e-9 && shared === bestShared && bestOverlap && isPreferred(te, bestOverlap))
          ) {
            bestCovScore = avgCov;
            bestShared = shared;
            bestOverlap = te;
          }
        });

        if (bestOverlap) {
          hit = bestOverlap;
          matchedVia = 'token-overlap';
          isCorrected = true;
        }
      }
    }

    // Step 5b: typo-tolerant multi-word token fuzzy matching
    if (!hit && qToks.length >= 2 && idx.multiWordForms && idx.multiWordForms.length > 0) {
      var qUniqueToks = Array.from(new Set(qToks));
      var qCount = qUniqueToks.length;
      if (qCount >= 2) {
        var bestMulti = null;
        var bestMultiDist = Infinity;
        var bestMultiDelta = Infinity;
        var mwForms = idx.multiWordForms;

        for (var mi = 0; mi < mwForms.length; mi++) {
          var mf = mwForms[mi];
          var cCount = mf.size;
          if (cCount < 2 || cCount < qCount || cCount - qCount > 1) continue;

          var cArr = mf.tokenArr;
          var usedCand = new Array(cCount);
          var totalDist = 0;
          var allMatched = true;

          for (var qi = 0; qi < qCount; qi++) {
            var qt = qUniqueToks[qi];
            var qMaxD = qt.length <= 5 ? 1.1 : Math.min(2.1, qt.length * 0.28);
            var bestTokIdx = -1;
            var bestTokDist = Infinity;

            for (var ci = 0; ci < cCount; ci++) {
              if (usedCand[ci]) continue;
              var ct = cArr[ci];
              if (Math.abs(qt.length - ct.length) > Math.ceil(qMaxD) + 1) continue;
              if (qt.length <= 5 && !firstCharCompatible(qt, ct)) continue;
              var td = weightedEditDist(qt, ct);
              if (td <= qMaxD && td < bestTokDist) {
                bestTokDist = td;
                bestTokIdx = ci;
              }
            }

            if (bestTokIdx === -1) {
              allMatched = false;
              break;
            }
            usedCand[bestTokIdx] = true;
            totalDist += bestTokDist;
          }

          if (!allMatched) continue;
          var sizeDelta = cCount - qCount;
          if (
            totalDist < bestMultiDist - 1e-9 ||
            (Math.abs(totalDist - bestMultiDist) <= 1e-9 && sizeDelta < bestMultiDelta) ||
            (Math.abs(totalDist - bestMultiDist) <= 1e-9 && sizeDelta === bestMultiDelta && bestMulti && isPreferred(mf, bestMulti))
          ) {
            bestMultiDist = totalDist;
            bestMultiDelta = sizeDelta;
            bestMulti = mf;
          }
        }

        if (bestMulti) {
          hit = bestMulti;
          matchedVia = 'multi-fuzzy';
          isCorrected = true;
        }
      }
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
        corrected: isCorrected,
        typed: rawInput,
        matchedVia: matchedVia
      };
    }

    // Step 6: Fuzzy autocorrect pass ONLY for length >= 4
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
    addToIndex: addToIndex,
    checkAnswer: checkAnswer
  };

  if (root) {
    root.PP_MATCHER = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
