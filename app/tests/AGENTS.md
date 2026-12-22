# Jest tests

- Write a separate `it()` for each scenario. Use `it.each()` for table-driven tests so each row has its own hooks, name and timeout.
- Keep shared setup in Jest hooks. Each test must pass in isolation and in any order.
- Workers are child processes that are replaced when their heap passes `workerIdleMemoryLimit` (see the comment in `jest.config.ts`). Do not turn `workerThreads` back on
  - Because of that limit, Jest runs even a single test file in a child process. To debug with `node --inspect-brk`, pass `-i` (`--runInBand`) so the test runs in the process the debugger is attached to
- On the command line, put test file paths before flags such as `--coverageReporters`: an array flag takes the paths that follow it, and Jest then runs every test
