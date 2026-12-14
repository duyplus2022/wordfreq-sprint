// Fastest Top-10 Word Frequency Sprint in Node (Node.js 22, zero dependencies).
//
// Strategy:
//  - Read the single .in file once into an aligned, sentinel-padded buffer.
//  - Words of 1-3 letters: direct-mapped Int32Array keyed by a 5-bit-per-letter
//    packing (letters valued 1..26, absent letters 0), so counting is one
//    array access and the word itself can be rebuilt from the code.
//  - Words of 4+ letters: flat open-addressing table (stride 4 Int32 slots:
//    length, start offset, hash, count) with a rotate-XOR byte hash, an
//    avalanche finalizer, 4-byte chunk pre-checks and exact byte comparison,
//    so hash collisions can never merge distinct words.
//  - Selection scans only occupied slots, finds the 10th-place count with a
//    quickselect over counts, then orders ties by raw byte order.

const fs = process.getBuiltinModule('node:fs');

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

const names = fs.readdirSync(inDir);
let inName = '';
for (let i = 0; i < names.length; i++) {
  if (names[i].endsWith('.in')) { inName = names[i]; break; }
}
const id = inName.slice(0, -3);

const raw = fs.readFileSync(inDir + '/' + inName);
const n = raw.length;

// Aligned copy with zero sentinels: word scans always terminate, and the
// Uint32 view below can compare 4 bytes at a time.
const buf = new Uint8Array(new ArrayBuffer(((n + 16 + 3) >> 2) << 2));
buf.set(raw);
const u32 = new Uint32Array(buf.buffer);

// ---- tier 1: 1-3 letter words, code = v0 + 32*v1 + 1024*v2 (v in 1..26) ----
const shortCounts = new Int32Array(32768);

// ---- tier 2: 4+ letter words, open addressing ----
let cap = 1 << 18;
let mask = cap - 1;
let table = new Int32Array(cap * 4); // [len, start, hash, count] per slot
let used = new Int32Array(1 << 17);
let usedLen = 0;

function growTable() {
  const old = table;
  const oldCap = cap;
  cap = cap << 1;
  mask = cap - 1;
  table = new Int32Array(cap * 4);
  for (let s = 0; s < oldCap; s++) {
    const o = s * 4;
    const len = old[o];
    if (len === 0) continue;
    let idx = old[o + 2] & mask;
    while (table[idx * 4] !== 0) idx = (idx + 1) & mask;
    const t = idx * 4;
    table[t] = len;
    table[t + 1] = old[o + 1];
    table[t + 2] = old[o + 2];
    table[t + 3] = old[o + 3];
    // refresh the occupied-slot list entry for this word
    for (let u = 0; u < usedLen; u++) {
      if (used[u] === s) { used[u] = idx; break; }
    }
  }
}

function wordsEqual(aStart, bStart, len) {
  // Compare 4 bytes at a time through the Uint32 view. When a word does not
  // start on a 4-byte boundary its chunk is assembled from two neighbouring
  // Uint32s (little-endian), so every alignment is compared exactly.
  const aShift = (aStart & 3) << 3;
  const bShift = (bStart & 3) << 3;
  const a32 = aStart >> 2;
  const b32 = bStart >> 2;
  const chunks = len >> 2;
  for (let c = 0; c < chunks; c++) {
    let av = u32[a32 + c];
    let bv = u32[b32 + c];
    if (aShift !== 0) av = (av >>> aShift) | (u32[a32 + c + 1] << (32 - aShift));
    if (bShift !== 0) bv = (bv >>> bShift) | (u32[b32 + c + 1] << (32 - bShift));
    if (av !== bv) return false;
  }
  for (let i = chunks << 2; i < len; i++) {
    if (buf[aStart + i] !== buf[bStart + i]) return false;
  }
  return true;
}

// ---- scan ----
// Single pass over the bytes: letters accumulate the rotate-XOR hash, any
// other byte (including the zero sentinel at the end) flushes the word.
// Short words are counted from their first bytes at flush time, so the
// per-byte hot path is just a range check, a rotate and an XOR.
let start = -1;
let h = 0;
for (let i = 0; i <= n; i++) {
  const b = buf[i];
  if (b >= 97 && b <= 122) {
    if (start < 0) { start = i; h = 0; }
    h = ((h << 5) | (h >>> 27)) ^ (b - 96);
    continue;
  }
  if (start < 0) continue;
  const len = i - start;
  if (len <= 3) {
    let code = buf[start] - 96;
    if (len > 1) code += (buf[start + 1] - 96) << 5;
    if (len > 2) code += (buf[start + 2] - 96) << 10;
    shortCounts[code]++;
    start = -1;
    continue;
  }
  // avalanche finalizer so low bits are well mixed for the slot mask
  h ^= h >>> 16;
  h = Math.imul(h, 0x45d9f3b);
  h ^= h >>> 16;
  let idx = h & mask;
  for (;;) {
    const t = idx * 4;
    const slotLen = table[t];
    if (slotLen === 0) {
      table[t] = len;
      table[t + 1] = start;
      table[t + 2] = h;
      table[t + 3] = 1;
      if (usedLen === used.length) {
        const bigger = new Int32Array(used.length << 1);
        bigger.set(used);
        used = bigger;
      }
      used[usedLen++] = idx;
      if (usedLen * 2 > cap) growTable();
      break;
    }
    if (slotLen === len && table[t + 2] === h && wordsEqual(table[t + 1], start, len)) {
      table[t + 3]++;
      break;
    }
    idx = (idx + 1) & mask;
  }
  start = -1;
}

// ---- collect candidates ----
// Parallel typed arrays (no per-word object allocation):
//   cCount[i], cStart[i] (-1 for short words), cLen[i], cCode[i] (short only),
//   cKey1[i]/cKey2[i]: first 8 word bytes packed big-endian, zero padded,
//   so most word comparisons resolve on two integer compares.
let candN = 0;
for (let code = 1; code < 32768; code++) if (shortCounts[code] !== 0) candN++;
candN += usedLen;
const cCount = new Int32Array(candN);
const cStart = new Int32Array(candN);
const cLen = new Int32Array(candN);
const cCode = new Int32Array(candN);
const cKey1 = new Uint32Array(candN);
const cKey2 = new Uint32Array(candN);
let ci = 0;
for (let code = 1; code < 32768; code++) {
  const c = shortCounts[code];
  if (c === 0) continue;
  const len = code > 1024 ? 3 : code > 32 ? 2 : 1;
  cCount[ci] = c;
  cStart[ci] = -1;
  cLen[ci] = len;
  cCode[ci] = code;
  let k1 = ((code & 31) + 96) << 24;
  if (len > 1) k1 |= (((code >> 5) & 31) + 96) << 16;
  if (len > 2) k1 |= (((code >> 10) & 31) + 96) << 8;
  cKey1[ci] = k1 >>> 0;
  ci++;
}
for (let u = 0; u < usedLen; u++) {
  const t = used[u] * 4;
  const start = table[t + 1];
  const len = table[t];
  cCount[ci] = table[t + 3];
  cStart[ci] = start;
  cLen[ci] = len;
  cCode[ci] = 0;
  // big-endian packing of the first 8 bytes (zero padded past the word
  // end), so plain unsigned key comparison is byte lexicographic order
  let k1 = 0;
  let k2 = 0;
  const m = len < 8 ? len : 8;
  for (let j = 0; j < m; j++) {
    if (j < 4) k1 = (k1 << 8) | buf[start + j];
    else k2 = (k2 << 8) | buf[start + j];
  }
  if (len < 4) k1 <<= (4 - len) << 3;
  else if (len < 8) k2 <<= (8 - len) << 3;
  cKey1[ci] = k1 >>> 0;
  cKey2[ci] = k2 >>> 0;
  ci++;
}

// raw byte lexicographic order on candidate indices; a word that begins
// another comes first (zero padding makes that fall out of the key compare)
function wordCmp(a, b) {
  if (cKey1[a] !== cKey1[b]) return cKey1[a] < cKey1[b] ? -1 : 1;
  if (cKey2[a] !== cKey2[b]) return cKey2[a] < cKey2[b] ? -1 : 1;
  const la = cLen[a];
  const lb = cLen[b];
  if (la <= 8 && lb <= 8) return la - lb;
  const m = la < lb ? la : lb;
  const sa = cStart[a];
  const sb = cStart[b];
  for (let k = 8; k < m; k++) {
    const d = buf[sa + k] - buf[sb + k];
    if (d !== 0) return d;
  }
  return la - lb;
}

function rankCmp(a, b) {
  if (cCount[a] !== cCount[b]) return cCount[b] - cCount[a];
  return wordCmp(a, b);
}

let winners;
if (candN <= 10) {
  winners = [];
  for (let k = 0; k < candN; k++) winners.push(k);
} else {
  // Lomuto quickselect: rearrange counts so counts[9] is the 10th largest
  const counts = new Int32Array(candN);
  for (let k = 0; k < candN; k++) counts[k] = cCount[k];
  let lo = 0;
  let hi = counts.length - 1;
  const target = 9;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const swapP = counts[mid]; counts[mid] = counts[hi]; counts[hi] = swapP;
    const pivot = counts[hi];
    let store = lo;
    for (let j = lo; j < hi; j++) {
      if (counts[j] > pivot) {
        const tmp = counts[store]; counts[store] = counts[j]; counts[j] = tmp;
        store++;
      }
    }
    const tmp = counts[store]; counts[store] = counts[hi]; counts[hi] = tmp;
    if (store === target) break;
    if (store > target) hi = store - 1;
    else lo = store + 1;
  }
  const threshold = counts[target];
  const above = [];
  const tied = [];
  for (let k = 0; k < candN; k++) {
    if (cCount[k] > threshold) above.push(k);
    else if (cCount[k] === threshold) tied.push(k);
  }
  // only the lexicographically smallest few ties are needed: Lomuto
  // quickselect them instead of sorting what can be tens of thousands of
  // tied words. Afterwards the first `need` entries are the smallest.
  const need = 10 - above.length;
  if (tied.length > need) {
    let lo = 0;
    let hi = tied.length - 1;
    const want = need - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const swapP = tied[mid]; tied[mid] = tied[hi]; tied[hi] = swapP;
      const pivot = tied[hi];
      let store = lo;
      for (let j = lo; j < hi; j++) {
        if (wordCmp(tied[j], pivot) < 0) {
          const tmp = tied[store]; tied[store] = tied[j]; tied[j] = tmp;
          store++;
        }
      }
      const tmp = tied[store]; tied[store] = tied[hi]; tied[hi] = tmp;
      if (store === want || store === want + 1) break;
      if (store > want) hi = store - 1;
      else lo = store + 1;
    }
    tied.length = need;
  }
  winners = above.concat(tied);
}
winners.sort(rankCmp);

// ---- write answer ----
let out = '';
for (let k = 0; k < winners.length; k++) {
  const c = winners[k];
  if (cStart[c] >= 0) {
    out += Buffer.from(buf.buffer, cStart[c], cLen[c]).toString('latin1');
  } else {
    const code = cCode[c];
    let w = String.fromCharCode((code & 31) + 96);
    if (cLen[c] > 1) w += String.fromCharCode(((code >> 5) & 31) + 96);
    if (cLen[c] > 2) w += String.fromCharCode(((code >> 10) & 31) + 96);
    out += w;
  }
  out += ' ' + cCount[c] + '\n';
}
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outDir + '/' + id + '.out', out);
