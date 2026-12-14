# Wordfreq Sprint

[![make.fun · u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)
[![rank](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/duyplus2022/wordfreq-sprint/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)
[![reward](https://make.fun/badge/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636/duyplus2022/wordfreq-sprint/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-top-10-word-frequency-sprint-in-b36d0636)

Entry for the make.fun bounty "Fastest Top-10 Word Frequency Sprint in Node":
find the ten most frequent lowercase a-z words of a text and write them with
their counts, highest count first, ties in ascending byte order. Scored on
least CPU time among entries that pass every test.

## How it runs

`main.ts` (Node.js 22, standard library only) reads the single
`/input/<id>.in` file and writes `/output/<id>.out`. Under the local grader
it honors `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` and falls back to
`/input` and `/output`.

## Approach

- The file is read once as a `Buffer` and scanned byte by byte; a word is a
  maximal run of bytes `a`–`z`, everything else is a separator.
- Words of 1–3 letters are counted in a direct-indexed table
  (26 + 26² + 26³ = 18,278 slots) with no hashing.
- Longer words go into a custom open-addressing hash table over typed
  arrays. The hash is FNV-1a with a murmur3 fmix32 avalanche finalizer, and
  every probe candidate is verified by length and a full byte comparison,
  so crafted hash collisions can never merge distinct words.
- Only `(start, length, count)` is stored per distinct word; no string is
  allocated per occurrence, and counts are 32-bit (safe past 65,535 and for
  words up to 3,000 letters).
- Ranking avoids a full sort: a size-10 min-heap over counts finds the
  10th-largest count, entries above it win outright, and the remaining
  places go to the lexicographically smallest tied words via a bounded
  max-heap. Only the final ten are sorted (count descending, then word
  ascending in byte order, a prefix word before its extensions).

## Verification

All four public examples pass byte-for-byte, and the program was fuzzed
against an independent Map-and-sort reference on generated cases covering
ties at the 10th place, all-tie vocabularies, 3,000-letter words sharing a
2,999-letter prefix, counts above 65,535, mixed whitespace (tabs, CRLF,
lone CRs, runs), missing trailing whitespace, and fewer than ten distinct
words.
