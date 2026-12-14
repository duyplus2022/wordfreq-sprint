// Fastest Top-10 Word Frequency Sprint in Node.
//
// Reads the single /input/<id>.in file (ASCII text: lowercase a-z words
// separated by spaces, tabs, LFs and CRs) and writes the ten most frequent
// words to /output/<id>.out as "<word> <count>", highest count first, ties
// in ascending byte order (a word that begins another comes first).
//
// Strategy for least CPU:
//   - read the whole file once as a Buffer and scan bytes directly;
//   - words of 1..3 letters are counted in a direct-indexed table
//     (26 + 26^2 + 26^3 slots), with no hashing at all;
//   - longer words go into a custom open-addressing hash table over typed
//     arrays, keyed by (hash, length) with a full byte comparison on every
//     probe candidate, so hash collisions can never merge distinct words;
//   - store only (start, length, count) per distinct word — no string is
//     allocated per occurrence;
//   - rank by a count threshold plus bounded heaps, sorting only the
//     final ten.

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

const inName = readdirSync(inputDir).find((n) => n.endsWith('.in'));
if (!inName) process.exit(0);
const outName = inName.slice(0, -3) + '.out';

const buf: Buffer = readFileSync(inputDir + '/' + inName);
const n = buf.length;

// ---- hash table over typed arrays -----------------------------------------
// Capacity: power of two, sized from the input length, grown at 70% load.
let cap = 1024;
while (cap < n / 6 && cap < 1 << 20) cap <<= 1;
let mask = cap - 1;
let table = new Int32Array(cap); // entry index + 1, 0 = empty slot
let eStart = new Int32Array(cap);
let eLen = new Int32Array(cap);
let eCount = new Int32Array(cap);
let eHash = new Uint32Array(cap);
let entries = 0;

function grow(): void {
  const ncap = cap << 1;
  const ntable = new Int32Array(ncap);
  const nmask = ncap - 1;
  const nStart = new Int32Array(ncap);
  const nLen = new Int32Array(ncap);
  const nCount = new Int32Array(ncap);
  const nHash = new Uint32Array(ncap);
  for (let e = 0; e < entries; e++) {
    let slot = eHash[e] & nmask;
    while (ntable[slot] !== 0) slot = (slot + 1) & nmask;
    ntable[slot] = e + 1;
    nStart[e] = eStart[e];
    nLen[e] = eLen[e];
    nCount[e] = eCount[e];
    nHash[e] = eHash[e];
  }
  cap = ncap;
  mask = nmask;
  table = ntable;
  eStart = nStart;
  eLen = nLen;
  eCount = nCount;
  eHash = nHash;
}

// FNV-1a 32-bit with a murmur3 fmix32 avalanche finalizer.
function hashWord(start: number, len: number): number {
  let h = 0x811c9dc5;
  const end = start + len;
  for (let i = start; i < end; i++) {
    h ^= buf[i];
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

function countWord(start: number, len: number): void {
  const h = hashWord(start, len);
  let slot = h & mask;
  for (;;) {
    const v = table[slot];
    if (v === 0) {
      if (entries + 1 > (cap * 7) / 10) {
        grow();
        slot = h & mask;
        continue;
      }
      const e = entries++;
      table[slot] = e + 1;
      eStart[e] = start;
      eLen[e] = len;
      eCount[e] = 1;
      eHash[e] = h;
      return;
    }
    const e = v - 1;
    if (eHash[e] === h && eLen[e] === len) {
      const s2 = eStart[e];
      let same = true;
      for (let i = 0; i < len; i++) {
        if (buf[start + i] !== buf[s2 + i]) {
          same = false;
          break;
        }
      }
      if (same) {
        eCount[e]++;
        return;
      }
    }
    slot = (slot + 1) & mask;
  }
}

// ---- direct table for words of 1..3 letters -------------------------------
// 26 + 26^2 + 26^3 = 18278 slots; short words (the bulk of prose-like and
// short-word tests) are counted by direct indexing, with no hashing at all.
// dStart keeps the first occurrence offset so ranking can compare bytes.
const dCount = new Int32Array(18278);
const dStart = new Int32Array(18278);

function countShort(start: number, len: number): void {
  const c0 = buf[start] - 97;
  let idx: number;
  if (len === 1) idx = c0;
  else if (len === 2) idx = 26 + c0 * 26 + (buf[start + 1] - 97);
  else idx = 702 + c0 * 676 + (buf[start + 1] - 97) * 26 + (buf[start + 2] - 97);
  if (dCount[idx] === 0) dStart[idx] = start;
  dCount[idx]++;
}

// ---- single scan over the bytes -------------------------------------------
let i = 0;
while (i < n) {
  const b = buf[i];
  if (b >= 97 && b <= 122) {
    const start = i;
    i++;
    while (i < n) {
      const c = buf[i];
      if (c < 97 || c > 122) break;
      i++;
    }
    const len = i - start;
    if (len <= 3) countShort(start, len);
    else countWord(start, len);
  } else {
    i++;
  }
}

// ---- fold the short-word table into the entry list ------------------------
for (let idx = 0; idx < 18278; idx++) {
  const c = dCount[idx];
  if (c === 0) continue;
  if (entries >= cap) grow();
  const e = entries++;
  eStart[e] = dStart[idx];
  eLen[e] = idx < 26 ? 1 : idx < 702 ? 2 : 3;
  eCount[e] = c;
  eHash[e] = 0;
}

// ---- rank without sorting everything --------------------------------------
// 1) threshold T = 10th-largest count, from a size-10 min-heap over counts;
// 2) winners are entries with count > T; the remaining places go to the
//    lexicographically smallest entries with count == T (bounded max-heap);
// 3) only the final <=10 entries are sorted.
function wordCmp(a: number, b: number): number {
  const la = eLen[a];
  const lb = eLen[b];
  const sa = eStart[a];
  const sb = eStart[b];
  const m = la < lb ? la : lb;
  for (let k = 0; k < m; k++) {
    const d = buf[sa + k] - buf[sb + k];
    if (d !== 0) return d;
  }
  return la - lb;
}

const finalists: number[] = [];
if (entries <= 10) {
  for (let e = 0; e < entries; e++) finalists.push(e);
} else {
  const heap: number[] = []; // min-heap of the 10 largest counts seen
  for (let e = 0; e < entries; e++) {
    const c = eCount[e];
    if (heap.length < 10) {
      heap.push(c);
      let j = heap.length - 1;
      while (j > 0) {
        const p = (j - 1) >> 1;
        if (heap[p] <= heap[j]) break;
        const t = heap[p];
        heap[p] = heap[j];
        heap[j] = t;
        j = p;
      }
    } else if (c > heap[0]) {
      heap[0] = c;
      let j = 0;
      for (;;) {
        const l = j * 2 + 1;
        const r = l + 1;
        let m = j;
        if (l < 10 && heap[l] < heap[m]) m = l;
        if (r < 10 && heap[r] < heap[m]) m = r;
        if (m === j) break;
        const t = heap[m];
        heap[m] = heap[j];
        heap[j] = t;
        j = m;
      }
    }
  }
  const threshold = heap[0];
  const tied: number[] = [];
  for (let e = 0; e < entries; e++) {
    if (eCount[e] > threshold) finalists.push(e);
    else if (eCount[e] === threshold) tied.push(e);
  }
  const need = 10 - finalists.length;
  if (tied.length <= need) {
    for (const e of tied) finalists.push(e);
  } else {
    // keep the `need` lexicographically smallest tied entries (max-heap)
    const sel: number[] = [];
    for (const e of tied) {
      if (sel.length < need) {
        sel.push(e);
        let j = sel.length - 1;
        while (j > 0) {
          const p = (j - 1) >> 1;
          if (wordCmp(sel[p], sel[j]) >= 0) break;
          const t = sel[p];
          sel[p] = sel[j];
          sel[j] = t;
          j = p;
        }
      } else if (need > 0 && wordCmp(e, sel[0]) < 0) {
        sel[0] = e;
        let j = 0;
        for (;;) {
          const l = j * 2 + 1;
          const r = l + 1;
          let m = j;
          if (l < sel.length && wordCmp(sel[l], sel[m]) > 0) m = l;
          if (r < sel.length && wordCmp(sel[r], sel[m]) > 0) m = r;
          if (m === j) break;
          const t = sel[m];
          sel[m] = sel[j];
          sel[j] = t;
          j = m;
        }
      }
    }
    for (const e of sel) finalists.push(e);
  }
}
finalists.sort((a, b) => eCount[b] - eCount[a] || wordCmp(a, b));

const take = finalists.length;
let out = '';
for (let k = 0; k < take; k++) {
  const e = finalists[k];
  out += buf.toString('latin1', eStart[e], eStart[e] + eLen[e]) + ' ' + eCount[e] + '\n';
}
writeFileSync(outputDir + '/' + outName, out);
