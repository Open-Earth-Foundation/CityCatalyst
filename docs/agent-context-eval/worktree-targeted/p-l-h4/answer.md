Implemented strict manifest-year parsing in `BulkInventoryImportMatcher.ts`: after trimming whitespace, the year must contain exactly four ASCII digits and fall between 1000 and 9999. Invalid values now leave filename-year matching in effect. Added matcher coverage for valid trimmed input, decimal, scientific, hexadecimal, signed, out-of-range, and `FY 2022` values.

Initial Git HEAD: `811cce4589105a29af68390257c30a1c9f2a9818`.

I read the repository instruction file `app/AGENTS.md`. The targeted Jest command did not run: the existing script’s POSIX-style `NODE_OPTIONS=...` assignment failed in PowerShell (`'NODE_OPTIONS' is not recognized`). No packages were installed and no network commands were run.
