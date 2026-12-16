# Jest tests

- Write separate `it()` tests by default. Use labelled cases (`tests/helpers/cases.ts`) only for checks generated from a table or where the cases share expensive setup:
  - `cases({ "label": () => { ... }, ... }, { reset })` runs every case, even after one fails, and the error names each failing case
  - It clears mock calls before each case after the first. Put the file's `afterEach` work, then its `beforeEach` work, in `reset`
  - Fold a table into cases with `cases(rows.map((row) => [label, () => { ... }]))` instead of `it.each`
  - Give a test with slow cases (DB, rendering, child processes) an explicit timeout that covers all of them
  - Cases share that timeout. Jest cannot cancel an in-flight body or reset. After teardown or the next test starts, a resumed group stops before further resets/bodies or mock clearing; already-running work still needs cleanup. The timeout message names no case
- Workers are child processes that are replaced when their heap passes `workerIdleMemoryLimit` (see the comment in `jest.config.ts`). Do not turn `workerThreads` back on
  - Because of that limit, Jest runs even a single test file in a child process. To debug with `node --inspect-brk`, pass `-i` (`--runInBand`) so the test runs in the process the debugger is attached to
- On the command line, put test file paths before flags such as `--coverageReporters`: an array flag takes the paths that follow it, and Jest then runs every test
