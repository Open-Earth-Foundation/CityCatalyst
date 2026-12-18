// Prints the JSON Schema of an adapter's output: npx tsx scripts/pdf-extraction/emit-adapter-schema.ts <adapterId> [version]
import * as z from "zod/v4";
import { registry } from "../../src/backend/pdf-extraction/host/citycatalyst";

const [id, version = "1.0.0"] = process.argv.slice(2);
if (!id) {
  console.error("Usage: emit-adapter-schema.ts <adapterId> [version]");
  process.exit(1);
}
const adapter = registry.getAdapter(id, version);
console.log(JSON.stringify(z.toJSONSchema(adapter.outputSchema), null, 2));
