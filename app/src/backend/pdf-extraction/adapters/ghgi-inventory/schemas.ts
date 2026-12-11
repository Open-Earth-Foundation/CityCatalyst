import * as z from "zod/v4";

export const ghgiContextSchema = z.object({
  reportingYear: z.number().int(),
  inventoryBoundary: z.string().optional(),
  numberFormat: z.enum(["en-US", "de-DE"]).optional(),
});
export type GhgiContext = z.infer<typeof ghgiContextSchema>;
