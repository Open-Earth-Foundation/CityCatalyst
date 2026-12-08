// Types owned by the `records` package, split out of src/util/types.ts (CC-1312).
// Other packages import them from "@/modules/records".

import type { VersionAttributes } from "@/models/Version";

export type VersionChange = VersionAttributes & {
  /** Null once the author's account has been deleted. */
  author: { name: string; userId: string } | null;
  previousVersion: VersionAttributes | null;
};
