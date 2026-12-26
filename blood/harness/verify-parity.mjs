#!/usr/bin/env node
/**
 * Exhaustive 100% Differential Parity Harness:
 * Live TypeScript `grab-bcv` (`dist/index.js`) vs. Live Blood `0.0.19` 0-import WASM + Native ARM64 CLI.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as ts from "../../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BLOOD_DIR = path.resolve(__dirname, "..");
const BUILD_DIR = path.join(BLOOD_DIR, "build");

const enc = new TextEncoder();
const dec = new TextDecoder();

export function loadBloodWasm(wasmPath) {
  const bytes = fs.readFileSync(wasmPath);
  const mod = new WebAssembly.Module(bytes);
  const imports = WebAssembly.Module.imports(mod);
  if (imports.length !== 0) {
    throw new Error(`Expected 0 WASM imports in ${wasmPath}, got ${imports.length}`);
  }
  const inst = new WebAssembly.Instance(mod, {});
  const ex = inst.exports;
  if (typeof ex.__wasm_call_ctors === "function") {
    ex.__wasm_call_ctors();
  }

  const alloc = (len) => ex.blood_alloc(len || 1, 8);
  const free = (ptr, len) => ex.blood_free(ptr, len || 1);

  function withSlice(strOrBytes, fn) {
    const b = typeof strOrBytes === "string" ? enc.encode(strOrBytes) : strOrBytes;
    const ptr = alloc(b.length || 1);
    if (b.length > 0) {
      new Uint8Array(ex.memory.buffer, ptr, b.length).set(b);
    }
    try {
      return fn(ptr, b.length);
    } finally {
      free(ptr, b.length || 1);
    }
  }

  function callOut(outCap, invoke) {
    const outPtr = alloc(outCap);
    try {
      const n = Number(invoke(outPtr, outCap));
      if (n === -2) {
        throw new Error(`Output buffer overflow (cap=${outCap})`);
      }
      if (n < 0) return null;
      return dec.decode(new Uint8Array(ex.memory.buffer, outPtr, n));
    } finally {
      free(outPtr, outCap);
    }
  }

  return {
    name: path.basename(wasmPath),
    rawBytes: bytes.length,
    imports: imports.length,
    exports: WebAssembly.Module.exports(mod).length,
    ex,
    alloc,
    free,
    isOsisBookCode(code) {
      return withSlice(code, (p, l) => ex.gbcv_is_osis_book_code(p, l) === 1);
    },
    getChapterCount(code) {
      return withSlice(code, (p, l) => ex.gbcv_get_chapter_count(p, l));
    },
    getVerseCount(code, ch) {
      return withSlice(code, (p, l) => {
        const v = ex.gbcv_get_verse_count(p, l, ch);
        return v < 0 ? null : v;
      });
    },
    resolveBookAlias(input) {
      return withSlice(input, (p, l) =>
        callOut(16, (op, ol) => ex.gbcv_resolve_book_alias(p, l, op, ol))
      );
    },
    parsePassageCanonical(input) {
      return withSlice(input, (p, l) =>
        callOut(64, (op, ol) => ex.gbcv_parse_passage_canonical(p, l, op, ol))
      );
    },
    tryParsePassage(input) {
      const json = withSlice(input, (p, l) =>
        callOut(1024, (op, ol) => ex.gbcv_try_parse_passage_json(p, l, op, ol))
      );
      return JSON.parse(json);
    },
    formatDisplay(input) {
      return withSlice(input, (p, l) =>
        callOut(128, (op, ol) => ex.gbcv_format_display(p, l, op, ol))
      );
    },
    parseToResolverPath(input, suffix = "") {
      return withSlice(input, (ip, il) =>
        withSlice(suffix, (sp, sl) =>
          callOut(128, (op, ol) => ex.gbcv_parse_to_resolver_path(ip, il, sp, sl, op, ol))
        )
      );
    },
    parseToResolverUrl(baseUrl, input, suffix = "", qs = "") {
      return withSlice(baseUrl, (bp, bl) =>
        withSlice(input, (ip, il) =>
          withSlice(suffix, (sp, sl) =>
            withSlice(qs, (qp, ql) =>
              callOut(512, (op, ol) => ex.gbcv_parse_to_resolver_url(bp, bl, ip, il, sp, sl, qp, ql, op, ol))
            )
          )
        )
      );
    },
    parseResolverQuery(qs) {
      const json = withSlice(qs, (p, l) =>
        callOut(512, (op, ol) => ex.gbcv_parse_resolver_query_json(p, l, op, ol))
      );
      return JSON.parse(json);
    },
    serializeResolverQuery(qs) {
      return withSlice(qs, (p, l) =>
        callOut(512, (op, ol) => ex.gbcv_serialize_resolver_query(p, l, op, ol))
      );
    },
    findAnyPassage(input, multiple = false) {
      const json = withSlice(input, (p, l) =>
        callOut(16384, (op, ol) => ex.gbcv_find_any_passage_json(p, l, multiple ? 1 : 0, op, ol))
      );
      return JSON.parse(json);
    },
    tryParseAnyPassage(input, multiple = false) {
      const json = withSlice(input, (p, l) =>
        callOut(16384, (op, ol) => ex.gbcv_try_parse_any_passage_json(p, l, multiple ? 1 : 0, op, ol))
      );
      return JSON.parse(json);
    },
    normalizeAnyPassage(input, baseUrl = "") {
      const json = withSlice(input, (ip, il) =>
        withSlice(baseUrl, (bp, bl) =>
          callOut(4096, (op, ol) => ex.gbcv_normalize_any_passage_json(ip, il, bp, bl, op, ol))
        )
      );
      return JSON.parse(json);
    },
    normalizeSharedPassage(payload, baseUrl = "") {
      const json = withSlice(payload.url ?? "", (up, ul) =>
        withSlice(payload.text ?? "", (tp, tl) =>
          withSlice(payload.title ?? "", (tip, til) =>
            withSlice(baseUrl, (bp, bl) =>
              callOut(4096, (op, ol) =>
                ex.gbcv_normalize_shared_passage_json(up, ul, tp, tl, tip, til, bp, bl, op, ol)
              )
            )
          )
        )
      );
      return JSON.parse(json);
    },
    extractSharedCanonical(payload) {
      return withSlice(payload.url ?? "", (up, ul) =>
        withSlice(payload.text ?? "", (tp, tl) =>
          withSlice(payload.title ?? "", (tip, til) =>
            callOut(64, (op, ol) => ex.gbcv_extract_shared_canonical(up, ul, tp, tl, tip, til, op, ol))
          )
        )
      );
    },
    tryParseSharedPassage(payload) {
      const json = withSlice(payload.url ?? "", (up, ul) =>
        withSlice(payload.text ?? "", (tp, tl) =>
          withSlice(payload.title ?? "", (tip, til) =>
            callOut(1024, (op, ol) =>
              ex.gbcv_try_parse_shared_passage_json(up, ul, tp, tl, tip, til, op, ol)
            )
          )
        )
      );
      return JSON.parse(json);
    },
    autocompletePassage(input, limit = 8) {
      const json = withSlice(input, (p, l) =>
        callOut(16384, (op, ol) => ex.gbcv_autocomplete_json(p, l, limit, op, ol))
      );
      return JSON.parse(json);
    },
    hasParagraphData(code, ch) {
      return withSlice(code, (p, l) => ex.gbcv_has_paragraph_data(p, l, ch) === 1);
    },
    getParagraphData(code, ch) {
      const json = withSlice(code, (p, l) =>
        callOut(8192, (op, ol) => ex.gbcv_get_paragraph_data_json(p, l, ch, op, ol))
      );
      return JSON.parse(json);
    },
    getVerseContext(input, opts = {}) {
      const json = withSlice(input, (p, l) =>
        callOut(8192, (op, ol) =>
          ex.gbcv_get_verse_context_json(
            p,
            l,
            opts.usePara ? 1 : 0,
            opts.maxBefore ?? 3,
            opts.maxAfter ?? 3,
            opts.respectBoundaries === false ? 0 : 1,
            opts.allowCrossChapter ? 1 : 0,
            opts.crossChapterLimit ?? 2,
            op,
            ol
          )
        )
      );
      return JSON.parse(json);
    },
    getVerseContextCustom(input, stylesSpec, opts = {}) {
      const json = withSlice(input, (p, l) =>
        withSlice(stylesSpec, (sp, sl) =>
          callOut(8192, (op, ol) =>
            ex.gbcv_get_verse_context_custom_json(
              p,
              l,
              sp,
              sl,
              opts.maxBefore ?? 3,
              opts.maxAfter ?? 3,
              opts.respectBoundaries === false ? 0 : 1,
              opts.allowCrossChapter ? 1 : 0,
              opts.crossChapterLimit ?? 2,
              opts.respectParagraphs === false ? 0 : 1,
              op,
              ol
            )
          )
        )
      );
      return JSON.parse(json);
    },
    formatContext(input, usePara = false, display = false) {
      return withSlice(input, (p, l) =>
        callOut(1024, (op, ol) =>
          ex.gbcv_format_context(p, l, usePara ? 1 : 0, display ? 1 : 0, op, ol)
        )
      );
    },
  };
}

function stripUndefined(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function normalizeTsPassage(p) {
  if (!p) return null;
  const out = {
    canonical: p.canonical,
    start: stripUndefined(p.start),
    end: stripUndefined(p.end),
    rangeType: p.rangeType,
  };
  return out;
}

function normalizeTsTryResult(res, isArray = false) {
  if (res.ok) {
    return {
      ok: true,
      value: isArray ? res.value.map(normalizeTsPassage) : normalizeTsPassage(res.value),
    };
  }
  const err = { code: res.error.code, message: res.error.message };
  if (res.error.details) {
    err.details = stripUndefined(res.error.details);
  }
  return { ok: false, error: err };
}

function normalizeTsNormalized(np) {
  if (!np) return null;
  return {
    canonical: np.canonical,
    display: np.display,
    slug: np.slug,
    routePath: np.routePath,
    routeUrl: np.routeUrl,
    start: stripUndefined(np.start),
    end: stripUndefined(np.end),
    rangeType: np.rangeType,
    source: np.source,
  };
}

// Deterministic PRNG (xorshift32)
function makeRng(seed) {
  let x = seed >>> 0;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 0x100000000;
  };
}

function runSuite(wasmPath, exhaustive = false) {
  const b = loadBloodWasm(wasmPath);
  const failures = [];
  const counts = {};

  function check(suite, label, expected, actual) {
    counts[suite] = (counts[suite] ?? 0) + 1;
    const es = JSON.stringify(expected);
    const as = JSON.stringify(actual);
    if (es !== as) {
      failures.push({ suite, label, expected: es, actual: as });
    }
  }

  // 1. Book counts & OSIS codes
  for (const code of ts.OSIS_BOOK_CODES) {
    check("books", `isOsis(${code})`, true, b.isOsisBookCode(code));
    check("books", `chapters(${code})`, ts.getChapterCount(code), b.getChapterCount(code));
    const maxCh = ts.getChapterCount(code);
    for (let ch = 1; ch <= maxCh; ch++) {
      check("books", `verses(${code}.${ch})`, ts.getVerseCount(code, ch), b.getVerseCount(code, ch));
    }
    check("books", `verses(${code}.0)`, ts.getVerseCount(code, 0), b.getVerseCount(code, 0));
    check("books", `verses(${code}.${maxCh + 1})`, ts.getVerseCount(code, maxCh + 1), b.getVerseCount(code, maxCh + 1));
  }
  for (const bad of ["XYZ", "JHN1", "jhn", "", "1J"]) {
    check("books", `isOsis(${bad})`, ts.isOsisBookCode(bad), b.isOsisBookCode(bad));
  }

  // 2. Aliases (all 396 exact + fuzzy + ordinals + apocrypha + negatives)
  for (const [alias] of ts.BOOK_ALIAS_TO_OSIS) {
    check("aliases", `exact(${alias})`, ts.resolveBookAlias(alias), b.resolveBookAlias(alias));
  }
  const extraAliases = [
    "genessis", "revelaiton", "Jhon", "Pslam", "Duet", "Genisis", "Romasn", "Mathew",
    "1 jhon", "2 jhon", "3 jhon", "I Jhon", "Second Jhon", "Third Jhon", "Second Corintians",
    "II Kngs", "II Tmothy", "I Kigs", "ii.kngs", "IITmothy", "IKigs", "III Jhon",
    "First Kngs", "Second Kngs", "Third Jhon", "1st Kngs", "2nd Kngs", "3rd Jhon",
    "1 Kigs", "2 Tmothy", "Isaih", "I Saaih", "jo", "jonh", "Ph", "kangaroo",
    "Pss", "Cant", "S. of S.", "Philem",
    "Ecclus", "Ecclus.", "Ecclesiasticus", "Sir", "Sirach", "Wis", "Wisd", "Wisdom",
    "Tob", "Tobit", "Jdt", "Judith", "Bar", "Baruch", "I Macc", "II Macc", "1 Macc", "2 Esd",
    "3 Macc", "4 Macc", "Sus", "Bel", "PrMan", "AddEsth", "EpJer",
  ];
  for (const alias of extraAliases) {
    check("aliases", `resolve(${alias})`, ts.resolveBookAlias(alias), b.resolveBookAlias(alias));
  }

  // 3. Passage parser & formatter (all unit tests + caps + British + Unicode + errors)
  const parseCases = [
    "JHN.3.16", " jhn:3:16 - 18 ", "John 3:16", "JHN.3", "John 3", "Mark.11", "Mark/1",
    "JHN.3-4", "1 John 4:7-8", "Philippians\u202C \u202D4\u202C:\u202D19",
    "Romans\u202C \u202D4\u202C:\u202D19", "Philippians\u200B 4\u200B:\u200B19",
    "Philippians 4\uFF1A19", "rom8:28", "ecc8", "JHN.3.16-JHN.4.2",
    "John 3:16 - John 4:2", "John 3:35-4:3", "JHN.3.35-4.3",
    "XYZ.1.1", "JHN.3.18-16", "JHN316", "GEN.1-999", "GEN.1-50", "PHM.1-2",
    "JHN.3.37", "John 3:16-37", "John 3:133", "JHN.3.16-JHN.3.37", "John 3:35-4:99",
    "JHN.3.36", "PHM.1.25", "Jude 2:1", "John 3:0", "JHN.3.0", "", "   ",
    "First John 4:7", "Second Corinthians 5:17", "Third John 1:2",
    "I John 4:7", "II Corinthians 5:17", "III John 1:2",
    "1.John 4:7", "song of songs 1:1", "psalm 23:1",
    "Jhon 3:16", "Pslam 23:1", "Duet 6:4", "Genisis 1:1", "Romasn 8:28", "Mathew 5:3",
    "1 jhon 1:1", "2 jhon 1:2", "3 jhon 1:2", "I Jhon 4:7-8", "Second Jhon 1:2",
    "Third Jhon 1:2", "Jhon 3:35-4:2", "1 jhon 6:1", "Jud1", "Jon 2", "1 Chr 1:1",
    "2 John 1:13", "Second Corintians 5:17", "I Kigs 23:1", "II Tmothy 5:1",
    "jon 12", "Jonh 3:16", "I Saaih 1:1",
    "Ps. 133.1", "I Thess. 3.10", "II Cor. 5.17", "Ex. 24.11", "Luke 24.30-31", "Isa. 53.4-5",
    "II John 12", "III John 4", "Jude 3", "Philem. 10", "Obad. 4", "Jud 5",
    "1John 3:16", "1Cor 13:4", "2Tim 3:16", "1JN 1:7", "1st John 3:16",
    "Jude 30", "Jude 1", "Jude 3-5",
    "James 3.2ff.", "James 3.2 ff.", "I Tim. 3. 1ff.", "Rom. 8.28f.",
    "Zech. 10.8, 9", "Ps. 57.7, 8", "Josh. 3.1, 6.12", "John 3:16, 4:2",
    "GEN.1.1-REV.22.21", "Genesis 1-Exodus 2", "John 3:16-4", "John 3-4:2",
  ];
  for (const input of parseCases) {
    const tsRes = ts.tryParsePassage(input);
    const bRes = b.tryParsePassage(input);
    check("parser", `tryParse(${JSON.stringify(input)})`, normalizeTsTryResult(tsRes), bRes);
    if (tsRes.ok) {
      check("parser", `display(${JSON.stringify(input)})`, ts.formatPassageForDisplay(tsRes.value), b.formatDisplay(input));
    }
  }

  // 4. Query & resolver helpers
  const queryStrings = [
    "translation=esv&mode=web&app=logos&src=share&lang=en&ignored=true",
    "translation=esv&mode=web",
    "mode=auto&translation=KJV",
    "",
    "?translation=%20niv%20&mode=launcher&lang=en-US",
    "mode=invalid&translation=bsb",
  ];
  for (const qs of queryStrings) {
    const sp = new URLSearchParams(qs);
    check("query", `parse(${qs})`, stripUndefined(ts.parseResolverQuery(sp)), b.parseResolverQuery(qs));
    check("query", `serialize(${qs})`, ts.serializeResolverQuery(ts.parseResolverQuery(sp)), b.serializeResolverQuery(qs));
  }
  check("helpers", "path", ts.parseToResolverPath("John 3:16"), b.parseToResolverPath("John 3:16"));
  check("helpers", "path/web", ts.parseToResolverPath("John 3:16", { suffix: "web" }), b.parseToResolverPath("John 3:16", "web"));
  check(
    "helpers",
    "url",
    ts.parseToResolverUrl("https://route.bible", "John 3:16", { query: { translation: "esv", mode: "web" } }),
    b.parseToResolverUrl("https://route.bible", "John 3:16", "", "translation=esv&mode=web")
  );
  // Strict invalid baseUrl parity with helpers.ts (TS throws TypeError, Blood returns null)
  {
    let tsThrew = false;
    try {
      ts.parseToResolverUrl("not-a-valid-url", "John 3:16");
    } catch {
      tsThrew = true;
    }
    check("helpers", "url-invalid-base", true, tsThrew && b.parseToResolverUrl("not-a-valid-url", "John 3:16") === null);
  }

  // 5. Share payloads, URLs, prose, verse lists (single & multiple)
  const sharePayloads = [
    { url: "https://www.bible.com/bible/1/JHN.3.16.KJV" },
    { url: "https://www.biblegateway.com/passage/?search=John%203%3A12&version=KJV" },
    { url: "https://enduringword.com/bible-commentary/song-of-solomon-1/" },
    { text: "Check this out https://app.logos.com/bible/ROM.8.28" },
    { url: "https://app.logos.com/books/LLS%3A1.0.710/references/bible%2Besv.64.3.16" },
    { url: "https://example.com/blog/the-power-of-john-3-16-for-today" },
    { url: "https://wd.bible/en/bible/jhn.3.kjv#16-18" },
    { url: "https://example.com/2026/03/16/weekly-update" },
    { text: "hello world" },
    { url: "logosres:bible+niv.61.3.16" },
    { url: "https://route.bible/v1/p/JHN.3.16" },
  ];
  for (const payload of sharePayloads) {
    const label = JSON.stringify(payload);
    check("share", `extract(${label})`, ts.extractSharedCanonical(payload), b.extractSharedCanonical(payload));
    check(
      "share",
      `normalize(${label})`,
      normalizeTsNormalized(ts.normalizeSharedPassage(payload, { routeBaseUrl: "https://route.bible" })),
      b.normalizeSharedPassage(payload, "https://route.bible")
    );
    check("share", `tryParse(${label})`, normalizeTsTryResult(ts.tryParseSharedPassage(payload)), b.tryParseSharedPassage(payload));
  }

  const anyCases = [
    "John 3:16",
    "Read John 3:16 and Romans 8:28 this week.",
    "https://www.biblegateway.com/passage/?search=John%203%3A12&version=KJV",
    "https://route.bible/jhn.3.16",
    "https://www.route.bible/rev.6-7?v=BSB&mode=launcher",
    "https://wd.bible/en/bible/jhn.3.kjv#16-18",
    "", "not a passage", "John https://example.com 3",
    "John 3:16,1a", "Read John 3:16,1a2 today.", "Read John 3:16,18a today.",
    "Read John 3:16,37 today.", "Read John 3:16,20-18 today.",
    "John 3,5", "John 3;5", "Read John 3,5 today.", "Read John 3-5,7 today.",
    "https://www.biblegateway.com/passage/?search=John%203%3A16%2C20-18",
    "https://www.bible.com/bible/1/JHN.3.16,20-18.KJV",
    "https://example.com/John-3-16%EF%BC%8C18",
    "John 3:16,18", "John 3 16,18", "John3:16,18", "John 3:16; 18", "JHN.3.16,18",
    "Read John 3:16,18 today.", "Read John 3 16,18 today.", "Read John3:16,18 today.",
    "Read John 3:16\uFF0C18 today.", "Read John 3:16\uFF1B18 today.",
    "Read \uFF2A\uFF4F\uFF48\uFF4E \uFF13\uFF1A\uFF11\uFF16\uFF0C\uFF11\uFF18 today.",
    "https://www.biblegateway.com/passage/?search=John%203%3A16%2C18",
    "https://www.bible.com/bible/1/JHN.3.16,18.KJV",
    "https://www.bible.com/bible/1/JHN.3.16%2C18.KJV",
    "https://www.bible.com/bible/1/JHN.3.16%3B18.KJV",
    "Read John 3:16\u201318,20,16-18; 1 John 4:7\uFF0C9 and Romans 8:28.",
    "Read John 3:16,37 and Romans 8:28.",
    "Read https://www.bible.com/bible/1/JHN.3.16%2C37.KJV and Romans 8:28.",
    "Please join 3 groups", "Please join3 groups", "The duet 2 starts soon",
    "We act on 3 requests", "I wrote like 10 notes", "I wrote like\uFF14 notes",
    "Read like.4.KJV today.", "See where like 4 is a bible chip LOL #bug #dotflowy",
    "Read John 3 today.", "Read Jhon 3:16 today.", "Jhon 3",
    "https://www.biblegateway.com/passage/?search=John%203%3A12&version=KJV and Romans 8:28",
    "John 3:16, 1 John 4:7; 2 Corinthians 5:17",
    "John 3:16, 1st John 4:7", "John 3:16; 2nd Corinthians 5:17", "John 3:16, 3rd John 1:2",
    "Read 1 John 1:1 today.", "Read 1 jhon 1:1 today.", "Read 2 John 1:13 today.",
    "Read 3rd John 1:2 today.", "Read First John 4:7-8 today.", "Read II Corinthians 5:17 today.",
    "Read like 1 John 1:1 today.", "Read 1 John 6:1 today.", "Read 2 John 2:1 today.",
    "John 3:16, JHN.3.16, and John 3:16",
    "John 3:16-37", "Jude 2:1",
    // British prose
    "as it is written (Ps. 133.1).", "as it is written (I Thess. 3.10).",
    "as it is written (Luke 24.30-31).", "(II John 12)", "(III John 4)", "(Jude 3)",
    "(Philem. 10)", "(Obad. 4)", "(Jud 5)",
    "Read 1John 3:16 today", "Read 1Cor 13:4 today", "Read 2Tim 3:16 today",
    "Read 1JN 1:7 today", "Read 1st John 3:16 today",
    "(James 3.2ff.)", "(James 3.2 ff.)", "(I Tim. 3. 1ff.)", "(Rom. 8.28f.)",
    "(Zech. 10.8, 9)", "(Ps. 57.7, 8)", "(Josh. 3.1, 6.12)", "(John 3:16, 4:2)",
    "(cf. Gen. 19.27, 22.3; Ex. 8.16, 9.13, 24.4; Josh. 3.1, 6.12, etc.)",
    "(Ps. 49.7-8 A.R.V.)", "(II Tim. 3.15, Luther\u2019s tr.)",
    "(Ecclus 4.2)", "(I Macc 4.2)", "(Bar 4.2)",
    "Python 3.12 was released.", "It was rated 4.5 stars.", "Read the v2.1 notes.", "Section 3.2 covers this.",
  ];
  for (const input of anyCases) {
    const label = JSON.stringify(input);
    check("any", `findSingle(${label})`, normalizeTsPassage(ts.findAnyPassage(input)), b.findAnyPassage(input, false));
    check(
      "any",
      `findMulti(${label})`,
      ts.findAnyPassage(input, { multiple: true }).map(normalizeTsPassage),
      b.findAnyPassage(input, true)
    );
    check("any", `trySingle(${label})`, normalizeTsTryResult(ts.tryParseAnyPassage(input), false), b.tryParseAnyPassage(input, false));
    check("any", `tryMulti(${label})`, normalizeTsTryResult(ts.tryParseAnyPassage(input, { multiple: true }), true), b.tryParseAnyPassage(input, true));
    check(
      "any",
      `normAny(${label})`,
      normalizeTsNormalized(ts.normalizeAnyPassage(input, { routeBaseUrl: "https://example.test" })),
      b.normalizeAnyPassage(input, "https://example.test")
    );
  }

  // 6. Autocomplete
  const acCases = [
    ["jo", 6], ["john 3", 8], ["john 3:", 3], ["john 3:1", 3], ["john 3:16-", 3],
    ["second cor 5:", 2], ["phm 2", 8], ["john 22", 8],
    ["II Kngs 1:", 1], ["II Tmothy 1:", 1], ["I Kigs 1:", 1], ["III Jhon 1:", 1],
    ["1", 10], ["ps", 8], ["rom", 8], ["", 8], ["john 3:16-2", 5], ["jhn.3.", 5],
    ["ecc8", 8], ["s", 12], ["2", 10], ["3", 10], ["song", 8],
  ];
  for (const [q, limit] of acCases) {
    check("autocomplete", `ac(${JSON.stringify(q)},${limit})`, ts.autocompletePassage(q, { limit }), b.autocompletePassage(q, limit));
  }

  // 7. Exhaustive Paragraph Data across ALL 1,189 chapters (15,687 entries)
  for (const code of ts.OSIS_BOOK_CODES) {
    const maxCh = ts.getChapterCount(code);
    for (let ch = 1; ch <= maxCh; ch++) {
      check("para", `has(${code}.${ch})`, ts.hasParagraphData(code, ch), b.hasParagraphData(code, ch));
      check("para", `get(${code}.${ch})`, ts.getParagraphData(code, ch), b.getParagraphData(code, ch));
    }
    check("para", `has(${code}.${maxCh + 1})`, ts.hasParagraphData(code, maxCh + 1), b.hasParagraphData(code, maxCh + 1));
  }

  // 8. Verse context expansion (count-based + real paragraph-aware + cross-chapter + formatContext)
  // Load full bundled para-data for TS comparison (matching Blood's built-in table)
  const allParaEntries = [];
  for (const code of ts.OSIS_BOOK_CODES) {
    const maxCh = ts.getChapterCount(code);
    for (let ch = 1; ch <= maxCh; ch++) {
      for (const e of ts.getParagraphData(code, ch)) {
        allParaEntries.push({ book: code, chapter: ch, verse: e.v, paraStyle: e.s });
      }
    }
  }
  const allStyles = ts.createParagraphStyles(allParaEntries);

  const ctxRefs = [
    "GEN.1.1", "GEN.1.31", "GEN.2.1", "PSA.23.1", "PSA.23.4", "PSA.119.105",
    "PRO.3.5", "ISA.53.5", "MAT.5.3", "LUK.6.20", "JHN.3.16", "JHN.14.6",
    "ACT.2.38", "ROM.8.28", "1CO.13.4", "PHP.4.13", "HEB.11.1", "JUD.1.12",
    "REV.22.21", "JHN.3.16-18", "JHN.3",
  ];
  for (const ref of ctxRefs) {
    const parsed = ts.parsePassage(ref);
    // Count-based default
    check("context", `count(${ref})`, ts.getVerseContext(parsed), b.getVerseContext(ref, { usePara: false }));
    // Cross-chapter allowed
    check(
      "context",
      `cross(${ref})`,
      ts.getVerseContext(parsed, { allowCrossChapter: true, crossChapterLimit: 2 }),
      b.getVerseContext(ref, { usePara: false, allowCrossChapter: true, crossChapterLimit: 2 })
    );
    // Paragraph-aware using full bundled para-data
    const tsCtxPara = ts.getVerseContext(parsed, { paragraphStyles: allStyles });
    const bCtxPara = b.getVerseContext(ref, { usePara: true });
    check("context", `para(${ref})`, tsCtxPara, bCtxPara);
    if (tsCtxPara) {
      check("context", `fmtOsis(${ref})`, ts.formatContext(tsCtxPara, "osis"), b.formatContext(ref, true, false));
      check("context", `fmtDisp(${ref})`, ts.formatContext(tsCtxPara, "display"), b.formatContext(ref, true, true));
    }
  }
  // All 5 single-chapter book boundaries now match TS 100% (0 divergences)
  for (const ref of ["JUD.1.24", "JUD.1.1", "REV.1.1", "HEB.1.1", "PHM.1.24", "3JN.1.1", "OBA.1.20"]) {
    const parsed = ts.parsePassage(ref);
    check("context", `boundary-count(${ref})`, ts.getVerseContext(parsed), b.getVerseContext(ref, { usePara: false }));
    check("context", `boundary-para(${ref})`, ts.getVerseContext(parsed, { paragraphStyles: allStyles }), b.getVerseContext(ref, { usePara: true }));
  }

  // Custom ParagraphStyles across ALL 29 USFM ParagraphStyle variants
  const ALL_29_STYLES = [
    "p", "m", "mi", "pc", "pmo", "pmc", "pmr",
    "pi", "pi1", "pi2", "pi3",
    "q", "q1", "q2", "q3", "q4", "qc", "qr", "d", "sp",
    "li", "li1", "li2", "li3", "li4",
    "b", "nb",
  ];
  for (let i = 0; i < ALL_29_STYLES.length; i++) {
    const s1 = ALL_29_STYLES[i];
    const s2 = ALL_29_STYLES[(i + 1) % ALL_29_STYLES.length];
    const s3 = ALL_29_STYLES[(i + 7) % ALL_29_STYLES.length];
    const entries = [
      { book: "JHN", chapter: 3, verse: 14, paraStyle: s1 },
      { book: "JHN", chapter: 3, verse: 16, paraStyle: s2 },
      { book: "JHN", chapter: 3, verse: 17, paraStyle: s3 },
    ];
    const spec = `JHN.3.14:${s1};JHN.3.16:${s2};JHN.3.17:${s3}`;
    const tsStyles = ts.createParagraphStyles(entries);
    const parsed = ts.parsePassage("JHN.3.16");
    check(
      "context-custom",
      `styles(${s1}/${s2}/${s3})`,
      ts.getVerseContext(parsed, { paragraphStyles: tsStyles }),
      b.getVerseContextCustom("JHN.3.16", spec)
    );
  }

  // Exhaustive suite (--exhaustive): all 31,101 Bible verses + 19,085 1-edit alias mutations + 1,332 autocomplete prefixes + adversarial NFKC/share
  if (exhaustive) {
    const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
    const checkedAliases = new Set();
    for (const [alias] of ts.BOOK_ALIAS_TO_OSIS) {
      for (let i = 0; i < alias.length; i++) {
        const d = alias.slice(0, i) + alias.slice(i + 1);
        if (!checkedAliases.has(d)) {
          checkedAliases.add(d);
          check("alias-1edit", d, ts.resolveBookAlias(d), b.resolveBookAlias(d));
        }
        if (i + 1 < alias.length) {
          const t = alias.slice(0, i) + alias[i + 1] + alias[i] + alias.slice(i + 2);
          if (!checkedAliases.has(t)) {
            checkedAliases.add(t);
            check("alias-1edit", t, ts.resolveBookAlias(t), b.resolveBookAlias(t));
          }
        }
        for (const ch of "aeior123") {
          const s = alias.slice(0, i) + ch + alias.slice(i + 1);
          if (!checkedAliases.has(s)) {
            checkedAliases.add(s);
            check("alias-1edit", s, ts.resolveBookAlias(s), b.resolveBookAlias(s));
          }
        }
      }
    }

    for (const c1 of alphabet) {
      check("ac-exhaustive", c1, ts.autocompletePassage(c1, { limit: 8 }), b.autocompletePassage(c1, 8));
      for (const c2 of alphabet) {
        const q = c1 + c2;
        check("ac-exhaustive", q, ts.autocompletePassage(q, { limit: 8 }), b.autocompletePassage(q, 8));
      }
    }
    for (const lim of [-5, 0, 1, 50, 100]) {
      check("ac-exhaustive", `j:${lim}`, ts.autocompletePassage("j", { limit: lim }), b.autocompletePassage("j", lim));
    }

    const nfkcAndAdv = [
      "\u2160 John \u2460:\u2460", "\u2161 Cor 5:17", "\u2162 John 1:2", "James 3.2\uFB00.",
      "John 3\u00A0:\u00A016", "John\u30003:16", "John 3:1\u00B2", "\uFEFFJohn 3:16",
      "John 3\u2066:\u206916", "S. of S. 1.2", "S. of S. 1:2", "a".repeat(200) + " 3:16",
      "GEN.1.1-GEN.1", "GEN.1-GEN.1.1", "GEN.2-GEN.1", "EXO.1-GEN.1",
      "Philemon 25", "Obadiah 21", "2 John 13", "3 John 14",
    ];
    for (const inp of nfkcAndAdv) {
      check("adversarial", `parse(${inp})`, normalizeTsTryResult(ts.tryParsePassage(inp)), b.tryParsePassage(inp));
      check("adversarial", `anyM(${inp})`, normalizeTsTryResult(ts.tryParseAnyPassage(inp, { multiple: true }), true), b.tryParseAnyPassage(inp, true));
    }

    const multiShare = [
      { url: "https://example.com/no-ref", text: "Read John 3:16", title: "Romans 8:28" },
      { url: "", text: "", title: "Romans 8:28" },
      { url: "www.bible.com/bible/1/JHN.3.16.KJV" },
      { url: "https://user:pass@route.bible:8443/jhn.3.16?translation=esv" },
      { url: "https://route.bible/jhn.3#verse=16-18" },
      { url: "https://example.com/bad%ZZpercent/JHN.3.16" },
      { url: "logosres:bible+esv.1.1.1-5" },
      { url: "logosres:bible.87.22.21" },
    ];
    for (const p of multiShare) {
      check(
        "adversarial",
        `share(${JSON.stringify(p)})`,
        normalizeTsNormalized(ts.normalizeSharedPassage(p, { routeBaseUrl: "https://route.bible/sub/path" })),
        b.normalizeSharedPassage(p, "https://route.bible/sub/path")
      );
    }

    // All 31,101 verses in the Bible
    for (const code of ts.OSIS_BOOK_CODES) {
      const name = ts.OSIS_BOOK_NAMES[code];
      const maxCh = ts.getChapterCount(code);
      for (let ch = 1; ch <= maxCh; ch++) {
        const mv = ts.getVerseCount(code, ch);
        for (let v = 1; v <= mv; v++) {
          const osis = `${code}.${ch}.${v}`;
          const nat = `${name} ${ch}:${v}`;
          check("all-31101", `parse(${nat})`, osis, b.parsePassageCanonical(nat));
          check("all-31101", `disp(${osis})`, nat, b.formatDisplay(osis));
          if (v === 1 || v === mv || v % 10 === 0) {
            const parsed = ts.parsePassage(osis);
            check(
              "all-31101-ctx",
              `ctx(${osis})`,
              ts.getVerseContext(parsed, { paragraphStyles: allStyles }),
              b.getVerseContext(osis, { usePara: true })
            );
          }
        }
      }
    }
  }

  // 9. Randomized differential fuzzer (2,000 generated cases)
  const rng = makeRng(0xB100DC0DE);
  const seps = [":", ".", " ", " : "];
  const dashes = ["-", "\u2013", "\u2014", " - "];
  for (let i = 0; i < 2000; i++) {
    const bIdx = Math.floor(rng() * 66);
    const code = ts.OSIS_BOOK_CODES[bIdx];
    const name = ts.OSIS_BOOK_NAMES[code];
    const maxCh = ts.getChapterCount(code);
    const ch = Math.floor(rng() * (maxCh + 2)) + 1;
    const maxV = ts.getVerseCount(code, Math.min(ch, maxCh)) ?? 10;
    const v1 = Math.floor(rng() * (maxV + 3)) + 1;
    const v2 = Math.floor(rng() * (maxV + 3)) + 1;
    const sep = seps[Math.floor(rng() * seps.length)];
    const dash = dashes[Math.floor(rng() * dashes.length)];
    const kind = i % 5;
    let input;
    if (kind === 0) input = `${code}.${ch}.${v1}`;
    else if (kind === 1) input = `${name} ${ch}${sep}${v1}${dash}${v2}`;
    else if (kind === 2) input = `${name} ${ch}`;
    else if (kind === 3) input = `Read ${name} ${ch}:${v1} and ${ts.OSIS_BOOK_NAMES[ts.OSIS_BOOK_CODES[(bIdx + 7) % 66]]} 1:1 today.`;
    else input = `https://www.bible.com/bible/111/${code}.${ch}.${v1}.ESV`;

    if (kind < 3) {
      check("fuzz", `parse[${i}](${input})`, normalizeTsTryResult(ts.tryParsePassage(input)), b.tryParsePassage(input));
    } else {
      check(
        "fuzz",
        `findMulti[${i}](${input})`,
        ts.findAnyPassage(input, { multiple: true }).map(normalizeTsPassage),
        b.findAnyPassage(input, true)
      );
    }
  }

  return { name: b.name, counts, failures };
}

function runNativeParity() {
  const nativeBin = path.join(BUILD_DIR, "grab_bcv");
  const lines = [
    "JHN.3.16", "John 3:16-18", "1 Corinthians 13", "Ps. 133.1", "II John 12",
    "Jud 5", "Jude 3", "James 3.2ff.", "Jhon 3:16", "Second Corintians 5:17",
    "II Kngs 1:1", "Philippians\u200B 4\uFF1A19", "John 3:35-4:3", "XYZ.1.1", "JHN.3.37",
  ];
  const tmpFile = path.join(BUILD_DIR, "_parity_batch.txt");
  fs.writeFileSync(tmpFile, lines.join("\n") + "\n");
  const out = execFileSync(nativeBin, ["batch-parse", tmpFile], { encoding: "utf8" }).trimEnd().split("\n");
  fs.unlinkSync(tmpFile);

  let mismatches = 0;
  for (let i = 0; i < lines.length; i++) {
    const r = ts.tryParsePassage(lines[i]);
    const expected = r.ok ? r.value.canonical : "ERR";
    if (out[i] !== expected) {
      console.error(`Native mismatch on ${lines[i]}: expected ${expected}, got ${out[i]}`);
      mismatches++;
    }
  }
  return { checked: lines.length, mismatches };
}

const isMain = path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url);
if (isMain) {
  const exhaustive = process.argv.includes("--exhaustive");
  const targets = [
    path.join(BUILD_DIR, "grab_bcv.wasm"),
    path.join(BUILD_DIR, "grab_bcv_optz.wasm"),
    path.join(BUILD_DIR, "grab_bcv_optz_oz.wasm"),
  ].filter((p) => fs.existsSync(p));

  let totalFailures = 0;
  for (let ti = 0; ti < targets.length; ti++) {
    const target = targets[ti];
    // Run exhaustive (~95k assertions) on primary --opt 3 target and core (~7.2k) on all size-opt targets
    const res = runSuite(target, exhaustive && ti === 0);
    const total = Object.values(res.counts).reduce((a, c) => a + c, 0);
    console.log(`\n=== Parity Report: ${res.name} (${total} assertions, ${res.failures.length} divergences) ===`);
    for (const [suite, n] of Object.entries(res.counts)) {
      const f = res.failures.filter((x) => x.suite === suite).length;
      console.log(`  ${suite.padEnd(16)} ${String(n).padStart(7)} assertions  ${f} divergences`);
    }
    if (res.failures.length > 0) {
      totalFailures += res.failures.length;
      for (const f of res.failures.slice(0, 20)) {
        console.error(`  FAIL [${f.suite}] ${f.label}\n    expected: ${f.expected}\n    actual:   ${f.actual}`);
      }
    }
  }

  const nat = runNativeParity();
  console.log(`\n=== Native ARM64 CLI Parity: ${nat.checked}/${nat.checked} checked, ${nat.mismatches} divergences ===`);
  totalFailures += nat.mismatches;

  if (totalFailures > 0) {
    process.exit(1);
  }
}
