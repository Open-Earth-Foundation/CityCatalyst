// The scopes of GHG inventories. What a printed scope names is the model's
// reading.

/**
 * What the model may read a printed scope as: one GHG scope, or `combined` when
 * it names more than one ("Scope 1 and 2").
 */
export const SCOPE_OPTIONS = ["1", "2", "3", "combined"] as const;
/** The scopes an inventory can place an amount under. */
export const SINGLE_SCOPES: readonly string[] = ["1", "2", "3"];
