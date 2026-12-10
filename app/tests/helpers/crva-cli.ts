import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const OFFLINE_OPENAI_ENV = {
  LLM_PROVIDER: "openai",
  LLM_CONFIG_PATH: path.resolve("llm_config.yaml"),
  LLM_BASE_URL: "http://127.0.0.1:1/v1",
  OPENAI_API_KEY: "stub-for-offline-tests",
};

export const openAiFetchStub = (response: string) => `
  import { createRequire } from "node:module";
  import { pathToFileURL } from "node:url";
  globalThis.fetch = async () => ${response};
  const require = createRequire(process.cwd() + "/package.json");
  require("openai/shims/web");
  const webShim = require.resolve("openai/shims/web");
  await import(pathToFileURL(webShim.replace(/\\.js$/, ".mjs")).href);
`;

export function runTsx(
  script: string,
  args: string[],
  options: {
    preload?: string;
    timeout?: number;
    env?: Record<string, string>;
  } = {},
) {
  const { preload, timeout = 30_000, env = {} } = options;
  const imports = preload
    ? ["--import", `data:text/javascript,${encodeURIComponent(preload)}`]
    : [];
  return spawnSync(
    process.execPath,
    ["--import", "tsx", ...imports, script, ...args],
    { encoding: "utf8", timeout, env: { ...process.env, ...env } },
  );
}

export async function withTempDir<T>(
  prefix: string,
  fn: (dir: string) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
