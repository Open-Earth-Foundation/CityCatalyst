/**
 * Runs one queued PDF extraction job with the replay method and a saved OCR
 * file, and stores its artifacts and result in the S3 bucket of the app
 * (`AWS_FILE_UPLOAD_S3_BUCKET_ID`). Development only: it refuses to run when
 * NODE_ENV is production. Run from `app/`:
 *
 *   npx tsx scripts/pdf-extraction/run-replay.ts <runId> <savedOcrJsonPath>
 *
 * On the dev cluster, run it as a one-off Job from the full image,
 * ghcr.io/open-earth-foundation/citycatalyst:latest (Dockerfile target
 * full-build), modelled on k8s/cc-create-admin.yml with the command above in
 * place of its own: the image's working directory, /app, holds the repository's
 * app/. That Job already sets NODE_ENV=development and reads the database
 * settings from cc-db-configmap. Add the S3 variables
 * AWS_FILE_UPLOAD_S3_BUCKET_ID, AWS_FILE_UPLOAD_REGION, AWS_ACCESS_KEY_ID and
 * AWS_SECRET_ACCESS_KEY, with the values the web deployment gets from
 * `kubectl set env` in .github/workflows/web-develop.yml; no manifest in k8s/
 * provides them. Keep the keys out of any committed file. The full image holds
 * tests/, so the OCR file can be the sample fixture below.
 *
 * The web pod (k8s/cc-web-deploy.yml) cannot run this script: its image,
 * citycatalyst-web (target release), has no scripts/, no tsx and no tests/.
 *
 * The OCR file is a MistralOcrResult as JSON, such as
 * tests/pdf-extraction/fixtures/sample-ocr.json. It prints the run ID and how
 * the run ended, and never any content of the document.
 */
import env from "@next/env";
import { readFile } from "node:fs/promises";
import type { MistralOcrResult } from "@/backend/MistralOcrService";
import type { ArtifactStore } from "@/backend/pdf-extraction/contracts";
import { pageTextFromOcrResult } from "@/backend/pdf-extraction/host/citycatalyst";
import { runReplayJob } from "@/backend/pdf-extraction/host/replay-run";
import { createS3ArtifactStore } from "@/backend/pdf-extraction/host/s3-artifact-store";
import { findJob } from "@/backend/pdf-extraction/host/store";
import { createReplayMethod } from "@/backend/pdf-extraction/methods/replay";
import { db } from "@/models";

/** Ends the script with a message that holds IDs only. */
function stop(message: string): void {
  console.error(message);
  process.exitCode = 1;
}

async function main(): Promise<void> {
  const [runId, ocrPath] = process.argv.slice(2);
  if (!runId || !ocrPath) {
    return stop("Usage: run-replay.ts <runId> <savedOcrJsonPath>");
  }
  env.loadEnvConfig(process.cwd());
  if (process.env.NODE_ENV === "production") {
    return stop("run-replay.ts is for development only");
  }

  // The parse error of a JSON file quotes the file, which is document text.
  let ocr: MistralOcrResult;
  try {
    ocr = JSON.parse(await readFile(ocrPath, "utf8")) as MistralOcrResult;
  } catch {
    return stop("The OCR file cannot be read as JSON");
  }
  let store: ArtifactStore;
  try {
    store = createS3ArtifactStore();
  } catch (error) {
    // The store's own configuration error, which names the variables.
    return stop((error as Error).message);
  }
  const method = createReplayMethod();

  if (!db.initialized) await db.initialize();
  try {
    const job = await findJob(runId);
    if (!job) return stop(`No run ${runId}`);
    if (job.status === "completed" || job.status === "failed") {
      return stop(`The run ${job.id} is already ${job.status}`);
    }
    if (job.methodId !== method.id || job.methodVersion !== method.version) {
      return stop(
        `The run ${job.id} is pinned to the method ${job.methodId}@${job.methodVersion}, not replay`,
      );
    }
    const status = await runReplayJob(job, {
      store,
      now: () => new Date(),
      pageText: pageTextFromOcrResult(ocr),
      method,
    });
    console.log(`${job.id} ${status}`);
  } finally {
    await db.sequelize?.close();
  }
}

main().catch((error: unknown) => {
  // The name only: a message may quote what the run was processing.
  stop(
    `run-replay.ts failed (${error instanceof Error ? error.name : typeof error})`,
  );
});
