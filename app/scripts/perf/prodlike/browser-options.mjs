import fs from "node:fs";
import path from "node:path";
import { createHash, X509Certificate } from "node:crypto";
import { PERF_HOME } from "./lib.mjs";

/** Trust only the isolated benchmark proxy's key, never every TLS certificate. */
export function benchmarkBrowserOptions(
  bases,
  certificatePath = path.join(PERF_HOME, "tls/cert.pem"),
) {
  const urls = bases.map((base) => new URL(base));
  for (const url of urls) {
    if (
      !["http:", "https:"].includes(url.protocol) ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    ) {
      throw new Error("Benchmark browsers are only supported on localhost");
    }
  }
  if (!urls.some((url) => url.protocol === "https:")) return { headless: true };
  const certificate = new X509Certificate(fs.readFileSync(certificatePath));
  const key = certificate.publicKey.export({ type: "spki", format: "der" });
  const fingerprint = createHash("sha256").update(key).digest("base64");
  return {
    headless: true,
    args: [`--ignore-certificate-errors-spki-list=${fingerprint}`],
  };
}
