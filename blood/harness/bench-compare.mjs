#!/usr/bin/env node
/**
 * Comprehensive ABBA-Interleaved Benchmark & Resource Shootout:
 *   TypeScript `grab-bcv` (dist/index.js)
 *   vs Blood `0.0.19` 0-import WASM (`--opt 3`, `--opt z`, `wasm-opt -Oz`)
 *   vs Blood `0.0.19` Native ARM64 CLI (`--opt 3 --lto full`, `--opt z --lto full`)
 *
 * Works identically under both Node.js (V8) and Bun (JSC).
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { performance } from "node:perf_hooks";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as ts from "../../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const BLOOD_DIR = path.resolve(__dirname, "..");
const BUILD_DIR = path.join(BLOOD_DIR, "build");

const RUNTIME = typeof Bun !== "undefined" ? `Bun ${Bun.version} (JSC)` : `Node ${process.version} (V8)`;
const enc = new TextEncoder();
const dec = new TextDecoder();

function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function sizeStats(filePath) {
  const buf = fs.readFileSync(filePath);
  const gz = zlib.gzipSync(buf, { level: 9 });
  const br = zlib.brotliCompressSync(buf, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 },
  });
  return { raw: buf.length, gz: gz.length, br: br.length };
}

function combinedSizeStats(filePaths) {
  const buf = Buffer.concat(filePaths.map((p) => fs.readFileSync(p)));
  const gz = zlib.gzipSync(buf, { level: 9 });
  const br = zlib.brotliCompressSync(buf, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 },
  });
  return { raw: buf.length, gz: gz.length, br: br.length };
}

function loadWasmEngine(wasmPath) {
  const bytes = fs.readFileSync(wasmPath);
  const t0 = performance.now();
  const mod = new WebAssembly.Module(bytes);
  const inst = new WebAssembly.Instance(mod, {});
  const compileMs = performance.now() - t0;
  const ex = inst.exports;
  if (typeof ex.__wasm_call_ctors === "function") {
    ex.__wasm_call_ctors();
  }
  const imports = WebAssembly.Module.imports(mod).length;
  const alloc = (len) => ex.blood_alloc(len || 1, 8);
  const free = (ptr, len) => ex.blood_free(ptr, len || 1);

  return {
    name: path.basename(wasmPath),
    sizes: sizeStats(wasmPath),
    imports,
    compileMs,
    ex,
    alloc,
    free,
    memBytes: () => ex.memory.buffer.byteLength,
  };
}

// Reusable corpora (written to build/_corpus_*.txt for apples-to-apples native CLI timing)
const PARSE_CORPUS = [
  "JHN.3.16", "ROM.8.28-39", "1CO.13", "JHN.3.16-JHN.4.2", "GEN.1-50",
  "John 3:16", "John 3:16-18", "1 Corinthians 13:4-7", "Song of Solomon 1:3",
  "Philippians 4:19", "Romans 8:28", "Psalm 23:1-6", "Revelation 21:4",
  "Ps. 133.1", "I Thess. 3.10", "II Cor. 5.17", "Luke 24.30-31",
  "II John 12", "Jude 3", "Jud 5", "James 3.2ff.", "1John 3:16",
  "rom8:28", "ecc8", "Mark.11", "John 3:35-4:3", "JHN.3.35-4.3",
  "Philippians\u200B 4\uFF1A19", "1 John 4:7\u20138", "First John 4:7",
];

const FUZZY_CORPUS = [
  "Jhon 3:16", "Pslam 23:1", "Duet 6:4", "Genisis 1:1", "Romasn 8:28",
  "Mathew 5:3", "1 jhon 1:1", "2 jhon 1:2", "3 jhon 1:2", "I Jhon 4:7-8",
  "Second Corintians 5:17", "II Kngs 1:1", "II Tmothy 1:1", "I Kigs 1:1",
  "III Jhon 1:2", "Isaih 53:5", "revelaiton 21:4", "genessis 1:1",
  "First Kngs 3:5", "Second Kngs 2:1",
];

const FIND_MULTI_CORPUS = [
  "Read John 3:16 and Romans 8:28 this week.",
  "Read John 3:16\u201318,20,16-18; 1 John 4:7\uFF0C9 and Romans 8:28.",
  "(cf. Gen. 19.27, 22.3; Ex. 8.16, 9.13, 24.4; Josh. 3.1, 6.12, etc.)",
  "Check this out https://www.biblegateway.com/passage/?search=John%203%3A12&version=KJV and Romans 8:28",
  "as it is written (Ps. 133.1) and (II John 12) and (James 3.2ff.).",
  "John 3:16, 1 John 4:7; 2 Corinthians 5:17",
  "Please join 3 groups and I wrote like 10 notes about Python 3.12.",
  "Read 1st John 4:7 and II Corinthians 5:17 (Ecclus 4.2).",
  "https://www.route.bible/rev.6-7?v=BSB&mode=launcher",
  "Read https://www.bible.com/bible/1/JHN.3.16%2C18.KJV today.",
];

const SHARE_CORPUS = [
  "https://www.bible.com/bible/1/JHN.3.16.KJV",
  "https://www.biblegateway.com/passage/?search=John%203%3A12&version=KJV",
  "https://enduringword.com/bible-commentary/song-of-solomon-1/",
  "https://app.logos.com/bible/ROM.8.28",
  "https://app.logos.com/books/LLS%3A1.0.710/references/bible%2Besv.64.3.16",
  "https://wd.bible/en/bible/jhn.3.kjv#16-18",
  "https://example.com/blog/the-power-of-john-3-16-for-today",
  "https://route.bible/jhn.3.16",
  "https://www.route.bible/rev.6-7?v=BSB&mode=launcher",
  "logosres:bible+niv.61.3.16",
];

const AC_CORPUS = [
  "jo", "john 3", "john 3:", "john 3:1", "john 3:16-",
  "second cor 5:", "II Kngs 1:", "ps", "rom", "1",
  "s", "song", "2", "jhn.3.", "ecc8", "john 3:16-2",
];

const CONTEXT_CORPUS = [
  "GEN.1.1", "GEN.1.31", "PSA.23.1", "PSA.23.4", "PSA.119.105",
  "PRO.3.5", "ISA.53.5", "MAT.5.3", "LUK.6.20", "JHN.3.16",
  "JHN.14.6", "ACT.2.38", "ROM.8.28", "1CO.13.4", "PHP.4.13",
  "HEB.11.1", "REV.22.21",
];

function abbaMedian(fnA, fnB, rounds = 7) {
  // Warmup
  fnA();
  fnB();
  const timesA = [];
  const timesB = [];
  for (let r = 0; r < rounds; r++) {
    const orderAB = r % 2 === 0;
    if (orderAB) {
      const t0 = performance.now(); fnA(); timesA.push(performance.now() - t0);
      const t1 = performance.now(); fnB(); timesB.push(performance.now() - t1);
    } else {
      const t0 = performance.now(); fnB(); timesB.push(performance.now() - t0);
      const t1 = performance.now(); fnA(); timesA.push(performance.now() - t1);
    }
  }
  return { aMs: median(timesA), bMs: median(timesB) };
}

// Pre-build TS paragraph Map once (warm steady-state comparison!)
const tsParaEntries = [];
for (const code of ts.OSIS_BOOK_CODES) {
  const maxCh = ts.getChapterCount(code);
  for (let ch = 1; ch <= maxCh; ch++) {
    for (const e of ts.getParagraphData(code, ch)) {
      tsParaEntries.push({ book: code, chapter: ch, verse: e.v, paraStyle: e.s });
    }
  }
}
const tsAllParaStyles = ts.createParagraphStyles(tsParaEntries);

const wasmOpt3 = loadWasmEngine(path.join(BUILD_DIR, "grab_bcv.wasm"));
const wasmOptz = loadWasmEngine(path.join(BUILD_DIR, "grab_bcv_optz.wasm"));
const wasmOz = loadWasmEngine(path.join(BUILD_DIR, "grab_bcv_optz_oz.wasm"));

// Pre-allocated scratch buffers in WASM linear memory (steady-state engine usage)
function makeWasmRunner(w) {
  const inCap = 262144;
  const outCap = 524288;
  const inPtr = w.alloc(inCap);
  const outPtr = w.alloc(outCap);
  const emptyPtr = w.alloc(1);
  const baseBytes = enc.encode("https://route.bible");
  const basePtr = w.alloc(baseBytes.length);
  new Uint8Array(w.ex.memory.buffer, basePtr, baseBytes.length).set(baseBytes);

  function prepCorpusBytes(lines) {
    return lines.map((s) => enc.encode(s));
  }

  return {
    w,
    parsePerCall(encodedLines, iters) {
      let acc = 0;
      const fn = w.ex.gbcv_parse_passage_canonical;
      for (let it = 0; it < iters; it++) {
        for (let i = 0; i < encodedLines.length; i++) {
          const b = encodedLines[i];
          new Uint8Array(w.ex.memory.buffer, inPtr, b.length).set(b);
          const n = Number(fn(inPtr, b.length, outPtr, 64));
          if (n > 0) acc += n;
        }
      }
      return acc;
    },
    parseBatch(joinedBytes, iters) {
      new Uint8Array(w.ex.memory.buffer, inPtr, joinedBytes.length).set(joinedBytes);
      let acc = 0;
      const fn = w.ex.gbcv_batch_parse_canonical;
      for (let it = 0; it < iters; it++) {
        const n = Number(fn(inPtr, joinedBytes.length, outPtr, outCap));
        if (n > 0) acc += n;
      }
      return acc;
    },
    findMultiPerCall(encodedLines, iters) {
      let acc = 0;
      const fn = w.ex.gbcv_find_any_passage_json;
      for (let it = 0; it < iters; it++) {
        for (let i = 0; i < encodedLines.length; i++) {
          const b = encodedLines[i];
          new Uint8Array(w.ex.memory.buffer, inPtr, b.length).set(b);
          const n = Number(fn(inPtr, b.length, 1, outPtr, 4096));
          if (n > 0) acc += n;
        }
      }
      return acc;
    },
    findMultiBatch(joinedBytes, iters) {
      new Uint8Array(w.ex.memory.buffer, inPtr, joinedBytes.length).set(joinedBytes);
      let acc = 0;
      const fn = w.ex.gbcv_batch_find_multiple;
      for (let it = 0; it < iters; it++) {
        const n = Number(fn(inPtr, joinedBytes.length, outPtr, outCap));
        if (n > 0) acc += n;
      }
      return acc;
    },
    sharePerCall(encodedLines, iters) {
      let acc = 0;
      const fn = w.ex.gbcv_normalize_shared_passage_json;
      for (let it = 0; it < iters; it++) {
        for (let i = 0; i < encodedLines.length; i++) {
          const b = encodedLines[i];
          new Uint8Array(w.ex.memory.buffer, inPtr, b.length).set(b);
          const n = Number(fn(inPtr, b.length, emptyPtr, 0, emptyPtr, 0, basePtr, baseBytes.length, outPtr, 4096));
          if (n > 0) acc += n;
        }
      }
      return acc;
    },
    acPerCall(encodedLines, iters) {
      let acc = 0;
      const fn = w.ex.gbcv_autocomplete_json;
      for (let it = 0; it < iters; it++) {
        for (let i = 0; i < encodedLines.length; i++) {
          const b = encodedLines[i];
          new Uint8Array(w.ex.memory.buffer, inPtr, b.length).set(b);
          const n = Number(fn(inPtr, b.length, 8, outPtr, 4096));
          if (n > 0) acc += n;
        }
      }
      return acc;
    },
    acBatch(joinedBytes, iters) {
      new Uint8Array(w.ex.memory.buffer, inPtr, joinedBytes.length).set(joinedBytes);
      let acc = 0;
      const fn = w.ex.gbcv_batch_autocomplete;
      for (let it = 0; it < iters; it++) {
        const n = Number(fn(inPtr, joinedBytes.length, 8, outPtr, outCap));
        if (n > 0) acc += n;
      }
      return acc;
    },
    contextPerCall(encodedLines, iters) {
      let acc = 0;
      const fn = w.ex.gbcv_get_verse_context_json;
      for (let it = 0; it < iters; it++) {
        for (let i = 0; i < encodedLines.length; i++) {
          const b = encodedLines[i];
          new Uint8Array(w.ex.memory.buffer, inPtr, b.length).set(b);
          const n = Number(fn(inPtr, b.length, 1, 3, 3, 1, 0, 2, outPtr, 4096));
          if (n > 0) acc += n;
        }
      }
      return acc;
    },
    prepCorpusBytes,
  };
}

const r3 = makeWasmRunner(wasmOpt3);
const rz = makeWasmRunner(wasmOptz);

// Write corpus files for Native ARM64 CLI self-timed benchmark
const nativeBin = path.join(BUILD_DIR, "grab_bcv");
const runNativeBench = (mode, lines, iters) => {
  const tmpFile = path.join(BUILD_DIR, `_corpus_${mode}.txt`);
  fs.writeFileSync(tmpFile, lines.join("\n") + "\n");
  const samples = [];
  for (let r = 0; r < 5; r++) {
    const out = execFileSync(nativeBin, ["bench", mode, tmpFile, String(iters)], { encoding: "utf8" });
    samples.push(JSON.parse(out).elapsedNs / 1e6);
  }
  fs.unlinkSync(tmpFile);
  return median(samples);
};

// Build repeated buffers for batch WASM (~1000 lines per call so batch mimics bulk document processing)
function repeatLines(lines, repeatCount) {
  const arr = [];
  for (let i = 0; i < repeatCount; i++) arr.push(...lines);
  return enc.encode(arr.join("\n") + "\n");
}

const results = {
  runtime: RUNTIME,
  sizes: {
    ts_esm_full: combinedSizeStats([
      path.join(ROOT, "dist/index.js"),
      ...fs.readdirSync(path.join(ROOT, "dist"))
        .filter((f) => f.startsWith("chunk-") && f.endsWith(".js"))
        .map((f) => path.join(ROOT, "dist", f)),
    ]),
    ts_cjs_full: sizeStats(path.join(ROOT, "dist/index.cjs")),
    ts_para_json: sizeStats(path.join(ROOT, "src/para-data.json")),
    blood_wasm_opt3: { ...wasmOpt3.sizes, imports: wasmOpt3.imports, compileMs: wasmOpt3.compileMs },
    blood_wasm_optz: { ...wasmOptz.sizes, imports: wasmOptz.imports, compileMs: wasmOptz.compileMs },
    blood_wasm_oz: { ...wasmOz.sizes, imports: wasmOz.imports, compileMs: wasmOz.compileMs },
    blood_native_opt3: sizeStats(path.join(BUILD_DIR, "grab_bcv")),
    blood_native_optz: sizeStats(path.join(BUILD_DIR, "grab_bcv_optz")),
    blood_staticlib: sizeStats(path.join(BUILD_DIR, "libgrab_bcv.a")),
  },
  workloads: [],
};

// W1: parsePassage mixed (30 refs x 2000 = 60,000 parses)
{
  const iters = 2000;
  const ops = PARSE_CORPUS.length * iters;
  const encLines = r3.prepCorpusBytes(PARSE_CORPUS);
  const batchBytes = repeatLines(PARSE_CORPUS, 50); // 1,500 lines/call x 40 = 60,000
  const tsFn = () => {
    let acc = 0;
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < PARSE_CORPUS.length; i++) {
        acc += ts.parsePassage(PARSE_CORPUS[i]).canonical.length;
      }
    }
    return acc;
  };
  const perCall = abbaMedian(tsFn, () => r3.parsePerCall(encLines, iters));
  const batch = abbaMedian(tsFn, () => r3.parseBatch(batchBytes, 40));
  const batchZ = abbaMedian(tsFn, () => rz.parseBatch(batchBytes, 40));
  const nativeMs = runNativeBench("parse", PARSE_CORPUS, iters);
  results.workloads.push({
    name: "parsePassage (mixed OSIS + natural + British + Unicode)",
    ops,
    tsMs: perCall.aMs,
    wasmPerCallMs: perCall.bMs,
    wasmBatchOpt3Ms: batch.bMs,
    wasmBatchOptzMs: batchZ.bMs,
    nativeOpt3Ms: nativeMs,
  });
}

// W2: parsePassage fuzzy typos (20 refs x 1000 = 20,000 fuzzy parses)
{
  const iters = 1000;
  const ops = FUZZY_CORPUS.length * iters;
  const encLines = r3.prepCorpusBytes(FUZZY_CORPUS);
  const batchBytes = repeatLines(FUZZY_CORPUS, 50); // 1,000 lines/call x 20 = 20,000
  const tsFn = () => {
    let acc = 0;
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < FUZZY_CORPUS.length; i++) {
        acc += ts.parsePassage(FUZZY_CORPUS[i]).canonical.length;
      }
    }
    return acc;
  };
  const perCall = abbaMedian(tsFn, () => r3.parsePerCall(encLines, iters));
  const batch = abbaMedian(tsFn, () => r3.parseBatch(batchBytes, 20));
  const batchZ = abbaMedian(tsFn, () => rz.parseBatch(batchBytes, 20));
  const nativeMs = runNativeBench("fuzzy", FUZZY_CORPUS, iters);
  results.workloads.push({
    name: "parsePassage (fuzzy Damerau-Levenshtein typos)",
    ops,
    tsMs: perCall.aMs,
    wasmPerCallMs: perCall.bMs,
    wasmBatchOpt3Ms: batch.bMs,
    wasmBatchOptzMs: batchZ.bMs,
    nativeOpt3Ms: nativeMs,
  });
}

// W3: findAnyPassage({ multiple: true }) on mixed prose + URLs + verse lists (10 docs x 500 = 5,000)
{
  const iters = 500;
  const ops = FIND_MULTI_CORPUS.length * iters;
  const encLines = r3.prepCorpusBytes(FIND_MULTI_CORPUS);
  const batchBytes = repeatLines(FIND_MULTI_CORPUS, 25); // 250 lines x 20 = 5,000
  const tsFn = () => {
    let acc = 0;
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < FIND_MULTI_CORPUS.length; i++) {
        acc += ts.findAnyPassage(FIND_MULTI_CORPUS[i], { multiple: true }).length;
      }
    }
    return acc;
  };
  const perCall = abbaMedian(tsFn, () => r3.findMultiPerCall(encLines, iters));
  const batch = abbaMedian(tsFn, () => r3.findMultiBatch(batchBytes, 20));
  const batchZ = abbaMedian(tsFn, () => rz.findMultiBatch(batchBytes, 20));
  const nativeMs = runNativeBench("find-all", FIND_MULTI_CORPUS, iters);
  results.workloads.push({
    name: "findAnyPassage({ multiple: true }) prose + URLs + lists",
    ops,
    tsMs: perCall.aMs,
    wasmPerCallMs: perCall.bMs,
    wasmBatchOpt3Ms: batch.bMs,
    wasmBatchOptzMs: batchZ.bMs,
    nativeOpt3Ms: nativeMs,
  });
}

// W4: normalizeSharedPassage (10 URLs x 500 = 5,000 share payloads)
{
  const iters = 500;
  const ops = SHARE_CORPUS.length * iters;
  const encLines = r3.prepCorpusBytes(SHARE_CORPUS);
  const tsFn = () => {
    let acc = 0;
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < SHARE_CORPUS.length; i++) {
        const np = ts.normalizeSharedPassage({ url: SHARE_CORPUS[i] }, { routeBaseUrl: "https://route.bible" });
        if (np) acc += np.routeUrl.length;
      }
    }
    return acc;
  };
  const perCall = abbaMedian(tsFn, () => r3.sharePerCall(encLines, iters));
  const perCallZ = abbaMedian(tsFn, () => rz.sharePerCall(encLines, iters));
  const nativeMs = runNativeBench("share", SHARE_CORPUS, iters);
  results.workloads.push({
    name: "normalizeSharedPassage (Bible.com/BG/Logos/EW/wd/slug)",
    ops,
    tsMs: perCall.aMs,
    wasmPerCallMs: perCall.bMs,
    wasmBatchOpt3Ms: null,
    wasmBatchOptzMs: perCallZ.bMs,
    nativeOpt3Ms: nativeMs,
  });
}

// W5: autocompletePassage (16 queries x 1000 = 16,000 autocomplete calls)
{
  const iters = 1000;
  const ops = AC_CORPUS.length * iters;
  const encLines = r3.prepCorpusBytes(AC_CORPUS);
  const batchBytes = repeatLines(AC_CORPUS, 50); // 800 x 20 = 16,000
  const tsFn = () => {
    let acc = 0;
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < AC_CORPUS.length; i++) {
        acc += ts.autocompletePassage(AC_CORPUS[i], { limit: 8 }).length;
      }
    }
    return acc;
  };
  const perCall = abbaMedian(tsFn, () => r3.acPerCall(encLines, iters));
  const batch = abbaMedian(tsFn, () => r3.acBatch(batchBytes, 20));
  const batchZ = abbaMedian(tsFn, () => rz.acBatch(batchBytes, 20));
  const nativeMs = runNativeBench("autocomplete", AC_CORPUS, iters);
  results.workloads.push({
    name: "autocompletePassage (books, chapters, verses, ranges)",
    ops,
    tsMs: perCall.aMs,
    wasmPerCallMs: perCall.bMs,
    wasmBatchOpt3Ms: batch.bMs,
    wasmBatchOptzMs: batchZ.bMs,
    nativeOpt3Ms: nativeMs,
  });
}

// W6: getVerseContext paragraph-aware (17 verses x 1000 = 17,000 expansions)
{
  const iters = 1000;
  const ops = CONTEXT_CORPUS.length * iters;
  const encLines = r3.prepCorpusBytes(CONTEXT_CORPUS);
  const tsFn = () => {
    let acc = 0;
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < CONTEXT_CORPUS.length; i++) {
        const p = ts.parsePassage(CONTEXT_CORPUS[i]);
        const c = ts.getVerseContext(p, { paragraphStyles: tsAllParaStyles });
        if (c) acc += c.totalVerses;
      }
    }
    return acc;
  };
  const perCall = abbaMedian(tsFn, () => r3.contextPerCall(encLines, iters));
  const nativeMs = runNativeBench("context", CONTEXT_CORPUS, iters);
  results.workloads.push({
    name: "parsePassage + getVerseContext (paragraph-aware)",
    ops,
    tsMs: perCall.aMs,
    wasmPerCallMs: perCall.bMs,
    wasmBatchOpt3Ms: null,
    wasmBatchOptzMs: null,
    nativeOpt3Ms: nativeMs,
  });
}

results.wasmPeakMemBytes = {
  opt3: wasmOpt3.memBytes(),
  optz: wasmOptz.memBytes(),
};

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(results, null, 2));
} else {
  console.log(`\n=== Runtime: ${results.runtime} ===`);
  console.log("WASM Peak Linear Memory:", {
    opt3: `${(results.wasmPeakMemBytes.opt3 / 1024).toFixed(0)} KB`,
    optz: `${(results.wasmPeakMemBytes.optz / 1024).toFixed(0)} KB`,
  });
  console.log("\nSizes:");
  for (const [k, v] of Object.entries(results.sizes)) {
    const extra = v.compileMs !== undefined ? ` (imports=${v.imports}, compile=${v.compileMs.toFixed(2)}ms)` : "";
    console.log(
      `  ${k.padEnd(20)} raw=${(v.raw / 1024).toFixed(1).padStart(7)} KB  gz=${(v.gz / 1024).toFixed(1).padStart(6)} KB  br=${(v.br / 1024).toFixed(1).padStart(6)} KB${extra}`
    );
  }
  console.log("\nWorkloads (median ms, speedup = TS / Blood):");
  for (const w of results.workloads) {
    const pcSpd = (w.tsMs / w.wasmPerCallMs).toFixed(2);
    const btStr = w.wasmBatchOpt3Ms != null ? `  wasm-batch=${w.wasmBatchOpt3Ms.toFixed(2)}ms (${(w.tsMs / w.wasmBatchOpt3Ms).toFixed(2)}x)` : "";
    const natSpd = (w.tsMs / w.nativeOpt3Ms).toFixed(2);
    console.log(
      `  ${w.name} (${w.ops.toLocaleString()} ops)\n` +
        `    TS=${w.tsMs.toFixed(2)}ms  wasm-1x=${w.wasmPerCallMs.toFixed(2)}ms (${pcSpd}x)${btStr}  native=${w.nativeOpt3Ms.toFixed(2)}ms (${natSpd}x)`
    );
  }
}
