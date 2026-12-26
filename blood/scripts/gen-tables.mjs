#!/usr/bin/env node
/**
 * Deterministically generates Blood static lookup tables from the live compiled
 * TypeScript grab-bcv package and src/para-data.json so there is zero manual drift.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as gbcv from "../../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const BLOOD_LIB_DIR = path.resolve(__dirname, "../lib");
const CHECK_ONLY = process.argv.includes("--check");

const CODES = [...gbcv.OSIS_BOOK_CODES];
const CODE_TO_IDX = new Map(CODES.map((c, i) => [c, i]));

const NUMBERED_PREFIXES = [
  "second",
  "first",
  "third",
  "1st",
  "2nd",
  "3rd",
  "iii",
  "ii",
  "1",
  "2",
  "3",
  "i",
];

function prefixId(key) {
  for (let i = 0; i < NUMBERED_PREFIXES.length; i++) {
    if (key.startsWith(NUMBERED_PREFIXES[i])) {
      return i + 1;
    }
  }
  return 0;
}

function charBucket(ch) {
  const c = ch.charCodeAt(0);
  if (c >= 48 && c <= 57) return c - 48; // '0'..'9' -> 0..9
  if (c >= 97 && c <= 122) return 10 + (c - 97); // 'a'..'z' -> 10..35
  throw new Error(`Unexpected leading byte: ${ch}`);
}

function toLookupKey(input) {
  return input.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function toSlug(value) {
  return value
    .toLowerCase()
    .replace(/['".,()]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function fmtStrArray(arr, perLine = 8) {
  const lines = [];
  for (let i = 0; i < arr.length; i += perLine) {
    lines.push("    " + arr.slice(i, i + perLine).map((s) => JSON.stringify(s)).join(", ") + ",");
  }
  return lines.join("\n");
}

function fmtNumArray(arr, suffix, perLine = 16) {
  const lines = [];
  for (let i = 0; i < arr.length; i += perLine) {
    lines.push("    " + arr.slice(i, i + perLine).map((n) => `${n}${suffix}`).join(", ") + ",");
  }
  return lines.join("\n");
}

// 1. Chapter offsets and verse counts
const chapterCounts = [];
const chapterOffsets = [0];
const verseCounts = [];
for (const code of CODES) {
  const chs = gbcv.getChapterCount(code);
  chapterCounts.push(chs);
  for (let ch = 1; ch <= chs; ch++) {
    const v = gbcv.getVerseCount(code, ch);
    if (v === null) throw new Error(`Missing verse count for ${code}.${ch}`);
    verseCounts.push(v);
  }
  chapterOffsets.push(verseCounts.length);
}

// 2. Sorted exact aliases
const aliasEntries = [...gbcv.BOOK_ALIAS_TO_OSIS.entries()]
  .map(([k, code]) => ({ key: k, book: CODE_TO_IDX.get(code) }))
  .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

const aliasBucketOffsets = new Array(37).fill(0);
for (let b = 0; b < 36; b++) {
  let start = aliasEntries.length;
  for (let i = 0; i < aliasEntries.length; i++) {
    if (charBucket(aliasEntries[i].key[0]) >= b) {
      start = i;
      break;
    }
  }
  aliasBucketOffsets[b] = start;
}
aliasBucketOffsets[36] = aliasEntries.length;

// 3. Sorted fuzzy aliases (len >= 4 && /[a-z]/), sorted by (first_byte bucket, key)
const fuzzyEntries = aliasEntries
  .filter((e) => e.key.length >= 4 && /[a-z]/.test(e.key))
  .map((e) => ({ ...e, pid: prefixId(e.key) }))
  .sort((a, b) => {
    const ba = charBucket(a.key[0]);
    const bb = charBucket(b.key[0]);
    if (ba !== bb) return ba - bb;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });

const fuzzyBucketOffsets = new Array(37).fill(0);
for (let b = 0; b < 36; b++) {
  let start = fuzzyEntries.length;
  for (let i = 0; i < fuzzyEntries.length; i++) {
    if (charBucket(fuzzyEntries[i].key[0]) >= b) {
      start = i;
      break;
    }
  }
  fuzzyBucketOffsets[b] = start;
}
fuzzyBucketOffsets[36] = fuzzyEntries.length;

// 4. Non-canonical (apocryphal/deuterocanonical) alias keys
const NON_CANON_BASES = [
  "ecclus", "ecclesiasticus", "sir", "sirach", "wis", "wisd", "wisdom", "wisdomofsolomon",
  "tob", "tobit", "jdt", "judith", "bar", "baruch", "macc", "maccabees", "esd", "esdras",
  "sus", "susanna", "bel", "belandthedragon", "prman", "prayerofmanasseh", "manasseh",
  "addesth", "songofthreechildren", "songofthethreeholychildren", "epjer", "letterofjeremiah",
];
const nonCanonKeys = [
  ...new Set(NON_CANON_BASES.flatMap((k) => [k, ...["1", "2", "3", "4"].map((n) => `${n}${k}`)])),
].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

// 5. Enduring Word slugs (sorted by slug for binary search)
const EW_OVERRIDES = { PSA: "psalm", SNG: "song-of-solomon" };
const ewEntries = CODES.map((code, idx) => ({
  slug: EW_OVERRIDES[code] ?? toSlug(gbcv.OSIS_BOOK_NAMES[code]),
  book: idx,
})).sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));

// 6. Book name keys for autocomplete
const bookNameKeys = CODES.map((c) => toLookupKey(gbcv.OSIS_BOOK_NAMES[c]));

// 7. Per-book alias spans (sorted by book, then key) for autocomplete
const aliasesByBook = [];
const bookAliasOffsets = [0];
for (let b = 0; b < 66; b++) {
  const keys = aliasEntries.filter((e) => e.book === b).map((e) => e.key);
  aliasesByBook.push(...keys);
  bookAliasOffsets.push(aliasesByBook.length);
}

// 8. Sorted OSIS codes -> index map for binary search
const osisSorted = CODES.map((code, idx) => ({ code, idx })).sort((a, b) =>
  a.code < b.code ? -1 : a.code > b.code ? 1 : 0
);

const bookTablesBlood = `/// Generated static book, verse-count, alias, fuzzy, apocrypha, and Enduring Word tables
/// for grab_bcv (66 Protestant books, 1,189 chapters, ${aliasEntries.length} aliases, ${fuzzyEntries.length} fuzzy entries).
/// Generated by blood/scripts/gen-tables.mjs — do not hand-edit.
namespace grab_bcv

pub type BookIdx = u8 where self < 66

pub const OSIS_BOOK_CODES: [str; 66] = [
${fmtStrArray(CODES, 11)}
]

pub const OSIS_BOOK_NAMES: [str; 66] = [
${fmtStrArray(CODES.map((c) => gbcv.OSIS_BOOK_NAMES[c]), 6)}
]

pub const BOOK_NAME_KEYS: [str; 66] = [
${fmtStrArray(bookNameKeys, 6)}
]

pub const BOOK_CHAPTER_COUNTS: [u8; 66] = [
${fmtNumArray(chapterCounts, "u8", 16)}
]

pub const BOOK_CHAPTER_OFFSETS: [u16; 67] = [
${fmtNumArray(chapterOffsets, "u16", 16)}
]

pub const CHAPTER_VERSE_COUNTS: [u8; ${verseCounts.length}] = [
${fmtNumArray(verseCounts, "u8", 20)}
]

pub const OSIS_SORTED_CODES: [str; 66] = [
${fmtStrArray(osisSorted.map((x) => x.code), 11)}
]

pub const OSIS_SORTED_BOOKS: [u8; 66] = [
${fmtNumArray(osisSorted.map((x) => x.idx), "u8", 22)}
]

pub const ALIAS_COUNT: u64 = ${aliasEntries.length}u64

pub const ALIAS_KEYS: [str; ${aliasEntries.length}] = [
${fmtStrArray(aliasEntries.map((e) => e.key), 8)}
]

pub const ALIAS_BOOKS: [u8; ${aliasEntries.length}] = [
${fmtNumArray(aliasEntries.map((e) => e.book), "u8", 24)}
]

pub const ALIAS_BUCKET_OFFSETS: [u16; 37] = [
${fmtNumArray(aliasBucketOffsets, "u16", 19)}
]

pub const BOOK_ALIAS_OFFSETS: [u16; 67] = [
${fmtNumArray(bookAliasOffsets, "u16", 16)}
]

pub const BOOK_ALIASES_BY_BOOK: [str; ${aliasesByBook.length}] = [
${fmtStrArray(aliasesByBook, 8)}
]

pub const FUZZY_KEYS: [str; ${fuzzyEntries.length}] = [
${fmtStrArray(fuzzyEntries.map((e) => e.key), 8)}
]

pub const FUZZY_BOOKS: [u8; ${fuzzyEntries.length}] = [
${fmtNumArray(fuzzyEntries.map((e) => e.book), "u8", 24)}
]

pub const FUZZY_PREFIX_IDS: [u8; ${fuzzyEntries.length}] = [
${fmtNumArray(fuzzyEntries.map((e) => e.pid), "u8", 24)}
]

pub const FUZZY_BUCKET_OFFSETS: [u16; 37] = [
${fmtNumArray(fuzzyBucketOffsets, "u16", 19)}
]

pub const NON_CANONICAL_KEYS: [str; ${nonCanonKeys.length}] = [
${fmtStrArray(nonCanonKeys, 6)}
]

pub const EW_SLUGS: [str; 66] = [
${fmtStrArray(ewEntries.map((e) => e.slug), 6)}
]

pub const EW_BOOKS: [u8; 66] = [
${fmtNumArray(ewEntries.map((e) => e.book), "u8", 22)}
]
`;

// 9. Compact paragraph data table from src/para-data.json
const paraRaw = JSON.parse(fs.readFileSync(path.join(ROOT, "src/para-data.json"), "utf8"));
const STYLE_LIST = ["d", "li1", "li2", "m", "q1", "q2"];
const STYLE_TO_ID = new Map(STYLE_LIST.map((s, i) => [s, i]));

const paraOffsets = [0];
const paraVerses = [];
const paraStyles = [];

for (const code of CODES) {
  const chs = gbcv.getChapterCount(code);
  for (let ch = 1; ch <= chs; ch++) {
    const entries = paraRaw[`${code}.${ch}`] ?? [];
    for (const e of entries) {
      const sid = STYLE_TO_ID.get(e.s);
      if (sid === undefined) throw new Error(`Unknown para style ${e.s}`);
      paraVerses.push(e.v);
      paraStyles.push(sid);
    }
    paraOffsets.push(paraVerses.length);
  }
}

const paraDataBlood = `/// Compact zero-copy paragraph metadata for all 66 books / 1,189 chapters (${paraVerses.length} entries).
/// Replaces the 278 KB JSON blob with 33.7 KB of flat O(1)-indexed static arrays.
/// Generated from src/para-data.json by blood/scripts/gen-tables.mjs — do not hand-edit.
namespace grab_bcv

pub const PARA_STYLE_NAMES: [str; 6] = ["d", "li1", "li2", "m", "q1", "q2"]

pub const PARA_CHAPTER_OFFSETS: [u16; ${paraOffsets.length}] = [
${fmtNumArray(paraOffsets, "u16", 20)}
]

pub const PARA_VERSES: [u8; ${paraVerses.length}] = [
${fmtNumArray(paraVerses, "u8", 24)}
]

pub const PARA_STYLES: [u8; ${paraStyles.length}] = [
${fmtNumArray(paraStyles, "u8", 24)}
]

@derive(Copy, Eq)
pub struct ParagraphEntry {
    pub verse: u8,
    pub style_id: u8,
}

pub fn has_paragraph_data(book_code: [u8], chapter: i64) -> bool {
    let .Some(book) = osis_code_to_book_bytes(book_code) else { return false }
    if chapter <= 0 { return false }
    let max_ch = BOOK_CHAPTER_COUNTS[book.to_u64()].to_i64()
    chapter <= max_ch
}

pub fn get_paragraph_range(book: BookIdx, chapter: u16) -> Option<(u64, u64)> {
    let b = book.to_u64()
    let max_ch = BOOK_CHAPTER_COUNTS[b].to_u16()
    if chapter == 0u16 || chapter > max_ch {
        return .None
    }
    let ch_idx = BOOK_CHAPTER_OFFSETS[b].to_u64() + (chapter - 1u16).to_u64()
    let start = PARA_CHAPTER_OFFSETS[ch_idx].to_u64()
    let end = PARA_CHAPTER_OFFSETS[ch_idx + 1].to_u64()
    .Some((start, end))
}

pub fn get_paragraph_data(book_code: [u8], chapter: i64) -> Vec<ParagraphEntry> {
    let out: Vec<ParagraphEntry> = []
    if chapter <= 0 || chapter > 200 { return out }
    let .Some(book) = osis_code_to_book_bytes(book_code) else { return out }
    let .Some(rng) = get_paragraph_range(book, chapter.to_u16()) else { return out }
    let i = rng.0
    while i < rng.1 {
        out.push(ParagraphEntry { verse: PARA_VERSES[i], style_id: PARA_STYLES[i] })
        i += 1
    }
    out
}

pub fn para_style_name(style_id: u8) -> str {
    if style_id < 6u8 { PARA_STYLE_NAMES[style_id.to_u64()] } else { "" }
}
`;

const bookTablesPath = path.join(BLOOD_LIB_DIR, "book_tables.blood");
const paraDataPath = path.join(BLOOD_LIB_DIR, "para_data.blood");

if (CHECK_ONLY) {
  let drifted = false;
  for (const [label, filePath, expected] of [
    ["blood/lib/book_tables.blood", bookTablesPath, bookTablesBlood],
    ["blood/lib/para_data.blood", paraDataPath, paraDataBlood],
  ]) {
    const actual = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
    if (actual !== expected) {
      console.error(`DRIFT DETECTED: ${label} does not match compiled TS / src/para-data.json.`);
      console.error("Run: node blood/scripts/gen-tables.mjs");
      drifted = true;
    }
  }
  if (drifted) {
    process.exit(1);
  }
  console.log(
    `ok: Blood tables match TS byte-for-byte (${aliasEntries.length} aliases, ${fuzzyEntries.length} fuzzy, ${nonCanonKeys.length} non-canon, ${paraVerses.length} para entries).`
  );
} else {
  fs.writeFileSync(bookTablesPath, bookTablesBlood);
  fs.writeFileSync(paraDataPath, paraDataBlood);
  console.log(
    `Generated blood/lib/book_tables.blood (${aliasEntries.length} aliases, ${fuzzyEntries.length} fuzzy, ${nonCanonKeys.length} non-canon) and blood/lib/para_data.blood (${paraVerses.length} entries across 1189 chapters).`
  );
}
