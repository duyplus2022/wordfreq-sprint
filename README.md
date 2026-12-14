# Word Frequency Sprint (Node.js 22)

[![make.fun · u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)
[![rank](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/duyplus2022/wordfreq-sprint/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)
[![reward](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/duyplus2022/wordfreq-sprint/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)

Zero-dependency Node.js 22 solver for the **Fastest Top-10 Word Frequency Sprint in Node** competition: reads the single `.in` file from `MAKEFUN_INPUT_DIR` (default `/input`), counts exact frequencies of lowercase `a`–`z` words, and writes the top 10 (count descending, then raw byte order ascending) to `${MAKEFUN_OUTPUT_DIR || '/output'}/${id}.out`.

## How it works

- **One aligned, sentinel-padded buffer**: the input is copied once into an `ArrayBuffer` with zero padding, so the scan never needs bounds checks and a `Uint32Array` view can compare 4 bytes at a time.
- **1–3 letter words**: a direct-mapped `Int32Array` keyed by 5-bit-per-letter packing (letters valued 1–26). Counting is a single array access, and the word is rebuilt from its code at output time — no hashing, no strings.
- **4+ letter words**: a flat open-addressing table (stride-4 `Int32Array` slots: length, start, hash, count) with a rotate-XOR byte hash, an avalanche finalizer, 4-byte chunk pre-checks and exact byte verification, so engineered hash collisions can never merge distinct words. The table doubles and rehashes if it ever fills past half.
- **Selection**: only occupied slots are scanned; a quickselect over counts finds the 10th-place threshold, ties at the threshold are ordered by raw byte order (a word that begins another comes first), and strings are materialized only for the ten winners.

## Usage

```bash
MAKEFUN_INPUT_DIR=./input MAKEFUN_OUTPUT_DIR=./output node main.ts
```

## License

MIT License — see [LICENSE](./LICENSE).
