import * as z from "zod/v4";

export const ghgiContextSchema = z.object({
  // The inventory year the caller wants. A submission is refused without it,
  // but the year reaches neither the prompt nor a check until the live method
  // selects it (PR 3).
  reportingYear: z.number().int(),
  inventoryBoundary: z.string().optional(),
});
export type GhgiContext = z.infer<typeof ghgiContextSchema>;
