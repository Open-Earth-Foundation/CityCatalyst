// The scope readings of GHG inventories. What a printed scope names is the
// model's reading.

/**
 * What the model may read a printed scope as: one GHG scope, `combined` when
 * it names more than one ("Scope 1 and 2"), `unclear` when it cannot tell.
 */
export const SCOPE_READINGS = ["1", "2", "3", "combined", "unclear"] as const;
/** The scope readings an inventory can place an amount under. */
export const SINGLE_SCOPES: readonly string[] = ["1", "2", "3"];
