/**
 * PartyPop / Krillion-style Question Bank Compiler
 *
 * Compiles 1,000+ unique verified prompts from window.PP_CURATED and window.PP_KB
 * (geo, brands, nature/science, food, pop culture, everyday) using window.PP_MATCHER.
 *
 * Exports:
 *   window.PP_BANK = { prompts, byId, packs, pickNext, check };
 *   (and CommonJS module.exports when running in Node)
 */
(function (root) {
  'use strict';

  var M = root.PP_MATCHER;
  var KB = root.PP_KB || {};
  var CURATED = Array.isArray(root.PP_CURATED) ? root.PP_CURATED : [];

  if (!M && typeof require === 'function') {
    M = require('./matcher.js');
  }

  var TIER_NAMES = ['common', 'uncommon', 'rare', 'deep', 'mythic'];
  var TIER_TO_NUM = {
    1: 1, 2: 2, 3: 3, 4: 4, 5: 5,
    common: 1, uncommon: 2, rare: 3, deep: 4, mythic: 5
  };

  var MIN_ENTRIES = 10;
  var PACK_KEYS = ['all', 'world', 'brands', 'food', 'nature', 'pop', 'everyday'];
  var VALID_PACKS = { world: true, brands: true, food: true, nature: true, pop: true, everyday: true };
  var LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

  function toTierNum(t) {
    if (typeof t === 'number' && TIER_TO_NUM[t]) return TIER_TO_NUM[t];
    if (typeof t === 'string') {
      var k = t.trim().toLowerCase();
      if (TIER_TO_NUM[k]) return TIER_TO_NUM[k];
      var n = parseInt(k, 10);
      if (TIER_TO_NUM[n]) return TIER_TO_NUM[n];
    }
    return 1;
  }

  function toTierStr(num) {
    var idx = Math.max(1, Math.min(5, Math.round(num))) - 1;
    return TIER_NAMES[idx];
  }

  function normStr(s) {
    return M.norm(s);
  }

  function cleanAliases(rawAliases, canonicalKey) {
    if (!Array.isArray(rawAliases) || !rawAliases.length) return [];
    var out = [];
    var seen = new Set();
    seen.add(canonicalKey);
    for (var i = 0; i < rawAliases.length; i++) {
      var a = rawAliases[i];
      if (!a) continue;
      var s = String(a).trim();
      if (!s) continue;
      var ak = normStr(s);
      if (!ak || seen.has(ak)) continue;
      seen.add(ak);
      out.push(s);
    }
    return out;
  }

  /**
   * Dedupe entries by PP_MATCHER.norm(canonical) and normalize as
   * [canonical, tierStr, aliasesArray] with local 5-tier rebalancing.
   */
  function normalizeAndRebalance(rawEntries) {
    var map = new Map();
    var order = 0;

    for (var i = 0; i < rawEntries.length; i++) {
      var raw = rawEntries[i];
      var canonical, tierNum, aliases;

      if (Array.isArray(raw)) {
        canonical = raw[0];
        tierNum = toTierNum(raw[1]);
        // KB tuples are [canonical, tier, tags, aliases]; curated are [canonical, tier, aliases?]
        if (raw.length >= 4 && Array.isArray(raw[2]) && Array.isArray(raw[3])) {
          aliases = raw[3];
        } else {
          aliases = Array.isArray(raw[2]) ? raw[2] : [];
        }
      } else if (raw && typeof raw === 'object') {
        canonical = raw.canonical || raw.word || raw.n || raw.name || '';
        tierNum = toTierNum(raw.tier);
        aliases = Array.isArray(raw.aliases) ? raw.aliases : [];
      } else {
        continue;
      }

      if (!canonical) continue;
      canonical = String(canonical).trim();
      if (!canonical) continue;
      var key = normStr(canonical);
      if (!key) continue;

      var cleanedAliases = cleanAliases(aliases, key);
      if (!map.has(key)) {
        map.set(key, {
          canonical: canonical,
          tierNum: tierNum,
          aliases: cleanedAliases,
          aliasSet: new Set(cleanedAliases.map(normStr)),
          order: order++
        });
      } else {
        var existing = map.get(key);
        if (tierNum < existing.tierNum) {
          existing.tierNum = tierNum;
        }
        for (var a = 0; a < cleanedAliases.length; a++) {
          var ak = normStr(cleanedAliases[a]);
          if (ak && ak !== key && !existing.aliasSet.has(ak)) {
            existing.aliasSet.add(ak);
            existing.aliases.push(cleanedAliases[a]);
          }
        }
      }
    }

    var items = Array.from(map.values());
    if (items.length < MIN_ENTRIES) return null;

    items.sort(function (a, b) {
      if (a.tierNum !== b.tierNum) return a.tierNum - b.tierNum;
      return a.order - b.order;
    });

    // Check tier distribution; if narrow/missing upper or lower tiers, smoothly quantile-spread
    var counts = [0, 0, 0, 0, 0];
    for (var j = 0; j < items.length; j++) {
      counts[items[j].tierNum - 1]++;
    }
    var distinctTiers = 0;
    for (var c = 0; c < 5; c++) {
      if (counts[c] > 0) distinctTiers++;
    }

    var n = items.length;
    var balanced = new Array(n);
    var keepOriginal =
      distinctTiers >= 4 &&
      counts[0] >= 2 &&
      (counts[4] >= 1 || counts[3] >= 2) &&
      counts[1] >= 1 &&
      counts[2] >= 1;

    for (var k = 0; k < n; k++) {
      var item = items[k];
      var finalTierNum = item.tierNum;
      if (!keepOriginal) {
        var q = k / n;
        if (q < 0.25) finalTierNum = 1;
        else if (q < 0.50) finalTierNum = 2;
        else if (q < 0.72) finalTierNum = 3;
        else if (q < 0.88) finalTierNum = 4;
        else finalTierNum = 5;
      } else if (counts[4] === 0 && k === n - 1) {
        finalTierNum = 5;
      }
      balanced[k] = [item.canonical, toTierStr(finalTierNum), item.aliases];
    }

    return balanced;
  }

  function article(phrase) {
    var s = String(phrase).trim();
    if (!s) return 'a';
    var first = s.toLowerCase();
    if (
      first.indexOf('eu') === 0 ||
      first.indexOf('u.s.') === 0 ||
      first.indexOf('us ') === 0 ||
      first.indexOf('uk ') === 0 ||
      first.indexOf('uni') === 0 ||
      first.indexOf('one-') === 0
    ) {
      if (first.indexOf('uk ') === 0 || first.indexOf('u.s.') === 0 || first.indexOf('us ') === 0) {
        return 'a';
      }
      return 'a';
    }
    if (
      first.indexOf('ipl') === 0 ||
      first.indexOf('f1') === 0 ||
      first.indexOf('nba') === 0 ||
      first.indexOf('unesco') === 0 ||
      first.indexOf('os ') === 0 ||
      first.indexOf('x-') === 0
    ) {
      if (first.indexOf('unesco') === 0) return 'a';
      return 'an';
    }
    return /^[aeiou]/.test(first) ? 'an' : 'a';
  }

  function withArt(phrase) {
    return article(phrase) + ' ' + phrase;
  }

  function titleCase(s) {
    return String(s).replace(/\b[a-z]/g, function (ch) { return ch.toUpperCase(); });
  }

  function toNameFromPrompt(promptText) {
    var s = String(promptText || '')
      .replace(/^name\s+(a|an|any|one|the)\s+/i, '')
      .replace(/[!?]+$/, '')
      .trim();
    if (!s) return 'Prompt';
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function inferDiff(count, kind) {
    if (kind === 'curated') return 'medium';
    if (count >= 45) return 'easy';
    if (count >= 25) return 'medium';
    if (count >= 16) return 'spicy';
    return 'hard';
  }

  function alphaOnly(s) {
    return String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z]/g, '');
  }

  function isSingleWord(s) {
    return normStr(s).indexOf(' ') === -1;
  }

  function hasTag(row, tag) {
    var tags = row && row[2];
    if (!Array.isArray(tags)) return false;
    return tags.indexOf(tag) !== -1;
  }

  function hasAnyTag(row, tagList) {
    var tags = row && row[2];
    if (!Array.isArray(tags)) return false;
    for (var i = 0; i < tagList.length; i++) {
      if (tags.indexOf(tagList[i]) !== -1) return true;
    }
    return false;
  }

  function hasAllTags(row, tagList) {
    var tags = row && row[2];
    if (!Array.isArray(tags)) return false;
    for (var i = 0; i < tagList.length; i++) {
      if (tags.indexOf(tagList[i]) === -1) return false;
    }
    return true;
  }

  // Registry with strict dedup
  var prompts = [];
  var byId = new Map();
  var seenPromptNorms = new Set();

  function addPrompt(id, promptText, pack, diff, rawEntries, nameOverride) {
    var cleanId = String(id || '').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
    if (!cleanId || byId.has(cleanId)) return false;

    var pText = String(promptText || '').trim();
    if (!pText) return false;
    var pNorm = normStr(pText);
    if (!pNorm || seenPromptNorms.has(pNorm)) return false;

    var entries = normalizeAndRebalance(rawEntries);
    if (!entries || entries.length < MIN_ENTRIES) return false;

    var cleanPack = VALID_PACKS[pack] ? pack : 'everyday';
    var cleanDiff = (diff === 'easy' || diff === 'medium' || diff === 'spicy' || diff === 'hard')
      ? diff
      : inferDiff(entries.length);

    var obj = {
      id: cleanId,
      name: nameOverride || toNameFromPrompt(pText),
      prompt: pText,
      pack: cleanPack,
      diff: cleanDiff,
      entries: entries
    };

    prompts.push(obj);
    byId.set(cleanId, obj);
    seenPromptNorms.add(pNorm);
    return true;
  }

  // =========================================================================
  // 1. Ingest all curated prompts
  // =========================================================================
  for (var ci = 0; ci < CURATED.length; ci++) {
    var cp = CURATED[ci];
    if (!cp || !cp.id || !cp.prompt || !Array.isArray(cp.entries)) continue;
    addPrompt(cp.id, cp.prompt, cp.pack || 'everyday', cp.diff || 'easy', cp.entries, cp.name);
  }

  // Helpers for KB tables
  var countries = Array.isArray(KB.countries) ? KB.countries : [];
  var cities = Array.isArray(KB.cities) ? KB.cities : [];
  var geoFeatures = Array.isArray(KB.geo_features) ? KB.geo_features : [];
  var brands = Array.isArray(KB.brands) ? KB.brands : [];
  var animals = Array.isArray(KB.animals) ? KB.animals : [];
  var elements = Array.isArray(KB.elements) ? KB.elements : [];
  var science = Array.isArray(KB.science) ? KB.science : [];
  var food = Array.isArray(KB.food) ? KB.food : [];
  var pop = Array.isArray(KB.pop) ? KB.pop : [];

  function filterByTag(arr, tag) {
    return arr.filter(function (r) { return hasTag(r, tag); });
  }

  function filterByTags(arr, tags) {
    return arr.filter(function (r) { return hasAllTags(r, tags); });
  }

  function addSingleTagPrompts(prefix, arr, pack, defs) {
    for (var i = 0; i < defs.length; i++) {
      var d = defs[i];
      var rows = filterByTag(arr, d[0]);
      if (rows.length >= MIN_ENTRIES) {
        addPrompt(prefix + '_' + d[0], d[1], pack, inferDiff(rows.length), rows);
      }
    }
  }

  function addDualTagPrompts(prefix, arr, pack, tagsA, tagsB, makePrompt, makeDiff) {
    for (var i = 0; i < tagsA.length; i++) {
      var a = tagsA[i];
      for (var j = 0; j < tagsB.length; j++) {
        var b = tagsB[j];
        if (a[0] === b[0]) continue;
        var rows = filterByTags(arr, [a[0], b[0]]);
        if (rows.length >= MIN_ENTRIES) {
          var pText = makePrompt(a, b);
          var diff = makeDiff ? makeDiff(rows.length, a, b) : inferDiff(rows.length);
          addPrompt(prefix + '_' + a[0] + '_' + b[0], pText, pack, diff, rows);
        }
      }
    }
  }

  // =========================================================================
  // 2. Single-tag prompts across all 9 KB tables
  // =========================================================================

  // Umbrella whole-table prompts
  addPrompt('kb_any_country', 'Name any country in the world!', 'world', 'easy', countries);
  addPrompt('kb_any_city', 'Name a world city!', 'world', 'easy', cities);
  addPrompt('kb_any_geo', 'Name a famous landmark or geographical feature!', 'world', 'easy', geoFeatures);
  addPrompt('kb_any_brand', 'Name a famous brand!', 'brands', 'easy', brands);
  addPrompt('kb_any_animal', 'Name any animal!', 'nature', 'easy', animals);
  addPrompt('kb_any_element', 'Name a chemical element!', 'nature', 'easy', elements);
  addPrompt('kb_any_food', 'Name a food, ingredient, or dish!', 'food', 'easy', food);
  addPrompt('kb_any_pop', 'Name a movie, show, game, or pop culture icon!', 'pop', 'easy', pop);

  // Countries
  addSingleTagPrompts('cnt', countries, 'world', [
    ['africa', 'Name an African country!'],
    ['asia', 'Name an Asian country!'],
    ['europe', 'Name a European country!'],
    ['north_america', 'Name a North American country!'],
    ['south_america', 'Name a South American country!'],
    ['oceania', 'Name a country in Oceania!'],
    ['middle_east', 'Name a Middle Eastern country!'],
    ['caribbean', 'Name a Caribbean country!'],
    ['southeast_asia', 'Name a Southeast Asian country!'],
    ['balkans', 'Name a Balkan country!'],
    ['coastal', 'Name a coastal country!'],
    ['island', 'Name an island country!'],
    ['landlocked', 'Name a landlocked country!'],
    ['commonwealth', 'Name a Commonwealth country!'],
    ['eu', 'Name a European Union country!'],
    ['nato', 'Name a NATO member country!'],
    ['g20', 'Name a G20 country!'],
    ['opec', 'Name an OPEC member country!'],
    ['microstate', 'Name a microstate or tiny country!'],
    ['southern_hemisphere', 'Name a country in the Southern Hemisphere!'],
    ['equator', 'Name a country near or on the equator!'],
    ['english_speaking', 'Name an English-speaking country!'],
    ['french_speaking', 'Name a French-speaking country!'],
    ['spanish_speaking', 'Name a Spanish-speaking country!'],
    ['arabic_speaking', 'Name an Arabic-speaking country!'],
    ['dollar', 'Name a country whose currency is a dollar!'],
    ['euro', 'Name a country that uses the Euro!'],
    ['franc', 'Name a country that uses a franc!'],
    ['flag_red', 'Name a country with red on its flag!'],
    ['flag_white', 'Name a country with white on its flag!'],
    ['flag_blue', 'Name a country with blue on its flag!'],
    ['flag_yellow', 'Name a country with yellow on its flag!'],
    ['flag_green', 'Name a country with green on its flag!'],
    ['flag_black', 'Name a country with black on its flag!'],
    ['flag_orange', 'Name a country with orange on its flag!']
  ]);

  // Cities
  addSingleTagPrompts('city', cities, 'world', [
    ['capital', 'Name a capital city!'],
    ['asia', 'Name a city in Asia!'],
    ['europe', 'Name a city in Europe!'],
    ['north_america', 'Name a city in North America!'],
    ['south_america', 'Name a city in South America!'],
    ['africa', 'Name a city in Africa!'],
    ['middle_east', 'Name a city in the Middle East!'],
    ['oceania', 'Name a city in Oceania!'],
    ['india', 'Name an Indian city!'],
    ['usa', 'Name an American city!'],
    ['coastal', 'Name a coastal city!'],
    ['port', 'Name a major port city!'],
    ['historic', 'Name a historic city!'],
    ['mega_city', 'Name a megacity!'],
    ['island_city', 'Name an island city!'],
    ['financial_hub', 'Name a global financial hub city!'],
    ['olympic_host', 'Name a city that hosted the Olympics!']
  ]);

  // Geo features
  addSingleTagPrompts('geo', geoFeatures, 'world', [
    ['landmark', 'Name a famous world landmark!'],
    ['unesco', 'Name a UNESCO World Heritage site!'],
    ['river', 'Name a famous river!'],
    ['mountain_range', 'Name a mountain range!'],
    ['mountain', 'Name a famous mountain peak!'],
    ['desert', 'Name a desert!'],
    ['sea', 'Name a sea!'],
    ['lake', 'Name a famous lake!'],
    ['empire', 'Name a historic empire!'],
    ['currency', 'Name a world currency!'],
    ['language', 'Name a world language!'],
    ['asia', 'Name a landmark or feature in Asia!'],
    ['europe', 'Name a landmark or feature in Europe!'],
    ['americas', 'Name a landmark or feature in the Americas!'],
    ['africa', 'Name a landmark or feature in Africa!'],
    ['india', 'Name a famous Indian landmark or river!'],
    ['usa', 'Name a landmark or feature in the USA!'],
    ['china', 'Name a landmark or feature in China!'],
    ['middle_east', 'Name a landmark or feature in the Middle East!']
  ]);

  // Brands
  addSingleTagPrompts('brd', brands, 'brands', [
    ['india', 'Name an Indian brand!'],
    ['usa', 'Name an American brand!'],
    ['europe', 'Name a European brand!'],
    ['asia', 'Name an Asian brand!'],
    ['americas', 'Name a brand from the Americas!'],
    ['japan', 'Name a Japanese brand!'],
    ['uk', 'Name a British brand!'],
    ['germany', 'Name a German brand!'],
    ['france', 'Name a French brand!'],
    ['italy', 'Name an Italian brand!'],
    ['switzerland', 'Name a Swiss brand!'],
    ['china', 'Name a Chinese brand!'],
    ['korea', 'Name a South Korean brand!'],
    ['sweden', 'Name a Swedish brand!'],
    ['spain', 'Name a Spanish brand!'],
    ['middle_east', 'Name a Middle Eastern brand!'],
    ['australia', 'Name an Australian brand!'],
    ['oceania', 'Name a brand from Oceania!'],
    ['tech', 'Name a tech brand!'],
    ['food', 'Name a food brand!'],
    ['fashion', 'Name a fashion brand!'],
    ['luxury', 'Name a luxury brand!'],
    ['car', 'Name a car brand!'],
    ['drink', 'Name a beverage brand!'],
    ['beauty', 'Name a beauty or skincare brand!'],
    ['software', 'Name a software brand!'],
    ['ecommerce', 'Name an e-commerce or shopping brand!'],
    ['appliance', 'Name a home appliance brand!'],
    ['snack', 'Name a snack brand!'],
    ['watch', 'Name a watch brand!'],
    ['airline', 'Name an airline!'],
    ['shoe', 'Name a shoe or footwear brand!'],
    ['gaming', 'Name a gaming brand!'],
    ['fast_food', 'Name a fast-food chain!'],
    ['sportswear', 'Name a sportswear brand!'],
    ['bike', 'Name a motorcycle or bike brand!'],
    ['bank', 'Name a bank!'],
    ['ev', 'Name an electric vehicle brand!'],
    ['audio', 'Name an audio or headphone brand!'],
    ['fintech', 'Name a fintech or payment brand!'],
    ['delivery', 'Name a delivery app or courier brand!'],
    ['phone', 'Name a smartphone brand!'],
    ['coffee', 'Name a coffee brand or chain!'],
    ['soda', 'Name a soda or soft drink brand!'],
    ['dairy', 'Name a dairy brand!'],
    ['telecom', 'Name a telecom brand!'],
    ['toy', 'Name a toy brand!'],
    ['camera', 'Name a camera brand!']
  ]);

  // Animals
  addSingleTagPrompts('ani', animals, 'nature', [
    ['mammal', 'Name a mammal!'],
    ['bird', 'Name a bird!'],
    ['reptile', 'Name a reptile!'],
    ['fish', 'Name a fish!'],
    ['insect', 'Name an insect!'],
    ['amphibian', 'Name an amphibian!'],
    ['dinosaur', 'Name a dinosaur!'],
    ['dog_breed', 'Name a dog breed!'],
    ['cat_breed', 'Name a cat breed!'],
    ['carnivore', 'Name a carnivorous animal!'],
    ['herbivore', 'Name a herbivorous animal!'],
    ['nocturnal', 'Name a nocturnal animal!'],
    ['endangered', 'Name an endangered animal!'],
    ['venomous', 'Name a venomous animal!'],
    ['migratory', 'Name a migratory animal!'],
    ['fast', 'Name a fast animal!'],
    ['large', 'Name a large animal!'],
    ['tiny', 'Name a tiny animal!'],
    ['horned', 'Name a horned animal!'],
    ['striped', 'Name a striped animal!'],
    ['spotted', 'Name a spotted animal!'],
    ['shell', 'Name an animal with a shell!'],
    ['pouch', 'Name an animal with a pouch!'],
    ['flightless', 'Name a flightless bird or animal!'],
    ['jumping', 'Name an animal known for jumping!'],
    ['pet', 'Name a popular pet animal or breed!'],
    ['farm', 'Name a farm animal!'],
    ['savanna', 'Name a savanna animal!'],
    ['jungle', 'Name a jungle animal!'],
    ['forest', 'Name a forest animal!'],
    ['desert', 'Name a desert animal!'],
    ['mountain', 'Name a mountain animal!'],
    ['arctic', 'Name an Arctic animal!'],
    ['marine', 'Name a marine animal!'],
    ['ocean', 'Name an ocean animal!'],
    ['water', 'Name an aquatic animal!'],
    ['underground', 'Name a burrowing or underground animal!'],
    ['africa', 'Name an animal found in Africa!'],
    ['asia', 'Name an animal found in Asia!'],
    ['india', 'Name an animal found in India!'],
    ['north_america', 'Name an animal found in North America!'],
    ['south_america', 'Name an animal found in South America!'],
    ['europe', 'Name an animal found in Europe!'],
    ['australia', 'Name an Australian animal!']
  ]);

  // Elements
  addSingleTagPrompts('elm', elements, 'nature', [
    ['solid_room_temp', 'Name a chemical element that is solid at room temperature!'],
    ['gas_room_temp', 'Name a chemical element that is a gas at room temperature!'],
    ['one_letter_symbol', 'Name an element with a 1-letter symbol!'],
    ['two_letter_symbol', 'Name an element with a 2-letter symbol!'],
    ['transition_metal', 'Name a transition metal!'],
    ['radioactive', 'Name a radioactive element!'],
    ['named_after_place', 'Name an element named after a place!'],
    ['named_after_scientist', 'Name an element named after a scientist!'],
    ['lanthanide', 'Name a lanthanide element!'],
    ['actinide', 'Name an actinide element!'],
    ['post_transition', 'Name a post-transition metal!'],
    ['nonmetal', 'Name a nonmetal element!'],
    ['latin_symbol', 'Name an element whose symbol comes from Latin!']
  ]);

  // Science
  addSingleTagPrompts('sci', science, 'nature', [
    ['body_part', 'Name a human body part!'],
    ['bone', 'Name a bone in the human body!'],
    ['organ', 'Name a human organ!'],
    ['muscle', 'Name a human muscle!'],
    ['branch_of_science', 'Name a branch of science!'],
    ['weather', 'Name a weather phenomenon!'],
    ['cloud', 'Name a type of cloud!'],
    ['flower', 'Name a flower!'],
    ['tree', 'Name a tree!'],
    ['space_phenomenon', 'Name a space phenomenon!'],
    ['constellation', 'Name a constellation!'],
    ['planet', 'Name a planet or dwarf planet!'],
    ['moon', 'Name a natural moon in our solar system!'],
    ['star', 'Name a famous star!'],
    ['spacecraft', 'Name a famous spacecraft or mission!'],
    ['gemstone', 'Name a gemstone!'],
    ['rock', 'Name a type of rock or mineral!'],
    ['unit_of_measure', 'Name a scientific unit of measurement!'],
    ['math_term', 'Name a math term!'],
    ['programming_lang', 'Name a programming language!'],
    ['protocol', 'Name an internet or tech protocol!']
  ]);

  // Food
  addSingleTagPrompts('food', food, 'food', [
    ['vegetarian', 'Name a vegetarian food or dish!'],
    ['savory', 'Name a savory food or dish!'],
    ['sweet', 'Name a sweet food or treat!'],
    ['spicy', 'Name a spicy food or ingredient!'],
    ['dish', 'Name a famous dish!'],
    ['fruit', 'Name a fruit!'],
    ['vegetable', 'Name a vegetable!'],
    ['street_food', 'Name a street food!'],
    ['dessert', 'Name a dessert!'],
    ['dairy', 'Name a dairy food!'],
    ['bread', 'Name a type of bread!'],
    ['cheese', 'Name a type of cheese!'],
    ['spice', 'Name a spice!'],
    ['herb', 'Name a culinary herb!'],
    ['breakfast', 'Name a breakfast food!'],
    ['condiment', 'Name a condiment!'],
    ['sauce', 'Name a sauce!'],
    ['drink', 'Name a drink or beverage!'],
    ['ice_cream_flavor', 'Name an ice cream flavor!'],
    ['pizza_topping', 'Name a pizza topping!'],
    ['pasta', 'Name a type of pasta!'],
    ['noodle', 'Name a noodle dish or type!'],
    ['soup', 'Name a soup!'],
    ['nut', 'Name a nut or edible seed!'],
    ['grain', 'Name a grain or cereal!'],
    ['dumpling', 'Name a dumpling or stuffed food!'],
    ['india', 'Name an Indian food or dish!'],
    ['north_india', 'Name a North Indian dish!'],
    ['south_india', 'Name a South Indian dish!'],
    ['italy', 'Name an Italian food or dish!'],
    ['usa', 'Name an American food or dish!'],
    ['china', 'Name a Chinese food or dish!'],
    ['japan', 'Name a Japanese food or dish!'],
    ['mexico', 'Name a Mexican food or dish!'],
    ['france', 'Name a French food or dish!'],
    ['thailand', 'Name a Thai food or dish!'],
    ['korea', 'Name a Korean food or dish!'],
    ['uk', 'Name a British food or dish!'],
    ['middle_east', 'Name a Middle Eastern food or dish!'],
    ['europe', 'Name a European food or dish!'],
    ['asia', 'Name an Asian food or dish!'],
    ['americas', 'Name a food or dish from the Americas!'],
    ['africa', 'Name an African food or dish!'],
    ['greece', 'Name a Greek food or dish!'],
    ['spain', 'Name a Spanish food or dish!'],
    ['germany', 'Name a German food or dish!'],
    ['eastern_europe', 'Name an Eastern European food or dish!'],
    ['malaysia', 'Name a Malaysian food or dish!'],
    ['indonesia', 'Name an Indonesian food or dish!'],
    ['brazil', 'Name a Brazilian food or dish!']
  ]);

  // Pop Culture
  addSingleTagPrompts('pop', pop, 'pop', [
    ['movie', 'Name a famous movie!'],
    ['tv_show', 'Name a TV show!'],
    ['anime', 'Name an anime!'],
    ['cartoon', 'Name a cartoon or animated series!'],
    ['video_game', 'Name a video game!'],
    ['board_game', 'Name a board game!'],
    ['console', 'Name a gaming console!'],
    ['artist', 'Name a famous music artist!'],
    ['band', 'Name a music band!'],
    ['music_genre', 'Name a music genre!'],
    ['instrument', 'Name a musical instrument!'],
    ['string', 'Name a string instrument!'],
    ['sport', 'Name a sport!'],
    ['olympic', 'Name an Olympic sport or event!'],
    ['athlete', 'Name a famous athlete!'],
    ['team', 'Name a sports team!'],
    ['football_club', 'Name a football club!'],
    ['cricketer', 'Name a cricketer!'],
    ['footballer', 'Name a famous footballer!'],
    ['nba', 'Name an NBA team or star!'],
    ['ipl', 'Name an IPL team!'],
    ['f1', 'Name a Formula 1 team or driver!'],
    ['mythical', 'Name a mythical creature or figure!'],
    ['deity', 'Name a mythological deity!'],
    ['greek_myth', 'Name a figure from Greek mythology!'],
    ['hindu_myth', 'Name a figure from Hindu mythology!'],
    ['marvel', 'Name a Marvel character or movie!'],
    ['dc', 'Name a DC character or movie!'],
    ['disney', 'Name a Disney movie or character!'],
    ['pixar', 'Name a Pixar movie!'],
    ['superhero', 'Name a superhero!'],
    ['villain', 'Name a famous villain!'],
    ['pokemon', 'Name a Pokemon!'],
    ['netflix', 'Name a Netflix hit show or movie!'],
    ['sitcom', 'Name a sitcom!'],
    ['kpop', 'Name a K-pop group or artist!'],
    ['kdrama', 'Name a K-drama!'],
    ['bollywood', 'Name a Bollywood movie!'],
    ['indian_cinema', 'Name an Indian movie!'],
    ['indian_music', 'Name an Indian music artist or composer!'],
    ['south_indian', 'Name a South Indian movie!'],
    ['oscar_winner', 'Name an Oscar-winning movie!'],
    ['classic', 'Name a classic movie or show!'],
    ['action', 'Name an action movie, show, or game!'],
    ['comedy', 'Name a comedy movie or show!'],
    ['drama', 'Name a drama movie or show!'],
    ['fantasy', 'Name a fantasy movie, show, or game!'],
    ['sci_fi', 'Name a sci-fi movie, show, or game!'],
    ['crime', 'Name a crime movie or show!'],
    ['horror', 'Name a horror movie or show!'],
    ['thriller', 'Name a thriller movie or show!'],
    ['romance', 'Name a romance movie or show!'],
    ['animated', 'Name an animated movie or show!'],
    ['musical', 'Name a musical movie!'],
    ['decade_1990s', 'Name a 1990s pop culture hit!'],
    ['decade_2000s', 'Name a 2000s pop culture hit!'],
    ['decade_2010s', 'Name a 2010s pop culture hit!'],
    ['decade_2020s', 'Name a 2020s pop culture hit!']
  ]);

  // =========================================================================
  // 3. Dual-tag intersection prompts
  // =========================================================================

  // Countries: Continent × Trait
  addDualTagPrompts(
    'cnt_x',
    countries,
    'world',
    [
      ['africa', 'African'],
      ['asia', 'Asian'],
      ['europe', 'European'],
      ['north_america', 'North American'],
      ['south_america', 'South American'],
      ['oceania', 'Oceania'],
      ['middle_east', 'Middle Eastern'],
      ['caribbean', 'Caribbean']
    ],
    [
      ['coastal', 'coastal'],
      ['island', 'island'],
      ['landlocked', 'landlocked'],
      ['commonwealth', 'Commonwealth'],
      ['eu', 'EU'],
      ['nato', 'NATO'],
      ['g20', 'G20'],
      ['english_speaking', 'English-speaking'],
      ['french_speaking', 'French-speaking'],
      ['spanish_speaking', 'Spanish-speaking'],
      ['arabic_speaking', 'Arabic-speaking'],
      ['southern_hemisphere', 'Southern Hemisphere'],
      ['dollar', 'dollar-using'],
      ['euro', 'Euro-using'],
      ['franc', 'franc-using'],
      ['flag_red', 'flag with red'],
      ['flag_white', 'flag with white'],
      ['flag_blue', 'flag with blue'],
      ['flag_yellow', 'flag with yellow'],
      ['flag_green', 'flag with green'],
      ['flag_black', 'flag with black']
    ],
    function (a, b) {
      if (b[0].indexOf('flag_') === 0) {
        var color = b[0].slice(5);
        return 'Name ' + withArt(a[1]) + ' country with ' + color + ' on its flag!';
      }
      if (a[0] === 'oceania') {
        return 'Name ' + withArt(b[1]) + ' country in Oceania!';
      }
      return 'Name ' + withArt(a[1]) + ' ' + b[1] + ' country!';
    }
  );

  // Countries: Trait × Trait
  addDualTagPrompts(
    'cnt_t',
    countries,
    'world',
    [
      ['island', 'island'],
      ['landlocked', 'landlocked'],
      ['commonwealth', 'Commonwealth'],
      ['eu', 'EU'],
      ['nato', 'NATO'],
      ['southern_hemisphere', 'Southern Hemisphere']
    ],
    [
      ['english_speaking', 'English-speaking'],
      ['french_speaking', 'French-speaking'],
      ['flag_red', 'red-flag'],
      ['flag_blue', 'blue-flag'],
      ['flag_green', 'green-flag'],
      ['flag_yellow', 'yellow-flag'],
      ['flag_black', 'black-flag']
    ],
    function (a, b) {
      if (b[0].indexOf('flag_') === 0) {
        var col = b[0].slice(5);
        return 'Name ' + withArt(a[1]) + ' country with ' + col + ' on its flag!';
      }
      return 'Name ' + withArt(a[1]) + ' ' + b[1] + ' country!';
    }
  );

  // Cities: Region × Trait
  addDualTagPrompts(
    'city_x',
    cities,
    'world',
    [
      ['asia', 'Asian'],
      ['europe', 'European'],
      ['north_america', 'North American'],
      ['south_america', 'South American'],
      ['africa', 'African'],
      ['middle_east', 'Middle Eastern'],
      ['india', 'Indian'],
      ['usa', 'American']
    ],
    [
      ['capital', 'capital city'],
      ['coastal', 'coastal city'],
      ['port', 'port city'],
      ['historic', 'historic city'],
      ['mega_city', 'megacity'],
      ['island_city', 'island city'],
      ['financial_hub', 'financial hub city'],
      ['olympic_host', 'Olympic host city']
    ],
    function (a, b) {
      return 'Name ' + withArt(a[1]) + ' ' + b[1] + '!';
    }
  );

  // Geo features: Region × Feature type
  addDualTagPrompts(
    'geo_x',
    geoFeatures,
    'world',
    [
      ['asia', 'Asia'],
      ['europe', 'Europe'],
      ['americas', 'the Americas'],
      ['africa', 'Africa'],
      ['india', 'India'],
      ['usa', 'the USA']
    ],
    [
      ['landmark', 'landmark'],
      ['unesco', 'UNESCO World Heritage site'],
      ['river', 'river'],
      ['mountain_range', 'mountain range'],
      ['desert', 'desert'],
      ['sea', 'sea']
    ],
    function (a, b) {
      return 'Name ' + withArt(b[1]) + ' in ' + a[1] + '!';
    }
  );
  addDualTagPrompts(
    'geo_t',
    geoFeatures,
    'world',
    [['unesco', 'UNESCO']],
    [['landmark', 'landmark']],
    function () { return 'Name a UNESCO World Heritage landmark!'; }
  );

  // Brands: Region × Sector
  addDualTagPrompts(
    'brd_x',
    brands,
    'brands',
    [
      ['india', 'Indian'],
      ['usa', 'American'],
      ['europe', 'European'],
      ['asia', 'Asian'],
      ['americas', 'Americas'],
      ['japan', 'Japanese'],
      ['uk', 'British'],
      ['germany', 'German'],
      ['france', 'French'],
      ['italy', 'Italian'],
      ['switzerland', 'Swiss'],
      ['china', 'Chinese'],
      ['korea', 'Korean']
    ],
    [
      ['tech', 'tech brand'],
      ['food', 'food brand'],
      ['fashion', 'fashion brand'],
      ['luxury', 'luxury brand'],
      ['car', 'car brand'],
      ['drink', 'beverage brand'],
      ['beauty', 'beauty brand'],
      ['software', 'software brand'],
      ['ecommerce', 'e-commerce brand'],
      ['appliance', 'appliance brand'],
      ['snack', 'snack brand'],
      ['watch', 'watch brand'],
      ['airline', 'airline'],
      ['shoe', 'shoe brand'],
      ['gaming', 'gaming brand'],
      ['fast_food', 'fast-food chain'],
      ['sportswear', 'sportswear brand'],
      ['bike', 'bike or motorcycle brand'],
      ['bank', 'bank'],
      ['ev', 'EV brand'],
      ['audio', 'audio brand'],
      ['fintech', 'fintech brand'],
      ['delivery', 'delivery app or brand'],
      ['phone', 'phone brand'],
      ['coffee', 'coffee brand'],
      ['soda', 'soda brand'],
      ['dairy', 'dairy brand'],
      ['telecom', 'telecom brand']
    ],
    function (a, b) {
      if (a[0] === 'americas') return 'Name ' + withArt(b[1]) + ' from the Americas!';
      return 'Name ' + withArt(a[1]) + ' ' + b[1] + '!';
    }
  );

  // Brands: Sector × Sector
  addDualTagPrompts(
    'brd_s',
    brands,
    'brands',
    [
      ['luxury', 'luxury'],
      ['tech', 'tech'],
      ['food', 'food'],
      ['drink', 'beverage'],
      ['sportswear', 'sportswear'],
      ['car', 'car']
    ],
    [
      ['fashion', 'fashion brand'],
      ['watch', 'watch brand'],
      ['beauty', 'beauty brand'],
      ['shoe', 'shoe brand'],
      ['software', 'software brand'],
      ['phone', 'phone brand'],
      ['audio', 'audio brand'],
      ['gaming', 'gaming brand'],
      ['ecommerce', 'e-commerce brand'],
      ['appliance', 'appliance brand'],
      ['snack', 'snack brand'],
      ['fast_food', 'fast-food brand'],
      ['dairy', 'dairy brand'],
      ['coffee', 'coffee brand'],
      ['soda', 'soda brand'],
      ['ev', 'EV brand']
    ],
    function (a, b) {
      return 'Name ' + withArt(a[1]) + ' ' + b[1] + '!';
    }
  );

  // Animals: Class × Habitat / Trait / Region
  addDualTagPrompts(
    'ani_c',
    animals,
    'nature',
    [
      ['mammal', 'mammal'],
      ['bird', 'bird'],
      ['reptile', 'reptile'],
      ['fish', 'fish'],
      ['insect', 'insect']
    ],
    [
      ['africa', 'in Africa'],
      ['asia', 'in Asia'],
      ['india', 'in India'],
      ['north_america', 'in North America'],
      ['south_america', 'in South America'],
      ['europe', 'in Europe'],
      ['australia', 'in Australia'],
      ['forest', 'that lives in forests'],
      ['jungle', 'that lives in jungles'],
      ['savanna', 'that lives in the savanna'],
      ['water', 'that lives in or near water'],
      ['marine', 'that lives in the sea'],
      ['ocean', 'that lives in the ocean'],
      ['mountain', 'that lives in mountains'],
      ['desert', 'that lives in deserts'],
      ['arctic', 'that lives in the Arctic'],
      ['underground', 'that lives underground']
    ],
    function (a, b) {
      return 'Name ' + withArt(a[1]) + ' ' + b[1] + '!';
    }
  );

  addDualTagPrompts(
    'ani_ct',
    animals,
    'nature',
    [
      ['mammal', 'mammal'],
      ['bird', 'bird'],
      ['reptile', 'reptile']
    ],
    [
      ['carnivore', 'carnivorous'],
      ['herbivore', 'herbivorous'],
      ['large', 'large'],
      ['tiny', 'tiny'],
      ['nocturnal', 'nocturnal'],
      ['endangered', 'endangered'],
      ['fast', 'fast'],
      ['horned', 'horned'],
      ['migratory', 'migratory'],
      ['venomous', 'venomous'],
      ['striped', 'striped'],
      ['spotted', 'spotted'],
      ['pet', 'pet'],
      ['farm', 'farm']
    ],
    function (a, b) {
      return 'Name ' + withArt(b[1]) + ' ' + a[1] + '!';
    }
  );

  // Animals: Region × Trait
  addDualTagPrompts(
    'ani_rt',
    animals,
    'nature',
    [
      ['africa', 'African'],
      ['asia', 'Asian'],
      ['india', 'Indian'],
      ['north_america', 'North American'],
      ['south_america', 'South American'],
      ['europe', 'European'],
      ['australia', 'Australian']
    ],
    [
      ['carnivore', 'carnivorous animal'],
      ['herbivore', 'herbivorous animal'],
      ['large', 'large animal'],
      ['nocturnal', 'nocturnal animal'],
      ['endangered', 'endangered animal'],
      ['forest', 'forest animal'],
      ['jungle', 'jungle animal'],
      ['savanna', 'savanna animal'],
      ['water', 'aquatic animal'],
      ['desert', 'desert animal'],
      ['mountain', 'mountain animal']
    ],
    function (a, b) {
      return 'Name ' + withArt(a[1]) + ' ' + b[1] + '!';
    }
  );

  // Elements: Dual tag
  addDualTagPrompts(
    'elm_x',
    elements,
    'nature',
    [
      ['transition_metal', 'transition metal'],
      ['radioactive', 'radioactive element'],
      ['lanthanide', 'lanthanide'],
      ['actinide', 'actinide'],
      ['post_transition', 'post-transition metal'],
      ['nonmetal', 'nonmetal']
    ],
    [
      ['solid_room_temp', 'solid at room temperature'],
      ['two_letter_symbol', 'with a 2-letter symbol'],
      ['one_letter_symbol', 'with a 1-letter symbol'],
      ['named_after_place', 'named after a place'],
      ['named_after_scientist', 'named after a scientist']
    ],
    function (a, b) {
      return 'Name ' + withArt(a[1]) + ' ' + b[1] + '!';
    }
  );

  // Food: Region × Type/Flavor
  addDualTagPrompts(
    'food_r',
    food,
    'food',
    [
      ['india', 'Indian'],
      ['north_india', 'North Indian'],
      ['south_india', 'South Indian'],
      ['europe', 'European'],
      ['asia', 'Asian'],
      ['americas', 'Americas'],
      ['global', 'global'],
      ['middle_east', 'Middle Eastern'],
      ['italy', 'Italian'],
      ['usa', 'American'],
      ['china', 'Chinese'],
      ['japan', 'Japanese'],
      ['mexico', 'Mexican'],
      ['france', 'French'],
      ['thailand', 'Thai'],
      ['korea', 'Korean'],
      ['uk', 'British']
    ],
    [
      ['vegetarian', 'vegetarian food or dish'],
      ['savory', 'savory food or dish'],
      ['sweet', 'sweet food or treat'],
      ['spicy', 'spicy food or dish'],
      ['dish', 'dish'],
      ['street_food', 'street food'],
      ['dessert', 'dessert'],
      ['dairy', 'dairy food'],
      ['bread', 'bread'],
      ['cheese', 'cheese'],
      ['breakfast', 'breakfast food'],
      ['sauce', 'sauce'],
      ['drink', 'drink'],
      ['pasta', 'pasta'],
      ['soup', 'soup'],
      ['noodle', 'noodle dish']
    ],
    function (a, b) {
      if (a[0] === 'americas') return 'Name ' + withArt(b[1]) + ' from the Americas!';
      return 'Name ' + withArt(a[1]) + ' ' + b[1] + '!';
    }
  );

  // Food: Flavor × Type
  addDualTagPrompts(
    'food_f',
    food,
    'food',
    [
      ['vegetarian', 'vegetarian'],
      ['savory', 'savory'],
      ['sweet', 'sweet'],
      ['spicy', 'spicy']
    ],
    [
      ['dish', 'dish'],
      ['fruit', 'fruit'],
      ['vegetable', 'vegetable'],
      ['street_food', 'street food'],
      ['dessert', 'dessert'],
      ['bread', 'bread'],
      ['breakfast', 'breakfast food'],
      ['sauce', 'sauce'],
      ['condiment', 'condiment'],
      ['spice', 'spice'],
      ['drink', 'drink'],
      ['ice_cream_flavor', 'ice cream flavor'],
      ['pizza_topping', 'pizza topping'],
      ['soup', 'soup'],
      ['dairy', 'dairy food']
    ],
    function (a, b) {
      return 'Name ' + withArt(a[1]) + ' ' + b[1] + '!';
    }
  );

  // Pop Culture: Category × Region/Genre/Decade
  addDualTagPrompts(
    'pop_x',
    pop,
    'pop',
    [
      ['movie', 'movie'],
      ['tv_show', 'TV show'],
      ['anime', 'anime'],
      ['video_game', 'video game'],
      ['artist', 'music artist'],
      ['band', 'band'],
      ['athlete', 'athlete'],
      ['team', 'sports team'],
      ['mythical', 'mythical figure'],
      ['deity', 'deity']
    ],
    [
      ['usa', 'American'],
      ['india', 'Indian'],
      ['japan', 'Japanese'],
      ['korea', 'Korean'],
      ['uk', 'British'],
      ['action', 'action'],
      ['comedy', 'comedy'],
      ['drama', 'drama'],
      ['fantasy', 'fantasy'],
      ['sci_fi', 'sci-fi'],
      ['crime', 'crime'],
      ['horror', 'horror'],
      ['thriller', 'thriller'],
      ['romance', 'romance'],
      ['animated', 'animated'],
      ['classic', 'classic'],
      ['oscar_winner', 'Oscar-winning'],
      ['netflix', 'Netflix'],
      ['marvel', 'Marvel'],
      ['dc', 'DC'],
      ['disney', 'Disney'],
      ['pixar', 'Pixar'],
      ['decade_1990s', '1990s'],
      ['decade_2000s', '2000s'],
      ['decade_2010s', '2010s'],
      ['decade_2020s', '2020s']
    ],
    function (a, b) {
      return 'Name ' + withArt(b[1]) + ' ' + a[1] + '!';
    }
  );

  // =========================================================================
  // 4. Starting-letter (A..Z) prompts across major pools
  // =========================================================================
  var letterPools = [
    { key: 'country', pack: 'world', rows: countries, label: 'country' },
    { key: 'city', pack: 'world', rows: cities, label: 'world city' },
    { key: 'capital', pack: 'world', rows: filterByTag(cities, 'capital'), label: 'capital city' },
    { key: 'asian_city', pack: 'world', rows: filterByTag(cities, 'asia'), label: 'city in Asia' },
    { key: 'euro_city', pack: 'world', rows: filterByTag(cities, 'europe'), label: 'city in Europe' },
    { key: 'african_country', pack: 'world', rows: filterByTag(countries, 'africa'), label: 'African country' },
    { key: 'asian_country', pack: 'world', rows: filterByTag(countries, 'asia'), label: 'Asian country' },
    { key: 'euro_country', pack: 'world', rows: filterByTag(countries, 'europe'), label: 'European country' },
    { key: 'landmark', pack: 'world', rows: geoFeatures, label: 'landmark or geo feature' },
    { key: 'brand', pack: 'brands', rows: brands, label: 'brand' },
    { key: 'indian_brand', pack: 'brands', rows: filterByTag(brands, 'india'), label: 'Indian brand' },
    { key: 'us_brand', pack: 'brands', rows: filterByTag(brands, 'usa'), label: 'American brand' },
    { key: 'euro_brand', pack: 'brands', rows: filterByTag(brands, 'europe'), label: 'European brand' },
    { key: 'tech_brand', pack: 'brands', rows: filterByTag(brands, 'tech'), label: 'tech brand' },
    { key: 'fashion_brand', pack: 'brands', rows: filterByTag(brands, 'fashion'), label: 'fashion brand' },
    { key: 'food_brand', pack: 'brands', rows: filterByTag(brands, 'food'), label: 'food brand' },
    { key: 'car_brand', pack: 'brands', rows: filterByTag(brands, 'car'), label: 'car brand' },
    { key: 'animal', pack: 'nature', rows: animals, label: 'animal' },
    { key: 'mammal', pack: 'nature', rows: filterByTag(animals, 'mammal'), label: 'mammal' },
    { key: 'bird', pack: 'nature', rows: filterByTag(animals, 'bird'), label: 'bird' },
    { key: 'element', pack: 'nature', rows: elements, label: 'chemical element' },
    { key: 'science', pack: 'nature', rows: science, label: 'science or space term' },
    { key: 'food', pack: 'food', rows: food, label: 'food or dish' },
    { key: 'indian_food', pack: 'food', rows: filterByTag(food, 'india'), label: 'Indian food or dish' },
    { key: 'fruit_veg', pack: 'food', rows: food.filter(function (r) { return hasAnyTag(r, ['fruit', 'vegetable']); }), label: 'fruit or vegetable' },
    { key: 'sweet', pack: 'food', rows: filterByTag(food, 'sweet'), label: 'sweet or dessert' },
    { key: 'movie', pack: 'pop', rows: filterByTag(pop, 'movie'), label: 'movie' },
    { key: 'tv_show', pack: 'pop', rows: filterByTag(pop, 'tv_show'), label: 'TV show' },
    { key: 'screen', pack: 'pop', rows: pop.filter(function (r) { return hasAnyTag(r, ['movie', 'tv_show', 'video_game']); }), label: 'movie, show, or video game' },
    { key: 'pop', pack: 'pop', rows: pop, label: 'pop culture, music, or sports pick' }
  ];

  for (var lp = 0; lp < letterPools.length; lp++) {
    var pool = letterPools[lp];
    for (var li = 0; li < LETTERS.length; li++) {
      var ch = LETTERS[li];
      var chLower = ch.toLowerCase();
      var matches = pool.rows.filter(function (r) {
        var nk = normStr(r[0]);
        return nk && nk.charAt(0) === chLower;
      });
      if (matches.length >= MIN_ENTRIES) {
        addPrompt(
          'ltr_' + pool.key + '_' + chLower,
          'Name ' + withArt(pool.label) + ' starting with "' + ch + '"!',
          pool.pack,
          matches.length >= 25 ? 'medium' : 'spicy',
          matches
        );
      }
    }
  }

  // =========================================================================
  // 5. Structural / wordplay prompts
  // =========================================================================
  var wordplayPools = [
    { key: 'country', pack: 'world', rows: countries, label: 'country' },
    { key: 'city', pack: 'world', rows: cities, label: 'world city' },
    { key: 'landmark', pack: 'world', rows: geoFeatures, label: 'landmark or geo feature' },
    { key: 'brand', pack: 'brands', rows: brands, label: 'brand' },
    { key: 'indian_brand', pack: 'brands', rows: filterByTag(brands, 'india'), label: 'Indian brand' },
    { key: 'animal', pack: 'nature', rows: animals, label: 'animal' },
    { key: 'mammal', pack: 'nature', rows: filterByTag(animals, 'mammal'), label: 'mammal' },
    { key: 'element', pack: 'nature', rows: elements, label: 'chemical element' },
    { key: 'science', pack: 'nature', rows: science, label: 'science term' },
    { key: 'food', pack: 'food', rows: food, label: 'food or dish' },
    { key: 'indian_food', pack: 'food', rows: filterByTag(food, 'india'), label: 'Indian food or dish' },
    { key: 'movie', pack: 'pop', rows: filterByTag(pop, 'movie'), label: 'movie' },
    { key: 'tv_show', pack: 'pop', rows: filterByTag(pop, 'tv_show'), label: 'TV show' },
    { key: 'pop', pack: 'pop', rows: pop, label: 'pop culture pick' }
  ];

  // 2+ word answers
  for (var wi = 0; wi < wordplayPools.length; wi++) {
    var wp = wordplayPools[wi];
    var multi = wp.rows.filter(function (r) {
      var parts = normStr(r[0]).split(' ');
      return parts.length >= 2;
    });
    if (multi.length >= MIN_ENTRIES) {
      addPrompt(
        'wp_2w_' + wp.key,
        'Name a 2+ word ' + wp.label + '!',
        wp.pack,
        'medium',
        multi
      );
    }
  }

  // Exact letter-length single-word answers (3, 4, 5, 6, 7, 8 letters)
  var exactLens = [3, 4, 5, 6, 7, 8];
  for (var ei = 0; ei < wordplayPools.length; ei++) {
    var ep = wordplayPools[ei];
    for (var lx = 0; lx < exactLens.length; lx++) {
      var L = exactLens[lx];
      var lenRows = ep.rows.filter(function (r) {
        return isSingleWord(r[0]) && alphaOnly(r[0]).length === L;
      });
      if (lenRows.length >= MIN_ENTRIES) {
        addPrompt(
          'wp_len' + L + '_' + ep.key,
          'Name a ' + L + '-letter ' + ep.label + '!',
          ep.pack,
          L <= 4 || L >= 7 ? 'spicy' : 'medium',
          lenRows
        );
      }
    }

    // 4 letters or fewer
    var shortRows = ep.rows.filter(function (r) {
      var a = alphaOnly(r[0]);
      return isSingleWord(r[0]) && a.length >= 2 && a.length <= 4;
    });
    if (shortRows.length >= MIN_ENTRIES) {
      addPrompt(
        'wp_short4_' + ep.key,
        'Name ' + withArt(ep.label) + ' with 4 letters or fewer!',
        ep.pack,
        'spicy',
        shortRows
      );
    }
  }

  // Suffix endings
  var suffixDefs = [
    ['ia', 'ia', countries.concat(cities), 'world', 'country or city ending in "-ia"'],
    ['ia_cnt', 'ia', countries, 'world', 'country ending in "-ia"'],
    ['land_cnt', 'land', countries, 'world', 'country ending in "-land"'],
    ['stan_cnt', 'stan', countries, 'world', 'country ending in "-stan"'],
    ['a_cnt', 'a', countries, 'world', 'country ending in "-a"'],
    ['n_cnt', 'n', countries, 'world', 'country ending in "-n"'],
    ['o_cnt', 'o', countries, 'world', 'country ending in "-o"'],
    ['e_cnt', 'e', countries, 'world', 'country ending in "-e"'],
    ['y_cnt', 'y', countries, 'world', 'country ending in "-y"'],
    ['s_cnt', 's', countries, 'world', 'country ending in "-s"'],
    ['a_city', 'a', cities, 'world', 'world city ending in "-a"'],
    ['o_city', 'o', cities, 'world', 'world city ending in "-o"'],
    ['n_city', 'n', cities, 'world', 'world city ending in "-n"'],
    ['s_city', 's', cities, 'world', 'world city ending in "-s"'],
    ['e_city', 'e', cities, 'world', 'world city ending in "-e"'],
    ['a_brd', 'a', brands, 'brands', 'brand ending in "-a"'],
    ['o_brd', 'o', brands, 'brands', 'brand ending in "-o"'],
    ['s_brd', 's', brands, 'brands', 'brand ending in "-s"'],
    ['e_brd', 'e', brands, 'brands', 'brand ending in "-e"'],
    ['n_brd', 'n', brands, 'brands', 'brand ending in "-n"'],
    ['y_brd', 'y', brands, 'brands', 'brand ending in "-y"'],
    ['er_ani', 'er', animals, 'nature', 'animal ending in "-er"'],
    ['e_ani', 'e', animals, 'nature', 'animal ending in "-e"'],
    ['y_ani', 'y', animals, 'nature', 'animal ending in "-y"'],
    ['a_ani', 'a', animals, 'nature', 'animal ending in "-a"'],
    ['n_ani', 'n', animals, 'nature', 'animal ending in "-n"'],
    ['ium_elm', 'ium', elements, 'nature', 'chemical element ending in "-ium"'],
    ['on_elm', 'on', elements, 'nature', 'chemical element ending in "-on"'],
    ['a_food', 'a', food, 'food', 'food or dish ending in "-a"'],
    ['i_food', 'i', food, 'food', 'food or dish ending in "-i"'],
    ['e_food', 'e', food, 'food', 'food or dish ending in "-e"'],
    ['o_food', 'o', food, 'food', 'food or dish ending in "-o"'],
    ['y_food', 'y', food, 'food', 'food or dish ending in "-y"'],
    ['s_food', 's', food, 'food', 'food or dish ending in "-s"'],
    ['n_food', 'n', food, 'food', 'food or dish ending in "-n"']
  ];

  for (var si = 0; si < suffixDefs.length; si++) {
    var sd = suffixDefs[si];
    var suf = sd[1];
    var sRows = sd[2].filter(function (r) {
      var a = alphaOnly(r[0]);
      return a.length > suf.length && a.endsWith(suf);
    });
    if (sRows.length >= MIN_ENTRIES) {
      addPrompt('wp_end_' + sd[0], 'Name ' + withArt(sd[4]) + '!', sd[3], 'spicy', sRows);
    }
  }

  // Contains rare/fun letters: z, x, q, k, j, w, v
  var containsLetters = ['z', 'x', 'q', 'k', 'j', 'w', 'v'];
  var containsPools = [
    { key: 'country', pack: 'world', rows: countries, label: 'country' },
    { key: 'city', pack: 'world', rows: cities, label: 'world city' },
    { key: 'brand', pack: 'brands', rows: brands, label: 'brand' },
    { key: 'animal', pack: 'nature', rows: animals, label: 'animal' },
    { key: 'food', pack: 'food', rows: food, label: 'food or dish' },
    { key: 'element', pack: 'nature', rows: elements, label: 'chemical element' },
    { key: 'science', pack: 'nature', rows: science, label: 'science term' },
    { key: 'pop', pack: 'pop', rows: pop, label: 'pop culture pick' }
  ];

  for (var cpi = 0; cpi < containsPools.length; cpi++) {
    var cpPool = containsPools[cpi];
    for (var cli = 0; cli < containsLetters.length; cli++) {
      var target = containsLetters[cli];
      var cRows = cpPool.rows.filter(function (r) {
        return alphaOnly(r[0]).indexOf(target) !== -1;
      });
      if (cRows.length >= MIN_ENTRIES) {
        addPrompt(
          'wp_has_' + target + '_' + cpPool.key,
          'Name ' + withArt(cpPool.label) + ' containing the letter "' + target.toUpperCase() + '"!',
          cpPool.pack,
          target === 'q' || target === 'x' || target === 'z' ? 'hard' : 'spicy',
          cRows
        );
      }
    }

    // Contains any double letter
    var dblRows = cpPool.rows.filter(function (r) {
      return /(.)\1/.test(alphaOnly(r[0]));
    });
    if (dblRows.length >= MIN_ENTRIES) {
      addPrompt(
        'wp_dbl_' + cpPool.key,
        'Name ' + withArt(cpPool.label) + ' with a double letter!',
        cpPool.pack,
        'spicy',
        dblRows
      );
    }

    // Starts and ends with the same letter
    var sameRows = cpPool.rows.filter(function (r) {
      var a = alphaOnly(r[0]);
      return a.length >= 3 && a.charAt(0) === a.charAt(a.length - 1);
    });
    if (sameRows.length >= MIN_ENTRIES) {
      addPrompt(
        'wp_same_' + cpPool.key,
        'Name ' + withArt(cpPool.label) + ' that starts and ends with the same letter!',
        cpPool.pack,
        'hard',
        sameRows
      );
    }
  }

  // =========================================================================
  // 6. Pack counts
  // =========================================================================
  var packs = {};
  for (var pk = 0; pk < PACK_KEYS.length; pk++) {
    packs[PACK_KEYS[pk]] = 0;
  }
  packs.all = prompts.length;
  for (var pi = 0; pi < prompts.length; pi++) {
    var pp = prompts[pi].pack;
    packs[pp] = (packs[pp] || 0) + 1;
  }

  // =========================================================================
  // 7. pickNext(pack, round, recentIds)
  // =========================================================================
  function pickNext(pack, round, recentIds) {
    if (!prompts.length) return null;

    var pool = prompts;
    if (pack && pack !== 'all') {
      var filteredPack = prompts.filter(function (p) { return p.pack === pack; });
      if (filteredPack.length > 0) pool = filteredPack;
    }

    var recentSet = new Set();
    if (Array.isArray(recentIds) && recentIds.length > 0) {
      var start = Math.max(0, recentIds.length - 40);
      for (var i = start; i < recentIds.length; i++) {
        recentSet.add(recentIds[i]);
      }
    }

    var candidates = pool;
    if (recentSet.size > 0) {
      var fresh = pool.filter(function (p) { return !recentSet.has(p.id); });
      if (fresh.length > 0) candidates = fresh;
    }

    var r = typeof round === 'number' ? round : 1;
    if (r <= 2) {
      var gentle = candidates.filter(function (p) {
        return p.diff === 'easy' || p.diff === 'medium';
      });
      if (gentle.length > 0) candidates = gentle;
    }

    var idx = Math.floor(Math.random() * candidates.length);
    return candidates[idx];
  }

  // =========================================================================
  // 8. check(promptId, rawInput, usedCanonicalSet)
  // =========================================================================
  function check(promptId, rawInput, usedCanonicalSet) {
    var promptObj = byId.get(promptId);
    if (!promptObj) {
      return { status: 'miss', typed: rawInput };
    }
    return M.checkAnswer(promptObj, rawInput, usedCanonicalSet);
  }

  var api = {
    prompts: prompts,
    byId: byId,
    packs: packs,
    pickNext: pickNext,
    check: check
  };

  if (root) {
    root.PP_BANK = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
