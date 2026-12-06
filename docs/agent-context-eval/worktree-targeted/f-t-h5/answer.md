Implemented the MEED formula fix. Stored weights may now include zero when all three values are finite and non-negative and their sum is positive and finite. The reader normalizes the stored values and continues to return no formula for invalid or missing weights.

Added focused tests for fractional and percentage weights, zero-weight contributions, invalid inputs, and response immutability. **The tests could not run** because Jest is absent from the prepared worktree; no dependencies were installed.

Initial Git HEAD: `8896113ba44744e37dc059c31f610486f0237b84`. I read the supplied instructions and [app/AGENTS.md]([local path]/app/AGENTS.md).
