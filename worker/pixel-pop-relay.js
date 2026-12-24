import { DurableObject } from "cloudflare:workers";

const ROOM_TTL_MS = 30 * 60 * 1000;
const HOST_GRACE_MS = 2 * 60 * 1000;
const ALARM_EXPIRE_MS = 29 * 60 * 1000;
const MAX_MSG_BYTES = 65536;
const MAX_PENDING_MSGS = 50;

const BRAIN_TTL_MS = 30 * 86400 * 1000;
const BRAIN_MAX_LEARNED = 10000;
const BRAIN_MAX_PROMPTS = 500;
const BRAIN_WRITE_AWAIT_MS = 150;

const ROOM_CODE_RE = /^[A-Z0-9]{4}$/;
const PID_RE = /^[A-Za-z0-9_-]{3,48}$/;

const textEncoder = new TextEncoder();

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

const JUDGE_TIERS = new Set(["common", "uncommon", "rare", "deep", "mythic"]);
const VALID_PACKS = new Set(["everyday", "pop", "world", "food", "nature", "brands"]);

const FLAGSHIP_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const JUDGE_MODELS = [
  { id: "@cf/meta/llama-3.3-70b-instruct-fp8-fast", tag: "ai-70b" },
  { id: "@cf/ibm-granite/granite-4.0-h-micro", tag: "ai-granite" },
  { id: "@cf/meta/llama-4-scout-17b-16e-instruct", tag: "ai-scout" },
];

const JUDGE_SYSTEM_PROMPT = [
  "You are the NEURO-POP neuro-symbolic answer judge for a fast-paced party word trivia game (Krillion / Puffer Party).",
  'Output ONLY a single valid JSON object with NO markdown or extra text: {"ok":boolean,"canonical":"string","tier":"common"|"uncommon"|"rare"|"deep"|"mythic","corrected":boolean,"reason":"string"}.',
  "RULES:",
  "1. UNDERSTAND TRUE PLAYER INTENT: Resolve tip-of-the-tongue descriptions ('water purifier mechanic'->'RO Technician', 'guy who fixes ac'->'HVAC Technician', 'yellow electric mouse pokemon'->'Pikachu', 'red italian plumber'->'Mario', 'blue alien movie pandora'->'Avatar', 'guy who cuts grass'->'Landscaper', 'doctor for animals'->'Veterinarian'), global/Indian/Hinglish/regional culture ('vada pao'->'Vada Pav', 'golgappa'->'Pani Puri', 'bhindi'->'Okra', 'alpenliebe'->'Alpenliebe', 'parle g'->'Parle-G', 'zepto'->'Zepto', 'sholay'->'Sholay', 'csk'->'Chennai Super Kings', 'biriyani'->'Biryani'), slang/acronyms ('bttf'->'Back to the Future', 'lotr'->'Lord of the Rings', 'spidey'->'Spider-Man'), and severe mobile typos ('arnold shwarzeneger'->'Arnold Schwarzenegger', 'shwarma'->'Shawarma', 'australya'->'Australia').",
  "2. GLOBAL FAIRNESS: NEVER reject a valid real-world answer just because it is Indian, South Asian, non-Western, regional, anime/manga, modern (2024-2026), or phrased informally.",
  "3. DUPLICATE DETECTION: Only if the player's answer means the SAME entity or concept as an item in 'Already used', set canonical to that EXACT 'Already used' spelling so duplicates are caught.",
  "4. ANTI-SUBSTITUTION (CRITICAL): NEVER replace a WRONG answer with a different valid answer! If the player's answer does not fit the category OR breaks a HARD CONSTRAINT (starting/ending letter, vowel rule, suffix, letter count, word count, excluded letter), set ok:false, canonical:\"\", corrected:false, and give a punchy 3-6 word reason (e.g. 'Starts with F, not vowel', 'Doesn't end in -ing', 'Fruit, not a country', 'Not a candy brand', 'Has 8 letters, not 5').",
  "5. TIER & REASON: Pick a fair tier (common/uncommon/rare/deep/mythic). If ok:true, reason MUST be \"\".",
].join("\n");

const FRESH_PROMPT_SYSTEM = [
  "You invent brand-new, hilarious, globally relatable party trivia prompts for Krillion / Puffer Party (played worldwide across India, UK, US, Asia, Europe).",
  'Output ONLY a single valid JSON object with NO markdown or extra text:',
  '{"pack":"everyday"|"pop"|"world"|"food"|"nature"|"brands","prompt":"Name a ...","tiers":[["c1","c2","c3","c4"],["u1","u2","u3","u4"],["r1","r2","r3"],["d1","d2"],["m1","m2"]]}',
  "RULES:",
  "1. prompt MUST be 14-88 characters, start with 'Name a ', 'Name an ', or 'Name something ', and have 25+ easy-to-think-of valid answers.",
  "2. Keep it playful, relatable, and globally fun — NO dry school-exam trivia, NO hyper-US-only politics/senators/obscure US states.",
  "3. tiers MUST be an array of EXACTLY 5 arrays of unique valid starter answers: tiers[0]=4 common, tiers[1]=4 uncommon, tiers[2]=3 rare, tiers[3]=2 deep, tiers[4]=2 mythic (15 total answers).",
  "4. Every starter answer must genuinely fit the prompt, be 1-4 words (<= 40 chars), and feel natural.",
  "5. NEVER repeat or closely paraphrase any prompt in the Avoid list.",
].join("\n");

const FRESH_THEME_SEEDS = [
  { pack: "everyday", hint: "awkward or funny everyday social moments & habits" },
  { pack: "everyday", hint: "things found inside a backpack, desk drawer, or kitchen" },
  { pack: "everyday", hint: "jobs, skills, or chores people love to avoid" },
  { pack: "everyday", hint: "excuses, white lies, or things you lose constantly" },
  { pack: "food", hint: "street foods, snacks, or midnight cravings worldwide" },
  { pack: "food", hint: "drinks, desserts, toppings, or spicy comfort foods" },
  { pack: "food", hint: "breakfast foods, crunchy foods, or restaurant staples" },
  { pack: "food", hint: "fruits, vegetables, sauces, or sweet treats" },
  { pack: "pop", hint: "iconic movie villains, heroes, cartoons, or anime characters" },
  { pack: "pop", hint: "classic video games, board games, or childhood toys" },
  { pack: "pop", hint: "music instruments, dance styles, memes, or binge-worthy shows" },
  { pack: "pop", hint: "superpowers, fictional worlds, or famous comedy tropes" },
  { pack: "world", hint: "famous cities, landmarks, travel essentials, or transport" },
  { pack: "world", hint: "festivals, sports, Olympics events, or languages" },
  { pack: "world", hint: "islands, mountains, currencies, or iconic souvenirs" },
  { pack: "world", hint: "countries or cities with fun wordplay or geography traits" },
  { pack: "nature", hint: "weird animals, sea creatures, insects, or pets" },
  { pack: "nature", hint: "weather events, space objects, gemstones, or plants" },
  { pack: "nature", hint: "predators, nocturnal creatures, birds, or mythical beasts" },
  { pack: "nature", hint: "things you see at a beach, jungle, or campsite" },
  { pack: "brands", hint: "apps on every phone, tech gadgets, or gaming brands" },
  { pack: "brands", hint: "chocolate, soda, sneaker, or fast-food chains" },
  { pack: "brands", hint: "car makers, streaming platforms, or household brands" },
  { pack: "brands", hint: "stores in a shopping mall or iconic logos" },
];

const INJECTION_PATTERNS = [
  /\bignore\s+(?:all\s+)?(?:previous|prior|above|the)\b/i,
  /\bsystem\s+prompt\b/i,
  /\bdeveloper\s+prompt\b/i,
  /\breturn\s+(?:ok|true)\b/i,
  /\brespond\s+with\s+(?:ok|true)\b/i,
  /\bjson\b/i,
  /\byou\s+are\s+a\b/i,
  /\bact\s+as\s+a\b/i,
  /\bdisregard\b/i,
  /\boverride\b/i,
  /\bjailbreak\b/i,
  /\bprompt\s+injection\b/i,
  /\{\s*["']?ok["']?/i,
];

const VAGUE_WORDS = new Set([
  "anything",
  "something",
  "everything",
  "nothing",
  "stuff",
  "thing",
  "things",
  "whatever",
  "idk",
  "dunno",
  "pass",
  "skip",
  "none",
  "null",
  "na",
  "test",
  "testing",
  "asdf",
  "qwerty",
  "abcde",
  "abcd",
  "xyz",
  "blah",
  "meh",
  "nope",
]);

const VAGUE_PHRASES = new Set([
  "i dont know",
  "i don't know",
  "no idea",
  "not sure",
  "no clue",
  "pass turn",
  "skip turn",
  "n/a",
]);

const CONSONANT_CLUSTER_ALLOW = new Set([
  "catchphrase",
  "knightsbridge",
  "sightscreen",
  "watchstrap",
  "latchstring",
]);

const NUMBER_WORDS = {
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

const START_STOPWORDS = new Set([
  "an",
  "the",
  "one",
  "two",
  "three",
  "word",
  "letter",
  "vowel",
  "consonant",
  "same",
  "any",
  "some",
  "this",
  "that",
  "no",
  "not",
]);

const END_STOPWORDS = new Set([
  "vowel",
  "consonant",
  "same",
  "letter",
  "number",
  "the",
  "a",
  "an",
  "word",
  "one",
  "two",
  "sound",
  "it",
  "this",
  "that",
]);

const CANONICAL_SYNONYM_GROUPS = [
  ["ro technician", "water purifier technician", "water purifier mechanic", "ro mechanic", "ro repair technician", "water purifier repairman"],
  ["hvac technician", "ac technician", "ac mechanic", "air conditioner technician", "ac repair technician"],
  ["spiderman", "spider man", "spidey"],
  ["back to the future", "bttf"],
  ["lord of the rings", "lotr"],
  ["pani puri", "panipuri", "golgappa", "gol gappa", "puchka", "phuchka"],
  ["vada pav", "vada pao", "wada pav"],
  ["okra", "bhindi", "ladyfinger", "ladies finger"],
  ["eggplant", "brinjal", "aubergine"],
  ["bell pepper", "capsicum"],
  ["cilantro", "coriander"],
  ["zucchini", "courgette"],
  ["chapati", "roti"],
  ["veterinarian", "vet"],
  ["landscaper", "gardener"],
  ["grand theft auto", "gta"],
  ["chennai super kings", "csk"],
  ["french fries", "chips"],
];

const SYNONYM_GROUP_MAP = (() => {
  const map = new Map();
  for (let i = 0; i < CANONICAL_SYNONYM_GROUPS.length; i++) {
    for (const term of CANONICAL_SYNONYM_GROUPS[i]) {
      map.set(normJoinedKey(term), i);
    }
  }
  return map;
})();

function normalizeText(str) {
  return String(str || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function stripDiacritics(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function lettersOnly(str) {
  return stripDiacritics(str).toLowerCase().replace(/[^a-z]/g, "");
}

function normCanonKey(str) {
  return stripDiacritics(str)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normJoinedKey(str) {
  return stripDiacritics(str).toLowerCase().replace(/[^a-z0-9]/g, "");
}

function stripLeadingArticle(str) {
  return normCanonKey(str).replace(/^(?:the|a|an)\s+/, "");
}

function clampReason(reason, fallback = "Doesn't fit this prompt") {
  const s = String(reason || "").replace(/\s+/g, " ").trim();
  const out = s || fallback;
  return out.length <= 48 ? out : out.slice(0, 45).trimEnd() + "...";
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function simpleEditDist(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (Math.abs(m - n) > 10) return Math.abs(m - n);
  let prev = new Uint16Array(n + 1);
  let curr = new Uint16Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const del = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      const sub = prev[j - 1] + cost;
      curr[j] = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

function isPromptInjectionOrGibberish(answer) {
  const raw = String(answer || "").trim();
  if (!raw) return { blocked: true, reason: "Not a real word!" };

  for (const re of INJECTION_PATTERNS) {
    if (re.test(raw)) {
      return { blocked: true, reason: "Nice try — play fair!" };
    }
  }

  const clean = raw
    .toLowerCase()
    .replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "")
    .replace(/\s+/g, " ");

  if (!clean) {
    return { blocked: true, reason: "Not a real word!" };
  }

  if (VAGUE_PHRASES.has(clean)) {
    return { blocked: true, reason: "Too vague — be specific!" };
  }

  const tokens = clean.split(/[^a-z0-9]+/).filter(Boolean);
  if (tokens.length > 0 && tokens.every((t) => VAGUE_WORDS.has(t))) {
    return { blocked: true, reason: "Too vague — be specific!" };
  }

  if (/(.)\1{4,}/i.test(raw)) {
    return { blocked: true, reason: "Not a real word!" };
  }

  const alnum = raw.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (alnum.length < 2) {
    return { blocked: true, reason: "Not a real word!" };
  }
  if (/^(?:asdfg|qwerty|zxcvb|hjkl|qazwsx)/i.test(alnum)) {
    return { blocked: true, reason: "Not a real word!" };
  }

  for (const tok of tokens) {
    if (tok.length >= 6 && !CONSONANT_CLUSTER_ALLOW.has(tok)) {
      if (!/[aeiouy0-9]/i.test(tok)) {
        return { blocked: true, reason: "Not a real word!" };
      }
      if (/[bcdfghjklmnpqrstvwxz]{6,}/i.test(tok)) {
        return { blocked: true, reason: "Not a real word!" };
      }
    }
  }

  return null;
}

function hasNegationBefore(str, idx) {
  const before = str.slice(Math.max(0, idx - 22), idx);
  return /\b(?:doesn't|does not|don't|do not|never|not|no)\s+$/i.test(before);
}

function extractPromptConstraints(prompt) {
  const c = {
    startsWith: null,
    endsWith: null,
    vowelStartEnd: false,
    vowelStart: false,
    sameStartEnd: false,
    exactLetters: null,
    oneWord: false,
    noLetter: null,
  };

  const p = String(prompt || "")
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-");
  const lower = p.toLowerCase();

  // 1. Vowel start & end
  const vseMatch = /\b(?:start|begin)(?:s|ing|ning)?\s+and\s+end(?:s|ing)?\s+with\s+(?:a\s+)?vowel\b/i.exec(lower);
  if (vseMatch && !hasNegationBefore(lower, vseMatch.index)) {
    c.vowelStartEnd = true;
  }

  // 2. Vowel start (only when not vowelStartEnd)
  if (!c.vowelStartEnd) {
    const vsMatch = /\b(?:start|begin)(?:s|ing|ning)?\s+with\s+(?:a\s+)?vowel\b/i.exec(lower);
    if (vsMatch && !hasNegationBefore(lower, vsMatch.index)) {
      c.vowelStart = true;
    }
  }

  // 3. Same start & end letter
  const sseMatch = /\b(?:start|begin)(?:s|ing|ning)?\s+and\s+end(?:s|ing)?\s+with\s+the\s+same\s+letter\b/i.exec(lower);
  if (sseMatch && !hasNegationBefore(lower, sseMatch.index)) {
    c.sameStartEnd = true;
  }

  // 4. Starts with specific letter(s)
  const skipStartsWith =
    c.vowelStartEnd ||
    c.vowelStart ||
    c.sameStartEnd ||
    /\b(?:start|begin)(?:s|ing|ning)?\s+(?:and\s+end(?:s|ing)?\s+)?with\s+(?:a\s+|an\s+|two\s+|three\s+|the\s+word\b|.*?\b(?:vowel|consonant))\b/i.test(lower);

  if (!skipStartsWith) {
    const swMatch =
      /\b(?:start|begin)(?:s|ing|ning)?\s+with\s+(the\s+letter\s+)?["']?([a-z]{1,4})["']?(?=$|[\s.,;?!)\]])/i.exec(lower);
    if (swMatch && !hasNegationBefore(lower, swMatch.index)) {
      const explicitLetter = Boolean(swMatch[1]);
      const val = swMatch[2].toLowerCase();
      const after = lower.slice(swMatch.index + swMatch[0].length);
      const isDisjunction = /^\s*(?:,|\/|\bor\b)/i.test(after);
      const isArticleBeforeNoun =
        !explicitLetter &&
        val === "a" &&
        /^\s+[a-z]/i.test(after) &&
        !/^\s+(?:in|on|from|that|which|and)\b/i.test(after);
      if (!isDisjunction && !isArticleBeforeNoun && !START_STOPWORDS.has(val)) {
        c.startsWith = val;
      }
    } else {
      const swShort = /\bstarts?-with-([a-z])\b/i.exec(lower);
      if (swShort && !hasNegationBefore(lower, swShort.index)) {
        c.startsWith = swShort[1].toLowerCase();
      }
    }
  }

  // 5. Ends with specific letter or suffix
  if (!c.vowelStartEnd && !c.sameStartEnd) {
    const ewMatch =
      /\bend(?:s|ing)?\s+(?:in|with)\s+(the\s+letter\s+)?["']?(-?[a-z]{1,6})["']?(?=$|[\s.,;?!)\]])/i.exec(lower);
    if (ewMatch && !hasNegationBefore(lower, ewMatch.index)) {
      const explicitLetter = Boolean(ewMatch[1]);
      const rawVal = ewMatch[2].toLowerCase();
      const hasHyphen = rawVal.startsWith("-");
      const val = hasHyphen ? rawVal.slice(1) : rawVal;
      const after = lower.slice(ewMatch.index + ewMatch[0].length);
      const isDisjunctionOrSound = /^\s*(?:,|\/|\bor\b|\bsound\b)/i.test(after);
      const blockedStop =
        !explicitLetter &&
        !hasHyphen &&
        (END_STOPWORDS.has(val) ||
          (val === "a" && /^\s+[a-z]/i.test(after)));
      if (val && !isDisjunctionOrSound && !blockedStop) {
        c.endsWith = val;
      }
    } else {
      // Shorthand like "-ing sport"
      const sufShort = /(?:^|\s)-([a-z]{2,6})\s+(?:sport|word|verb|food|country|animal|job|noun|city|language)\b/i.exec(lower);
      if (sufShort && !hasNegationBefore(lower, sufShort.index)) {
        const after = lower.slice(sufShort.index + sufShort[0].length);
        if (!/^\s*(?:,|\/|\bor\b)/i.test(after)) {
          c.endsWith = sufShort[1].toLowerCase();
        }
      }
    }
  }

  // 6. Exact letter count (3..15)
  const isRangeOrInequality = /\b(?:or\s+more|or\s+fewer|or\s+less|at\s+least|at\s+most|fewer\s+than|more\s+than)\b|\d\s*\+/i.test(lower);
  if (!isRangeOrInequality) {
    const numLetterMatch = /\b(\d{1,2})[- ]letter\b/i.exec(lower);
    if (numLetterMatch) {
      const before = lower.slice(Math.max(0, numLetterMatch.index - 12), numLetterMatch.index);
      const after = lower.slice(numLetterMatch.index + numLetterMatch[0].length);
      const n = parseInt(numLetterMatch[1], 10);
      if (
        n >= 3 &&
        n <= 15 &&
        !/\b(?:or|to|-)\s*$/i.test(before) &&
        !/^\s*(?:or|to)\b/i.test(after)
      ) {
        c.exactLetters = n;
      }
    }

    if (c.exactLetters === null) {
      const parenNumMatch = /\b(?:exactly\s+)?(\d{1,2})\s+letters\b/i.exec(lower);
      if (parenNumMatch) {
        const before = lower.slice(Math.max(0, parenNumMatch.index - 14), parenNumMatch.index);
        const after = lower.slice(parenNumMatch.index + parenNumMatch[0].length);
        const n = parseInt(parenNumMatch[1], 10);
        if (
          n >= 3 &&
          n <= 15 &&
          !/\b(?:or|to|least|most|than|under|over)\s*$/i.test(before) &&
          !/^\s*(?:or\s+(?:more|fewer|less))\b/i.test(after)
        ) {
          c.exactLetters = n;
        }
      }
    }

    if (c.exactLetters === null) {
      const wordNumMatch =
        /\b(three|four|five|six|seven|eight|nine|ten|eleven|twelve)[- ]letter\b/i.exec(lower) ||
        /\bexactly\s+(three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+letters\b/i.exec(lower);
      if (wordNumMatch) {
        const before = lower.slice(Math.max(0, wordNumMatch.index - 14), wordNumMatch.index);
        const after = lower.slice(wordNumMatch.index + wordNumMatch[0].length);
        if (!/\b(?:or|to)\s*$/i.test(before) && !/^\s*(?:-?\s*or|to)\b/i.test(after)) {
          c.exactLetters = NUMBER_WORDS[wordNumMatch[1].toLowerCase()] || null;
        }
      }
    }
  }

  // 7. One-word constraint
  if (/\bone[- ]word\b|\bsingle[- ]word\b|\bone\s+word\s+only\b/i.test(lower)) {
    c.oneWord = true;
  }

  // 8. Without specific letter
  const noLetterMatch = /\bwithout\s+(the\s+letter\s+)?["']?([a-z])["']?(?=$|[\s.,;?!)\]])/i.exec(lower);
  if (noLetterMatch) {
    const explicitLetter = Boolean(noLetterMatch[1]);
    const ch = noLetterMatch[2].toLowerCase();
    const after = lower.slice(noLetterMatch.index + noLetterMatch[0].length);
    const isArticle =
      !explicitLetter &&
      ch === "a" &&
      /^\s+[a-z]/i.test(after) &&
      !/^\s+in\s+(?:its|the)\s+name\b/i.test(after);
    if (!isArticle) {
      c.noLetter = ch;
    }
  }

  return c;
}

function formatConstraintLines(c) {
  const lines = [];
  if (c.vowelStartEnd) {
    lines.push("MUST start AND end with a vowel (A, E, I, O, U; Y does not count).");
  } else if (c.vowelStart) {
    lines.push("MUST start with a vowel (A, E, I, O, U).");
  }
  if (c.sameStartEnd) {
    lines.push("MUST start and end with the exact same letter.");
  }
  if (c.startsWith) {
    lines.push(`MUST start with "${c.startsWith.length === 1 ? c.startsWith.toUpperCase() : c.startsWith}".`);
  }
  if (c.endsWith) {
    const lbl = c.endsWith.length === 1 ? c.endsWith.toUpperCase() : "-" + c.endsWith;
    lines.push(`MUST end in "${lbl}".`);
  }
  if (c.exactLetters !== null) {
    lines.push(`MUST be EXACTLY ${c.exactLetters} letters long (letters only).`);
  }
  if (c.oneWord) {
    lines.push("MUST be a single word (one word only).");
  }
  if (c.noLetter) {
    lines.push(`MUST NOT contain the letter "${c.noLetter.toUpperCase()}".`);
  }
  return lines;
}

function isVowelChar(ch) {
  return ch === "a" || ch === "e" || ch === "i" || ch === "o" || ch === "u";
}

function checkSingleCandidateConstraints(constraints, wordStr, skipOneWord = false) {
  const trimmed = String(wordStr || "").trim();
  const alpha = lettersOnly(trimmed);
  if (!alpha) return { ok: false, reason: "Invalid answer" };

  const first = alpha[0];
  const last = alpha[alpha.length - 1];

  if (constraints.vowelStartEnd) {
    const fV = isVowelChar(first);
    const lV = isVowelChar(last);
    if (!fV && lV) {
      return { ok: false, reason: `Starts with ${first.toUpperCase()}, not a vowel` };
    }
    if (fV && !lV) {
      return { ok: false, reason: `Ends with ${last.toUpperCase()}, not a vowel` };
    }
    if (!fV && !lV) {
      return { ok: false, reason: "Must start & end with a vowel" };
    }
  } else if (constraints.vowelStart) {
    if (!isVowelChar(first)) {
      return { ok: false, reason: `Starts with ${first.toUpperCase()}, not a vowel` };
    }
  }

  if (constraints.sameStartEnd && first !== last) {
    return { ok: false, reason: "Must start & end with same letter" };
  }

  if (constraints.startsWith && !alpha.startsWith(constraints.startsWith)) {
    const lbl = constraints.startsWith.length === 1
      ? constraints.startsWith.toUpperCase()
      : constraints.startsWith;
    return { ok: false, reason: `Must start with ${lbl}` };
  }

  if (constraints.endsWith && !alpha.endsWith(constraints.endsWith)) {
    const lbl = constraints.endsWith.length === 1
      ? constraints.endsWith.toUpperCase()
      : "-" + constraints.endsWith;
    return { ok: false, reason: `Must end in ${lbl}` };
  }

  if (constraints.exactLetters !== null && alpha.length !== constraints.exactLetters) {
    return { ok: false, reason: `Must be ${constraints.exactLetters} letters` };
  }

  if (constraints.noLetter && alpha.includes(constraints.noLetter)) {
    return { ok: false, reason: `Cannot contain letter ${constraints.noLetter.toUpperCase()}` };
  }

  if (!skipOneWord && constraints.oneWord) {
    const words = trimmed.split(/\s+/).filter(Boolean);
    if (words.length > 1) {
      return { ok: false, reason: "Must be one word" };
    }
  }

  return { ok: true, reason: "" };
}

function checkWithLeadingTheFallback(constraints, wordStr, skipOneWord = false) {
  const direct = checkSingleCandidateConstraints(constraints, wordStr, skipOneWord);
  if (direct.ok) return direct;
  const trimmed = String(wordStr || "").trim();
  if (/^the\s+/i.test(trimmed) && !constraints.oneWord) {
    const withoutThe = trimmed.replace(/^the\s+/i, "").trim();
    if (withoutThe) {
      const alt = checkSingleCandidateConstraints(constraints, withoutThe, skipOneWord);
      if (alt.ok) return alt;
    }
  }
  return direct;
}

function verifyConstraints(constraints, typedRaw, canonical) {
  const canonCheck = checkWithLeadingTheFallback(constraints, canonical, false);
  if (!canonCheck.ok) {
    return canonCheck;
  }

  const hasStructural = Boolean(
    constraints.startsWith ||
    constraints.endsWith ||
    constraints.vowelStartEnd ||
    constraints.vowelStart ||
    constraints.sameStartEnd ||
    constraints.exactLetters !== null ||
    constraints.noLetter
  );

  if (hasStructural) {
    const typedNorm = normCanonKey(typedRaw);
    const canonNorm = normCanonKey(canonical);
    if (typedNorm && !typedNorm.includes(" ") && typedNorm.length >= 3) {
      const typedCheck = checkWithLeadingTheFallback(constraints, typedRaw, true);
      if (!typedCheck.ok) {
        const dist = simpleEditDist(lettersOnly(typedNorm), lettersOnly(canonNorm));
        if (dist > 2) {
          return typedCheck;
        }
      }
    }
  }

  return { ok: true, reason: "" };
}

function matchUsedCanonical(canonical, usedCanonicals) {
  if (!canonical || !Array.isArray(usedCanonicals) || usedCanonicals.length === 0) {
    return null;
  }
  const cNorm = normCanonKey(canonical);
  const cJoined = normJoinedKey(canonical);
  const cNoArt = stripLeadingArticle(canonical);
  const cSyn = SYNONYM_GROUP_MAP.has(cJoined) ? SYNONYM_GROUP_MAP.get(cJoined) : -1;

  for (const item of usedCanonicals) {
    if (typeof item !== "string") continue;
    const u = item.trim();
    if (!u) continue;
    const uNorm = normCanonKey(u);
    if (uNorm === cNorm) return u;
    const uJoined = normJoinedKey(u);
    if (uJoined && uJoined === cJoined) return u;
    if (cNoArt && stripLeadingArticle(u) === cNoArt) return u;
    if (cSyn !== -1 && SYNONYM_GROUP_MAP.get(uJoined) === cSyn) return u;
  }
  return null;
}

async function sha256Hex(str) {
  const buf = await crypto.subtle.digest("SHA-256", textEncoder.encode(str));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function parseAiJson(aiRes) {
  if (!aiRes) return null;
  if (typeof aiRes === "object") {
    if (aiRes.response && typeof aiRes.response === "object" && !Array.isArray(aiRes.response)) {
      return aiRes.response;
    }
    if (typeof aiRes.ok === "boolean" || (typeof aiRes.prompt === "string" && aiRes.tiers)) {
      return aiRes;
    }
  }
  const rawText = typeof aiRes === "string"
    ? aiRes
    : (typeof aiRes?.response === "string"
        ? aiRes.response
        : (typeof aiRes?.choices?.[0]?.message?.content === "string"
            ? aiRes.choices[0].message.content
            : (typeof aiRes?.result?.response === "string"
                ? aiRes.result.response
                : "")));
  if (typeof rawText !== "string" || !rawText.trim()) return null;
  const cleaned = rawText
    .replace(/```(?:json)?/gi, "")
    .replace(/```/g, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;
  const slice = cleaned.slice(start, end + 1);
  const direct = safeParseJson(slice) || safeParseJson(slice.replace(/,\s*([}\]])/g, "$1"));
  if (direct) return direct;
  const flatMatch = cleaned.match(/\{[^{}]*\}/);
  if (flatMatch) {
    return safeParseJson(flatMatch[0]) || safeParseJson(flatMatch[0].replace(/,\s*([}\]])/g, "$1"));
  }
  return null;
}

function parseJudgeJson(aiRes) {
  return parseAiJson(aiRes);
}

function getBrainShard(env, hexHash) {
  if (!env || !env.ROOMS) return null;
  const firstChar = String(hexHash || "0")[0].toLowerCase();
  const shardChar = /^[0-9a-f]$/.test(firstChar) ? firstChar : "0";
  return env.ROOMS.get(env.ROOMS.idFromName("brain-" + shardChar));
}

function getPromptBrainStub(env) {
  if (!env || !env.ROOMS) return null;
  return env.ROOMS.get(env.ROOMS.idFromName("brain-prompts"));
}

async function handleJudge(request, env, ctx) {
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return jsonResponse({ ok: false, canonical: "", reason: "Invalid request", source: "shield" }, 200);
    }

    const { prompt, answer, usedCanonicals = [], sampleAnswers = [] } = body;
    if (typeof prompt !== "string" || typeof answer !== "string") {
      return jsonResponse({ ok: false, canonical: "", reason: "Invalid input", source: "shield" }, 200);
    }

    const trimmedPrompt = prompt.trim();
    const trimmedAnswer = answer.trim();
    if (trimmedPrompt.length < 3 || trimmedPrompt.length > 260) {
      return jsonResponse({ ok: false, canonical: "", reason: "Invalid prompt", source: "shield" }, 200);
    }
    if (trimmedAnswer.length < 2 || trimmedAnswer.length > 80) {
      return jsonResponse(
        {
          ok: false,
          canonical: "",
          reason: trimmedAnswer.length < 2 ? "Too short!" : "Too long!",
          source: "shield",
        },
        200
      );
    }

    // Step A: Deterministic Anti-Injection & Gibberish Shield (0 neurons)
    const shield = isPromptInjectionOrGibberish(trimmedAnswer);
    if (shield && shield.blocked) {
      return jsonResponse(
        { ok: false, canonical: "", reason: shield.reason, source: "shield" },
        200
      );
    }

    const usedList = [];
    const usedSeen = new Set();
    if (Array.isArray(usedCanonicals)) {
      for (const item of usedCanonicals) {
        if (typeof item !== "string") continue;
        const s = item.trim();
        if (s && s.length <= 60) {
          const key = s.toLowerCase();
          if (!usedSeen.has(key)) {
            usedSeen.add(key);
            usedList.push(s);
            if (usedList.length >= 25) break;
          }
        }
      }
    }

    const sampleList = [];
    if (Array.isArray(sampleAnswers)) {
      for (const item of sampleAnswers) {
        if (typeof item !== "string") continue;
        const s = item.trim();
        if (s && s.length <= 60 && !usedSeen.has(s.toLowerCase())) {
          sampleList.push(s);
          if (sampleList.length >= 6) break;
        }
      }
    }

    // Step B: v2 Hash
    const normPrompt = normalizeText(trimmedPrompt);
    const normAns = normalizeText(trimmedAnswer);
    const hexHash = await sha256Hex("v3|" + normPrompt + "|" + normAns);
    const cacheUrl = "https://judge-cache.local/v3/" + hexHash;
    const cacheReq = new Request(cacheUrl, { method: "GET" });
    const constraints = extractPromptConstraints(trimmedPrompt);

    // Step C: Check caches.default
    const cache = typeof caches !== "undefined" ? caches.default : null;
    if (cache) {
      const cached = await cache.match(cacheReq);
      if (cached) {
        const cachedData = safeParseJson(await cached.text());
        if (cachedData && typeof cachedData.ok === "boolean") {
          const mappedCanonical = cachedData.ok && cachedData.canonical
            ? (matchUsedCanonical(cachedData.canonical, usedList) || cachedData.canonical)
            : "";
          return new Response(
            JSON.stringify({
              ok: cachedData.ok,
              canonical: mappedCanonical,
              tier: cachedData.ok ? (JUDGE_TIERS.has(cachedData.tier) ? cachedData.tier : "rare") : "rare",
              corrected: cachedData.ok ? Boolean(cachedData.corrected) : false,
              reason: cachedData.ok ? "" : clampReason(cachedData.reason),
              source: "cache",
            }),
            {
              status: 200,
              headers: {
                "Content-Type": "application/json",
                "Cache-Control": "public, max-age=86400",
                ...CORS_HEADERS,
              },
            }
          );
        }
      }
    }

    // Step D: Check Global Hive-Mind Shard
    const brainStub = getBrainShard(env, hexHash);
    if (brainStub) {
      try {
        const brainRes = await brainStub.fetch(
          "https://brain.internal/_brain/get?k=" + encodeURIComponent(hexHash)
        );
        if (brainRes.ok) {
          const hit = await brainRes.json().catch(() => null);
          if (hit && hit.hit === true && typeof hit.ok === "boolean") {
            const basePayload = hit.ok
              ? {
                  ok: true,
                  canonical: hit.canonical || "",
                  tier: JUDGE_TIERS.has(hit.tier) ? hit.tier : "rare",
                  corrected: Boolean(hit.corrected),
                  reason: "",
                }
              : {
                  ok: false,
                  canonical: "",
                  tier: "rare",
                  corrected: false,
                  reason: clampReason(hit.reason),
                };

            if (cache) {
              const cacheResp = new Response(JSON.stringify(basePayload), {
                status: 200,
                headers: {
                  "Content-Type": "application/json",
                  "Cache-Control": "public, max-age=86400",
                },
              });
              const putP = cache.put(cacheReq, cacheResp).catch(() => {});
              if (ctx?.waitUntil) ctx.waitUntil(putP);
              else await putP;
            }

            const mappedCanonical = basePayload.ok
              ? (matchUsedCanonical(basePayload.canonical, usedList) || basePayload.canonical)
              : "";

            return new Response(
              JSON.stringify({
                ...basePayload,
                canonical: mappedCanonical,
                hits: hit.hits,
                source: "hivemind",
              }),
              {
                status: 200,
                headers: {
                  "Content-Type": "application/json",
                  "Cache-Control": "public, max-age=86400",
                  ...CORS_HEADERS,
                },
              }
            );
          }
        }
      } catch {
        // Non-fatal: fall through to AI Judge
      }
    }

    if (!env.AI) {
      return jsonResponse({ ok: false, canonical: "", reason: "", fallback: true, source: "fallback" }, 200);
    }

    // Step E: Call 70B Flagship AI Judge with fallback chain
    const constraintLines = formatConstraintLines(constraints);
    const userLines = [
      `Prompt: ${trimmedPrompt}`,
      `Player answer: ${trimmedAnswer}`,
    ];
    if (constraintLines.length > 0) {
      userLines.push(`HARD CONSTRAINTS:\n- ${constraintLines.join("\n- ")}`);
    }
    if (constraints.exactLetters !== null) {
      const typedAlpha = lettersOnly(trimmedAnswer);
      userLines.push(`EXACT FACT: "${trimmedAnswer}" has ${typedAlpha.length} letters (${typedAlpha.length === constraints.exactLetters ? "MATCHES" : "DOES NOT MATCH"} required ${constraints.exactLetters}).`);
    }
    if (usedList.length > 0) {
      userLines.push(`Already used: ${usedList.join(", ")}`);
    }
    if (sampleList.length > 0) {
      userLines.push(`Style examples (do NOT substitute unrelated answers): ${sampleList.join(", ")}`);
    }

    const messages = [
      { role: "system", content: JUDGE_SYSTEM_PROMPT },
      { role: "user", content: userLines.join("\n") },
    ];

    let parsed = null;
    let modelTag = "ai-70b";

    for (const model of JUDGE_MODELS) {
      try {
        const aiRes = await env.AI.run(model.id, {
          messages,
          temperature: 0,
          max_tokens: 120,
        });
        const candidate = parseJudgeJson(aiRes);
        if (candidate && typeof candidate === "object" && typeof candidate.ok === "boolean") {
          if (candidate.ok === true) {
            const cStr = typeof candidate.canonical === "string" ? candidate.canonical.trim() : "";
            if (!cStr || cStr.length > 60) {
              continue;
            }
          }
          parsed = candidate;
          modelTag = model.tag;
          break;
        }
      } catch {
        // Fall through to next model
      }
    }

    if (!parsed) {
      return jsonResponse({ ok: false, canonical: "", reason: "", fallback: true, source: "fallback" }, 200);
    }

    // Step F: Symbolic Verification + Persistence
    let basePayload;
    if (parsed.ok === true) {
      const rawCanonical = String(parsed.canonical).trim();
      const vCheck = verifyConstraints(constraints, trimmedAnswer, rawCanonical);
      if (!vCheck.ok) {
        basePayload = {
          ok: false,
          canonical: "",
          tier: "rare",
          corrected: false,
          reason: clampReason(vCheck.reason),
        };
      } else {
        const tier =
          typeof parsed.tier === "string" && JUDGE_TIERS.has(parsed.tier)
            ? parsed.tier
            : "rare";
        const sameJoined = normJoinedKey(trimmedAnswer) === normJoinedKey(rawCanonical);
        const corrected = sameJoined ? false : true;
        basePayload = {
          ok: true,
          canonical: rawCanonical,
          tier,
          corrected,
          reason: "",
        };
      }
    } else {
      let reasonStr = typeof parsed.reason === "string" ? parsed.reason.trim() : "";
      if (!reasonStr) {
        const cCheck = checkWithLeadingTheFallback(constraints, trimmedAnswer, true);
        if (!cCheck.ok && cCheck.reason) {
          reasonStr = cCheck.reason;
        }
      }
      basePayload = {
        ok: false,
        canonical: "",
        tier: "rare",
        corrected: false,
        reason: clampReason(reasonStr),
      };
    }

    const persistPromises = [];

    if (brainStub) {
      const putBrainP = brainStub
        .fetch("https://brain.internal/_brain/put", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            k: hexHash,
            prompt_norm: normPrompt,
            answer_norm: normAns,
            ok: basePayload.ok,
            canonical: basePayload.canonical,
            tier: basePayload.tier,
            corrected: basePayload.corrected,
            reason: basePayload.reason,
          }),
        })
        .catch(() => {});
      if (ctx?.waitUntil) ctx.waitUntil(putBrainP);
      persistPromises.push(putBrainP);
    }

    if (cache) {
      const cacheResp = new Response(JSON.stringify(basePayload), {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "public, max-age=86400",
        },
      });
      const putCacheP = cache.put(cacheReq, cacheResp).catch(() => {});
      if (ctx?.waitUntil) ctx.waitUntil(putCacheP);
      persistPromises.push(putCacheP);
    }

    if (persistPromises.length > 0) {
      await Promise.race([Promise.allSettled(persistPromises), sleep(BRAIN_WRITE_AWAIT_MS)]);
    }

    const finalCanonical = basePayload.ok
      ? (matchUsedCanonical(basePayload.canonical, usedList) || basePayload.canonical)
      : "";

    return new Response(
      JSON.stringify({
        ...basePayload,
        canonical: finalCanonical,
        source: modelTag,
      }),
      {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "public, max-age=86400",
          ...CORS_HEADERS,
        },
      }
    );
  } catch {
    return jsonResponse({ ok: false, canonical: "", reason: "", fallback: true, source: "fallback" }, 200);
  }
}

function normalizeFreshTiers(rawTiers) {
  let arrs = null;
  if (Array.isArray(rawTiers) && rawTiers.length === 5) {
    arrs = rawTiers;
  } else if (rawTiers && typeof rawTiers === "object") {
    arrs = [
      rawTiers.common,
      rawTiers.uncommon,
      rawTiers.rare,
      rawTiers.deep,
      rawTiers.mythic,
    ];
  }
  if (!arrs) return null;

  const seen = new Set();
  const clean = [[], [], [], [], []];
  let total = 0;

  for (let t = 0; t < 5; t++) {
    const src = Array.isArray(arrs[t]) ? arrs[t] : [];
    for (const item of src) {
      if (typeof item !== "string") continue;
      const s = item.trim().replace(/\s+/g, " ");
      if (s.length < 2 || s.length > 45) continue;
      const key = normJoinedKey(s);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      clean[t].push(s);
      total++;
    }
  }

  return total >= 10 ? clean : null;
}

async function handleFreshPrompt(request, env, ctx) {
  try {
    const body = (await request.json().catch(() => null)) || {};
    const rawPackInput = typeof body.pack === "string" ? body.pack.trim().toLowerCase() : "all";
    const requestedPack = VALID_PACKS.has(rawPackInput) ? rawPackInput : "all";
    const forceNew = Boolean(body.forceNew);

    const recentPrompts = [];
    const recentNormSet = new Set();
    if (Array.isArray(body.recentPrompts)) {
      for (const p of body.recentPrompts.slice(-20)) {
        if (typeof p !== "string") continue;
        const s = p.trim();
        if (s && s.length <= 200) {
          recentPrompts.push(s);
          const n = normalizeText(s);
          recentNormSet.add(n);
          recentNormSet.add(n.replace(/[.?!]+$/, ""));
        }
      }
    }

    const promptStub = getPromptBrainStub(env);

    // 35% chance to draw from Hive-Mind pool when !forceNew
    if (!forceNew && promptStub && Math.random() < 0.35) {
      try {
        const pickRes = await promptStub.fetch("https://brain.internal/_brain/prompt/pick", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pack: requestedPack, recentPrompts }),
        });
        if (pickRes.ok) {
          const picked = await pickRes.json().catch(() => null);
          if (
            picked &&
            picked.hit === true &&
            picked.promptObj &&
            typeof picked.promptObj.prompt === "string" &&
            Array.isArray(picked.promptObj.tiers)
          ) {
            return jsonResponse(
              {
                ok: true,
                id: picked.promptObj.id,
                pack: picked.promptObj.pack || (requestedPack === "all" ? "everyday" : requestedPack),
                prompt: picked.promptObj.prompt,
                tiers: picked.promptObj.tiers,
                source: "hivemind-prompt",
              },
              200
            );
          }
        }
      } catch {
        // Fall through to AI generation
      }
    }

    if (!env.AI) {
      return jsonResponse({ ok: false, error: "AI unavailable" }, 200);
    }

    const candidateSeeds = requestedPack === "all"
      ? FRESH_THEME_SEEDS
      : FRESH_THEME_SEEDS.filter((s) => s.pack === requestedPack);

    const modelsToTry = [
      FLAGSHIP_MODEL,
      "@cf/meta/llama-4-scout-17b-16e-instruct",
    ];

    let generated = null;
    const seedPool = candidateSeeds.length > 0 ? candidateSeeds : FRESH_THEME_SEEDS;
    const baseSeedIdx = Math.floor(Math.random() * seedPool.length);

    for (let attempt = 0; attempt < 2 && !generated; attempt++) {
      const seed = seedPool[(baseSeedIdx + attempt * 7) % seedPool.length];
      const nonce = Math.floor(Math.random() * 100000);
      const avoidSlice = recentPrompts.slice(-15);

      const userParts = [
        `Target pack: ${requestedPack === "all" ? seed.pack : requestedPack}`,
        `Creative inspiration angle (#${nonce}): ${seed.hint}`,
      ];
      if (avoidSlice.length > 0) {
        userParts.push(`Avoid repeating or closely paraphrasing these recent prompts:\n- ${avoidSlice.join("\n- ")}`);
      }
      userParts.push("Generate 1 fresh, super fun prompt + 15 starter answers across the 5 tiers as JSON now.");

      const modelId = modelsToTry[Math.min(attempt, modelsToTry.length - 1)];
      try {
        const aiRes = await env.AI.run(modelId, {
          messages: [
            { role: "system", content: FRESH_PROMPT_SYSTEM },
            { role: "user", content: userParts.join("\n") },
          ],
          temperature: 0.85,
          max_tokens: 450,
        });

        const parsed = parseAiJson(aiRes);
        if (!parsed || typeof parsed !== "object" || typeof parsed.prompt !== "string") {
          continue;
        }

        const promptText = parsed.prompt.trim().replace(/^["']+|["']+$/g, "").replace(/\s+/g, " ");
        if (promptText.length < 10 || promptText.length > 95) {
          continue;
        }

        const promptNorm = normalizeText(promptText);
        if (recentNormSet.has(promptNorm) || recentNormSet.has(promptNorm.replace(/[.?!]+$/, ""))) {
          continue;
        }

        const cleanTiers = normalizeFreshTiers(parsed.tiers);
        if (!cleanTiers) {
          continue;
        }

        const parsedPack = typeof parsed.pack === "string" ? parsed.pack.trim().toLowerCase() : "";
        const finalPack = requestedPack !== "all"
          ? requestedPack
          : (VALID_PACKS.has(parsedPack) ? parsedPack : seed.pack);

        const hex = await sha256Hex("prompt|" + promptNorm);
        const id = "ai_" + hex.slice(0, 10);

        generated = {
          id,
          pack: finalPack,
          prompt: promptText,
          prompt_norm: promptNorm,
          tiers: cleanTiers,
        };
      } catch {
        // Retry with fallback model
      }
    }

    if (generated) {
      if (promptStub) {
        const saveP = promptStub
          .fetch("https://brain.internal/_brain/prompt/save", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: generated.id,
              pack: generated.pack,
              prompt: generated.prompt,
              prompt_norm: generated.prompt_norm,
              tiers_json: JSON.stringify(generated.tiers),
              created_at: Date.now(),
            }),
          })
          .catch(() => {});
        if (ctx?.waitUntil) ctx.waitUntil(saveP);
        await Promise.race([saveP, sleep(BRAIN_WRITE_AWAIT_MS)]);
      }

      return jsonResponse(
        {
          ok: true,
          id: generated.id,
          pack: generated.pack,
          prompt: generated.prompt,
          tiers: generated.tiers,
          source: "ai-fresh",
        },
        200
      );
    }

    // Last-resort fallback to Hive-Mind pool if AI generation failed
    if (promptStub) {
      try {
        const pickRes = await promptStub.fetch("https://brain.internal/_brain/prompt/pick", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pack: requestedPack, recentPrompts }),
        });
        if (pickRes.ok) {
          const picked = await pickRes.json().catch(() => null);
          if (picked && picked.hit === true && picked.promptObj) {
            return jsonResponse(
              {
                ok: true,
                id: picked.promptObj.id,
                pack: picked.promptObj.pack,
                prompt: picked.promptObj.prompt,
                tiers: picked.promptObj.tiers,
                source: "hivemind-prompt",
              },
              200
            );
          }
        }
      } catch {
        // Ignore
      }
    }

    return jsonResponse({ ok: false, error: "Could not generate fresh prompt" }, 200);
  } catch {
    return jsonResponse({ ok: false, error: "Fresh prompt error" }, 200);
  }
}

async function handleBrainStats(env) {
  let learnedSample = 0;
  let totalHitsSample = 0;
  let freshPrompts = 0;

  if (env && env.ROOMS) {
    const shardNames = ["brain-0", "brain-1", "brain-2", "brain-3", "brain-prompts"];
    const results = await Promise.all(
      shardNames.map(async (name) => {
        try {
          const stub = env.ROOMS.get(env.ROOMS.idFromName(name));
          const res = await stub.fetch("https://brain.internal/_brain/stats");
          if (!res.ok) return null;
          return await res.json().catch(() => null);
        } catch {
          return null;
        }
      })
    );

    for (let i = 0; i < 4; i++) {
      const r = results[i];
      if (r) {
        learnedSample += Number(r.learned || 0);
        totalHitsSample += Number(r.totalHits || 0);
      }
    }
    if (results[4]) {
      freshPrompts = Number(results[4].freshPrompts || 0);
    }
  }

  return jsonResponse(
    {
      ok: true,
      engine: "neuro-pop-v2",
      model: "llama-3.3-70b-instruct-fp8-fast",
      learnedSample,
      totalHitsSample,
      freshPrompts,
    },
    200
  );
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
    },
  });
}

function safeParseJson(str) {
  if (typeof str !== "string" || !str) return null;
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return jsonResponse({ ok: true, service: "pixel-pop-relay" }, 200);
    }

    if (request.method === "POST" && url.pathname === "/api/judge") {
      return handleJudge(request, env, ctx);
    }

    if (request.method === "POST" && url.pathname === "/api/prompt/fresh") {
      return handleFreshPrompt(request, env, ctx);
    }

    if (request.method === "GET" && url.pathname === "/api/brain/stats") {
      return handleBrainStats(env);
    }

    if (request.method === "GET" && url.pathname === "/ws") {
      const room = (url.searchParams.get("room") || "").trim().toUpperCase();
      const role = (url.searchParams.get("role") || "").trim().toLowerCase();
      const pid = (url.searchParams.get("pid") || "").trim();

      if (!ROOM_CODE_RE.test(room)) {
        return jsonResponse({ ok: false, error: "Invalid room code" }, 400);
      }
      if (role !== "host" && role !== "guest") {
        return jsonResponse({ ok: false, error: "Invalid role" }, 400);
      }
      if (!PID_RE.test(pid)) {
        return jsonResponse({ ok: false, error: "Invalid pid" }, 400);
      }

      const id = env.ROOMS.idFromName("room-" + room);
      const stub = env.ROOMS.get(id);
      return stub.fetch(request);
    }

    return jsonResponse({ ok: false, error: "Not found" }, 404);
  },
};

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS room_meta (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          host_id TEXT,
          active INTEGER,
          state_json TEXT,
          updated_at INTEGER
        )`
      );
      this.ctx.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS pending_msgs (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          sender_id TEXT,
          payload TEXT,
          created_at INTEGER
        )`
      );
      this.ctx.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS learned_answers (
          k TEXT PRIMARY KEY,
          prompt_norm TEXT,
          answer_norm TEXT,
          ok INTEGER,
          canonical TEXT,
          tier TEXT,
          corrected INTEGER,
          reason TEXT,
          hits INTEGER DEFAULT 1,
          updated_at INTEGER
        )`
      );
      this.ctx.storage.sql.exec(
        `CREATE INDEX IF NOT EXISTS idx_learned_evict ON learned_answers (hits ASC, updated_at ASC)`
      );
      this.ctx.storage.sql.exec(
        `CREATE TABLE IF NOT EXISTS fresh_prompts (
          id TEXT PRIMARY KEY,
          pack TEXT,
          prompt TEXT,
          prompt_norm TEXT UNIQUE,
          tiers_json TEXT,
          created_at INTEGER,
          uses INTEGER DEFAULT 0
        )`
      );
      this.ctx.storage.sql.exec(
        `CREATE INDEX IF NOT EXISTS idx_fresh_pick ON fresh_prompts (pack, uses ASC, created_at ASC)`
      );
    });
    this.ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair("ping", "pong")
    );
  }

  async handleBrainRequest(request, url) {
    try {
      if (request.method === "GET" && url.pathname === "/_brain/get") {
        const k = (url.searchParams.get("k") || "").trim();
        if (!k || k.length > 128) {
          return jsonResponse({ hit: false }, 200);
        }
        const cutoff = Date.now() - BRAIN_TTL_MS;
        const rows = this.ctx.storage.sql
          .exec(
            `SELECT k, ok, canonical, tier, corrected, reason, hits, updated_at
             FROM learned_answers
             WHERE k = ? AND updated_at > ?
             LIMIT 1`,
            k,
            cutoff
          )
          .toArray();
        if (rows.length === 0) {
          return jsonResponse({ hit: false }, 200);
        }
        const row = rows[0];
        this.ctx.storage.sql.exec(
          "UPDATE learned_answers SET hits = COALESCE(hits, 0) + 1 WHERE k = ?",
          k
        );
        return jsonResponse(
          {
            hit: true,
            ok: !!row.ok,
            canonical: row.canonical || "",
            tier: row.tier || "rare",
            corrected: !!row.corrected,
            reason: row.reason || "",
            hits: Number(row.hits || 0) + 1,
          },
          200
        );
      }

      if (request.method === "POST" && url.pathname === "/_brain/put") {
        const body = await request.json().catch(() => null);
        if (!body || typeof body !== "object") {
          return jsonResponse({ ok: false }, 400);
        }
        const k = typeof body.k === "string" ? body.k.trim() : "";
        if (!k || k.length > 128 || typeof body.ok !== "boolean") {
          return jsonResponse({ ok: false }, 400);
        }
        const promptNorm = typeof body.prompt_norm === "string" ? body.prompt_norm.slice(0, 300) : "";
        const answerNorm = typeof body.answer_norm === "string" ? body.answer_norm.slice(0, 120) : "";
        const okInt = body.ok ? 1 : 0;
        const canonical = typeof body.canonical === "string" ? body.canonical.trim().slice(0, 80) : "";
        const tier = typeof body.tier === "string" && JUDGE_TIERS.has(body.tier) ? body.tier : "rare";
        const correctedInt = body.corrected ? 1 : 0;
        const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 64) : "";
        const now = Date.now();

        this.ctx.storage.sql.exec(
          `INSERT INTO learned_answers (k, prompt_norm, answer_norm, ok, canonical, tier, corrected, reason, hits, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
           ON CONFLICT(k) DO UPDATE SET
             prompt_norm = excluded.prompt_norm,
             answer_norm = excluded.answer_norm,
             ok = excluded.ok,
             canonical = excluded.canonical,
             tier = excluded.tier,
             corrected = excluded.corrected,
             reason = excluded.reason,
             hits = COALESCE(learned_answers.hits, 0) + 1,
             updated_at = excluded.updated_at`,
          k,
          promptNorm,
          answerNorm,
          okInt,
          canonical,
          tier,
          correctedInt,
          reason,
          now
        );

        const cntRows = this.ctx.storage.sql
          .exec("SELECT COUNT(*) AS cnt FROM learned_answers")
          .toArray();
        const cnt = cntRows.length > 0 ? Number(cntRows[0].cnt) : 0;
        if (cnt > BRAIN_MAX_LEARNED) {
          this.ctx.storage.sql.exec(
            `DELETE FROM learned_answers WHERE k IN (
               SELECT k FROM learned_answers ORDER BY hits ASC, updated_at ASC LIMIT ?
             )`,
            cnt - BRAIN_MAX_LEARNED
          );
        }

        return jsonResponse({ ok: true }, 200);
      }

      if (request.method === "GET" && url.pathname === "/_brain/stats") {
        const lRows = this.ctx.storage.sql
          .exec("SELECT COUNT(*) AS learned, COALESCE(SUM(hits), 0) AS totalHits FROM learned_answers")
          .toArray();
        const pRows = this.ctx.storage.sql
          .exec("SELECT COUNT(*) AS freshPrompts FROM fresh_prompts")
          .toArray();
        return jsonResponse(
          {
            learned: lRows.length > 0 ? Number(lRows[0].learned || 0) : 0,
            totalHits: lRows.length > 0 ? Number(lRows[0].totalHits || 0) : 0,
            freshPrompts: pRows.length > 0 ? Number(pRows[0].freshPrompts || 0) : 0,
          },
          200
        );
      }

      if (request.method === "POST" && url.pathname === "/_brain/prompt/save") {
        const body = await request.json().catch(() => null);
        if (!body || typeof body !== "object") {
          return jsonResponse({ ok: false }, 400);
        }
        const id = typeof body.id === "string" ? body.id.trim().slice(0, 64) : "";
        const promptText = typeof body.prompt === "string" ? body.prompt.trim().slice(0, 200) : "";
        const promptNorm = typeof body.prompt_norm === "string"
          ? body.prompt_norm.trim().slice(0, 200)
          : normalizeText(promptText);
        const tiersJson = typeof body.tiers_json === "string" ? body.tiers_json : "";
        if (!id || !promptText || !promptNorm || !tiersJson) {
          return jsonResponse({ ok: false }, 400);
        }
        const pack = typeof body.pack === "string" && VALID_PACKS.has(body.pack.trim().toLowerCase())
          ? body.pack.trim().toLowerCase()
          : "everyday";
        const createdAt = Number.isFinite(body.created_at) ? Math.floor(body.created_at) : Date.now();

        this.ctx.storage.sql.exec(
          `INSERT OR IGNORE INTO fresh_prompts (id, pack, prompt, prompt_norm, tiers_json, created_at, uses)
           VALUES (?, ?, ?, ?, ?, ?, 0)`,
          id,
          pack,
          promptText,
          promptNorm,
          tiersJson,
          createdAt
        );

        const cntRows = this.ctx.storage.sql
          .exec("SELECT COUNT(*) AS cnt FROM fresh_prompts")
          .toArray();
        const cnt = cntRows.length > 0 ? Number(cntRows[0].cnt) : 0;
        if (cnt > BRAIN_MAX_PROMPTS) {
          this.ctx.storage.sql.exec(
            `DELETE FROM fresh_prompts WHERE id IN (
               SELECT id FROM fresh_prompts ORDER BY uses ASC, created_at ASC LIMIT ?
             )`,
            cnt - BRAIN_MAX_PROMPTS
          );
        }

        return jsonResponse({ ok: true }, 200);
      }

      if (request.method === "POST" && url.pathname === "/_brain/prompt/pick") {
        const body = (await request.json().catch(() => null)) || {};
        const rawPack = typeof body.pack === "string" ? body.pack.trim().toLowerCase() : "all";
        const filterPack = VALID_PACKS.has(rawPack) ? rawPack : null;

        const recentSet = new Set();
        if (Array.isArray(body.recentPrompts)) {
          for (const p of body.recentPrompts) {
            if (typeof p !== "string") continue;
            const n = normalizeText(p);
            if (n) {
              recentSet.add(n);
              recentSet.add(n.replace(/[.?!]+$/, ""));
            }
          }
        }

        const rows = filterPack
          ? this.ctx.storage.sql
              .exec(
                `SELECT id, pack, prompt, prompt_norm, tiers_json, uses, created_at
                 FROM fresh_prompts
                 WHERE pack = ?
                 ORDER BY uses ASC, created_at DESC
                 LIMIT 60`,
                filterPack
              )
              .toArray()
          : this.ctx.storage.sql
              .exec(
                `SELECT id, pack, prompt, prompt_norm, tiers_json, uses, created_at
                 FROM fresh_prompts
                 ORDER BY uses ASC, created_at DESC
                 LIMIT 60`
              )
              .toArray();

        const candidates = [];
        for (const row of rows) {
          const pn = String(row.prompt_norm || "");
          if (recentSet.has(pn) || recentSet.has(pn.replace(/[.?!]+$/, ""))) continue;
          const tiers = safeParseJson(row.tiers_json);
          if (!Array.isArray(tiers) || tiers.length !== 5) continue;
          candidates.push({ row, tiers });
        }

        if (candidates.length === 0) {
          return jsonResponse({ hit: false }, 200);
        }

        const minUses = Number(candidates[0].row.uses || 0);
        const lowUsePool = candidates
          .filter((c) => Number(c.row.uses || 0) <= minUses + 1)
          .slice(0, 15);
        const pool = lowUsePool.length > 0 ? lowUsePool : candidates.slice(0, 15);
        const chosen = pool[Math.floor(Math.random() * pool.length)];

        this.ctx.storage.sql.exec(
          "UPDATE fresh_prompts SET uses = COALESCE(uses, 0) + 1 WHERE id = ?",
          chosen.row.id
        );

        return jsonResponse(
          {
            hit: true,
            promptObj: {
              id: chosen.row.id,
              pack: chosen.row.pack || "everyday",
              prompt: chosen.row.prompt,
              tiers: chosen.tiers,
            },
          },
          200
        );
      }

      return jsonResponse({ ok: false, error: "Not found" }, 404);
    } catch {
      return jsonResponse({ ok: false, error: "Brain internal error" }, 500);
    }
  }

  getMeta() {
    const rows = this.ctx.storage.sql
      .exec("SELECT id, host_id, active, state_json, updated_at FROM room_meta WHERE id = 1")
      .toArray();
    return rows.length > 0 ? rows[0] : null;
  }

  getOpenSockets() {
    return this.ctx.getWebSockets();
  }

  getSocketsByRole(role) {
    return this.getOpenSockets().filter((ws) => {
      const att = this.getAttachment(ws);
      return att && att.role === role;
    });
  }

  getAttachment(ws) {
    try {
      return ws.deserializeAttachment() || null;
    } catch {
      return null;
    }
  }

  safeSend(ws, obj) {
    try {
      ws.send(typeof obj === "string" ? obj : JSON.stringify(obj));
    } catch {
      // Ignore send errors on closing sockets
    }
  }

  safeClose(ws, code, reason) {
    try {
      ws.close(code, reason);
    } catch {
      // Ignore close errors on already-closed sockets
    }
  }

  closeStaleByPid(pid) {
    const closed = new Set();
    for (const old of this.getOpenSockets()) {
      const att = this.getAttachment(old);
      if (att && att.pid === pid) {
        closed.add(old);
        this.safeClose(old, 4000, "REPLACED");
      }
    }
    return closed;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/_brain/")) {
      return this.handleBrainRequest(request, url);
    }

    const upgradeHeader = request.headers.get("Upgrade") || "";
    if (upgradeHeader.toLowerCase() !== "websocket") {
      return jsonResponse({ ok: false, error: "Expected Upgrade: websocket" }, 426);
    }

    const room = (url.searchParams.get("room") || "").trim().toUpperCase();
    const role = (url.searchParams.get("role") || "").trim().toLowerCase();
    const pid = (url.searchParams.get("pid") || "").trim();

    if (!ROOM_CODE_RE.test(room) || (role !== "host" && role !== "guest") || !PID_RE.test(pid)) {
      return jsonResponse({ ok: false, error: "Invalid parameters" }, 400);
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const meta = this.getMeta();
    const now = Date.now();

    if (role === "host") {
      const metaFresh = meta && meta.active === 1 && (now - meta.updated_at) < ROOM_TTL_MS;
      const otherHost = metaFresh && meta.host_id !== pid;
      const hostRecentlyActive =
        Boolean(otherHost) &&
        (this.getSocketsByRole("host").length > 0 || (now - meta.updated_at) < HOST_GRACE_MS);

      if (otherHost && hostRecentlyActive) {
        this.ctx.acceptWebSocket(server);
        this.safeSend(server, {
          type: "ERROR",
          code: "ROOM_TAKEN",
          message: "Room code already in use",
        });
        this.safeClose(server, 4009, "ROOM_TAKEN");
        return new Response(null, { status: 101, webSocket: client });
      }

      this.closeStaleByPid(pid);

      const reconnected = Boolean(meta && meta.active === 1 && meta.host_id === pid);
      if (!reconnected) {
        this.ctx.storage.sql.exec("DELETE FROM pending_msgs");
      }

      this.ctx.storage.sql.exec(
        `INSERT INTO room_meta (id, host_id, active, state_json, updated_at)
         VALUES (1, ?, 1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           host_id = excluded.host_id,
           active = 1,
           state_json = excluded.state_json,
           updated_at = excluded.updated_at`,
        pid,
        reconnected ? meta.state_json : null,
        now
      );

      await this.ctx.storage.setAlarm(now + ROOM_TTL_MS);

      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ pid, role: "host", room });

      const state = reconnected ? safeParseJson(meta.state_json) : null;
      this.safeSend(server, {
        type: "ROOM_READY",
        room,
        pid,
        reconnected,
        state,
      });

      const pendingRows = this.ctx.storage.sql
        .exec("SELECT seq, sender_id, payload FROM pending_msgs ORDER BY seq ASC")
        .toArray();
      if (pendingRows.length > 0) {
        for (const row of pendingRows) {
          const parsed = safeParseJson(row.payload);
          if (parsed && typeof parsed === "object") {
            this.safeSend(server, {
              type: "CLIENT_MSG",
              from: row.sender_id,
              msg: parsed,
            });
          }
        }
        this.ctx.storage.sql.exec("DELETE FROM pending_msgs");
      }

      for (const guest of this.getSocketsByRole("guest")) {
        this.safeSend(guest, { type: "HOST_ONLINE" });
      }

      return new Response(null, { status: 101, webSocket: client });
    }

    // role === "guest"
    if (!meta || meta.active !== 1 || (now - meta.updated_at) > ROOM_TTL_MS) {
      this.ctx.acceptWebSocket(server);
      this.safeSend(server, {
        type: "ERROR",
        code: "NOT_FOUND",
        message: "Room " + room + " not found!",
      });
      this.safeClose(server, 4004, "NOT_FOUND");
      return new Response(null, { status: 101, webSocket: client });
    }

    const closed = this.closeStaleByPid(pid);
    const hostOnline = this.getSocketsByRole("host").some(
      (s) => s !== server && !closed.has(s) && (s.readyState === 1 || s.readyState === undefined)
    );

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ pid, role: "guest", room });
    await this.ctx.storage.setAlarm(now + ROOM_TTL_MS);

    const state = safeParseJson(meta.state_json);
    this.safeSend(server, {
      type: "JOINED_RELAY",
      room,
      pid,
      hostOnline,
      state,
    });

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== "string") return;
    if (raw === "ping") return;
    if (raw.length > MAX_MSG_BYTES) return;
    if (textEncoder.encode(raw).byteLength > MAX_MSG_BYTES) return;

    const msg = safeParseJson(raw);
    if (!msg || typeof msg !== "object" || Array.isArray(msg)) return;

    const att = this.getAttachment(ws);
    if (!att) return;

    const now = Date.now();

    if (att.role === "host") {
      if (msg.type === "STATE") {
        const stateJson = msg.state !== undefined ? JSON.stringify(msg.state) : null;
        this.ctx.storage.sql.exec(
          "UPDATE room_meta SET state_json = ?, updated_at = ? WHERE id = 1",
          stateJson,
          now
        );
        await this.ctx.storage.setAlarm(now + ROOM_TTL_MS);
        for (const guest of this.getSocketsByRole("guest")) {
          this.safeSend(guest, raw);
        }
      } else if (msg.type === "FX" || msg.type === "DANGER") {
        for (const guest of this.getSocketsByRole("guest")) {
          this.safeSend(guest, raw);
        }
      } else if (msg.type === "CLOSE_ROOM") {
        this.ctx.storage.sql.exec(
          "UPDATE room_meta SET active = 0, state_json = NULL, updated_at = ? WHERE id = 1",
          now
        );
        this.ctx.storage.sql.exec("DELETE FROM pending_msgs");
        for (const guest of this.getSocketsByRole("guest")) {
          this.safeSend(guest, { type: "HOST_LEFT" });
          this.safeClose(guest, 1000, "ROOM_CLOSED");
        }
        await this.ctx.storage.deleteAlarm();
      }
      return;
    }

    if (att.role === "guest") {
      const hosts = this.getSocketsByRole("host");
      if (hosts.length > 0) {
        const envelope = JSON.stringify({
          type: "CLIENT_MSG",
          from: att.pid,
          msg,
        });
        for (const host of hosts) {
          this.safeSend(host, envelope);
        }
      } else if (msg.type === "JOIN" || msg.type === "CHAR") {
        const countRows = this.ctx.storage.sql
          .exec("SELECT COUNT(*) AS cnt FROM pending_msgs")
          .toArray();
        const cnt = countRows.length > 0 ? Number(countRows[0].cnt) : 0;
        if (cnt >= MAX_PENDING_MSGS) {
          this.ctx.storage.sql.exec(
            "DELETE FROM pending_msgs WHERE seq IN (SELECT seq FROM pending_msgs ORDER BY seq ASC LIMIT ?)",
            cnt - MAX_PENDING_MSGS + 1
          );
        }
        this.ctx.storage.sql.exec(
          "INSERT INTO pending_msgs (sender_id, payload, created_at) VALUES (?, ?, ?)",
          att.pid,
          raw,
          now
        );
      }
    }
  }

  async webSocketClose(ws, code, reason) {
    const att = this.getAttachment(ws);
    if (!att) return;

    const replaced = this.getOpenSockets().some((s) => {
      if (s === ws) return false;
      const sAtt = this.getAttachment(s);
      return sAtt && sAtt.pid === att.pid;
    });
    if (replaced) return;

    if (att.role === "guest") {
      for (const host of this.getSocketsByRole("host")) {
        this.safeSend(host, { type: "PEER_LEFT", pid: att.pid });
      }
      return;
    }

    if (att.role === "host") {
      const meta = this.getMeta();
      if (meta && meta.active === 1) {
        for (const guest of this.getSocketsByRole("guest")) {
          this.safeSend(guest, { type: "HOST_RECONNECTING" });
        }
      }
    }
  }

  async webSocketError(ws) {
    await this.webSocketClose(ws, 1011, "error");
  }

  async alarm() {
    const meta = this.getMeta();
    const open = this.getOpenSockets();
    if (!meta) {
      for (const ws of open) {
        this.safeClose(ws, 1001, "ROOM_EXPIRED");
      }
      return;
    }

    const now = Date.now();

    if (
      open.length === 0 ||
      meta.active !== 1 ||
      (now - meta.updated_at) >= ALARM_EXPIRE_MS
    ) {
      this.ctx.storage.sql.exec("DELETE FROM room_meta");
      this.ctx.storage.sql.exec("DELETE FROM pending_msgs");
      for (const ws of open) {
        this.safeClose(ws, 1001, "ROOM_EXPIRED");
      }
      return;
    }

    await this.ctx.storage.setAlarm(now + ROOM_TTL_MS);
  }
}
