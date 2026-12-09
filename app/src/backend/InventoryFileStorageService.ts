import type { S3Client } from "@aws-sdk/client-s3";
import { Readable } from "node:stream";
import { logger } from "@/services/logger";
import { lazyImport } from "@/util/lazy-import";

// Reuses the shared file-upload bucket already provisioned across envs
// (citycatalyst-files / citycatalyst-files-prod) instead of a dedicated
// imports bucket, so no new infra or workflow secrets are required.
const BUCKET = process.env.AWS_FILE_UPLOAD_S3_BUCKET_ID;
const REGION = process.env.AWS_FILE_UPLOAD_REGION ?? "us-east-1";

// Many routes and the every-minute cron jobs import this service but never
// reach S3 on a given request, so the AWS SDK loads on the first S3 call.
const loadS3Sdk = lazyImport(() => import("@aws-sdk/client-s3"));
const loadS3Presigner = lazyImport(
  () => import("@aws-sdk/s3-request-presigner"),
);

type S3Sdk = Awaited<ReturnType<typeof loadS3Sdk>>;

async function getS3(): Promise<{ client: S3Client; sdk: S3Sdk }> {
  const sdk = await loadS3Sdk();
  return {
    client: new sdk.S3Client({ region: REGION, followRegionRedirects: true }),
    sdk,
  };
}

/** Returns true when the S3 bucket is configured (production). Falls back to BYTEA in dev when false. */
export function isS3Configured(): boolean {
  return !!BUCKET;
}

function assertConfigured(): void {
  if (!BUCKET) {
    throw new Error(
      "AWS_FILE_UPLOAD_S3_BUCKET_ID environment variable is not set. " +
        "Configure it to enable S3-backed file storage for inventory imports.",
    );
  }
}

async function bodyToBuffer(body: unknown): Promise<Buffer> {
  const stream = body as Readable;
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on("data", (chunk: Buffer | Uint8Array) =>
      chunks.push(Buffer.from(chunk)),
    );
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });
}

/**
 * Handles S3 storage for uploaded inventory import files.
 *
 * Key convention: imports/{cityId}/{inventoryId}/{fileName}
 * where fileName is already a UUID-prefixed sanitized name.
 *
 * Required env vars (shared with the generic file-upload service):
 *   AWS_FILE_UPLOAD_S3_BUCKET_ID  — S3 bucket name
 *   AWS_FILE_UPLOAD_REGION        — AWS region (default: us-east-1)
 */
export default class InventoryFileStorageService {
  /** Store a file at an authorized key; an optional signal bounds the upload. */
  static async putFile(
    s3Key: string,
    buffer: Buffer,
    contentType: string,
    abortSignal?: AbortSignal,
  ): Promise<void> {
    assertConfigured();
    const { client, sdk } = await getS3();
    await client.send(
      new sdk.PutObjectCommand({
        Bucket: BUCKET!,
        Key: s3Key,
        Body: buffer,
        ContentType: contentType,
        ServerSideEncryption: "AES256",
      }),
      { abortSignal },
    );
  }

  /**
   * Upload a file buffer to S3 and return the object key.
   */
  static async uploadFile(
    buffer: Buffer,
    cityId: string,
    inventoryId: string,
    fileName: string,
    mimeType: string,
  ): Promise<string> {
    assertConfigured();

    const key = `imports/${cityId}/${inventoryId}/${fileName}`;
    const { client, sdk } = await getS3();
    await client.send(
      new sdk.PutObjectCommand({
        Bucket: BUCKET!,
        Key: key,
        Body: buffer,
        ContentType: mimeType,
        ServerSideEncryption: "AES256",
      }),
    );

    logger.debug({ key, bucket: BUCKET }, "Inventory file uploaded to S3");
    return key;
  }

  /** Object key family for a bulk inventory-file import job. */
  static bulkImportObjectKey(jobId: string, relativePath: string): string {
    const safeJobId = jobId.replace(/[^0-9a-f-]/gi, "");
    const safeRelative = relativePath
      .replace(/\\/g, "/")
      .split("/")
      .filter((part) => part && part !== "." && part !== "..")
      .join("/");
    return `bulk-import/${safeJobId}/${safeRelative}`;
  }

  /**
   * Store a bulk-import zip or inner file. Returns null when S3 is not
   * configured (local/dev fallback — items are still inserted).
   */
  static async uploadBulkImportFile(
    jobId: string,
    relativePath: string,
    buffer: Buffer,
    contentType: string,
  ): Promise<string | null> {
    if (!isS3Configured()) {
      logger.warn(
        { jobId, relativePath },
        "AWS_FILE_UPLOAD_S3_BUCKET_ID not set — skipping S3 store for bulk import file",
      );
      return null;
    }
    const key = this.bulkImportObjectKey(jobId, relativePath);
    await this.putFile(key, buffer, contentType);
    return key;
  }

  /**
   * Load an imported file from S3 or the legacy BYTEA column on ImportedInventoryFile.
   */
  static async resolveImportedFileBuffer(importedFile: {
    s3Key?: string | null;
    data?: Buffer | Uint8Array | null;
  }): Promise<Buffer | null> {
    if (importedFile.s3Key) {
      try {
        return await InventoryFileStorageService.getFileBuffer(
          importedFile.s3Key,
        );
      } catch (err) {
        logger.error(
          { err, s3Key: importedFile.s3Key },
          "Failed to fetch imported file from S3",
        );
        return null;
      }
    }
    if (importedFile.data) {
      return Buffer.isBuffer(importedFile.data)
        ? importedFile.data
        : Buffer.from(importedFile.data);
    }
    return null;
  }

  /**
   * Download a file from S3 by key and return it as a Buffer.
   */
  static async getFileBuffer(s3Key: string): Promise<Buffer> {
    assertConfigured();

    const { client, sdk } = await getS3();
    const response = await client.send(
      new sdk.GetObjectCommand({ Bucket: BUCKET!, Key: s3Key }),
    );

    return bodyToBuffer(response.Body);
  }

  static async getFilePrefix(
    s3Key: string,
    byteCount: number,
  ): Promise<Buffer> {
    assertConfigured();
    const { client, sdk } = await getS3();
    const response = await client.send(
      new sdk.GetObjectCommand({
        Bucket: BUCKET!,
        Key: s3Key,
        Range: `bytes=0-${Math.max(0, byteCount - 1)}`,
      }),
    );
    return bodyToBuffer(response.Body);
  }

  static async getFileMetadata(s3Key: string) {
    assertConfigured();
    const { client, sdk } = await getS3();
    return client.send(
      new sdk.HeadObjectCommand({ Bucket: BUCKET!, Key: s3Key }),
    );
  }

  static async createSignedDownloadUrl(
    s3Key: string,
    expiresIn: number,
  ): Promise<string> {
    assertConfigured();
    // Sequential: both packages share AWS SDK modules, and Jest's ESM loader
    // fails on concurrent imports of a shared module.
    const { client, sdk } = await getS3();
    const { getSignedUrl } = await loadS3Presigner();
    return getSignedUrl(
      client,
      new sdk.GetObjectCommand({ Bucket: BUCKET!, Key: s3Key }),
      { expiresIn },
    );
  }

  static async putTextFile(s3Key: string, text: string): Promise<void> {
    await this.putFile(
      s3Key,
      Buffer.from(text, "utf8"),
      "text/markdown; charset=utf-8",
    );
  }

  static async getTextFile(s3Key: string): Promise<string> {
    return (await this.getFileBuffer(s3Key)).toString("utf8");
  }

  /**
   * Delete a file from S3, optionally bounded by a signal. Empty keys are safe.
   */
  static async deleteFile(
    s3Key: string,
    abortSignal?: AbortSignal,
  ): Promise<void> {
    if (!BUCKET || !s3Key) return;
    const { client, sdk } = await getS3();
    await client.send(
      new sdk.DeleteObjectCommand({ Bucket: BUCKET, Key: s3Key }),
      { abortSignal },
    );
    logger.debug({ key: s3Key }, "Inventory file deleted from S3");
  }

  /** Remove the uploaded file and every OCR attempt under its upload-specific prefixes. */
  static async deleteConceptNoteSource(uploadId: string): Promise<void> {
    assertConfigured();
    if (!/^[0-9a-f-]{36}$/i.test(uploadId)) {
      throw new Error("Invalid Concept Note upload identity");
    }
    const { client, sdk } = await getS3();
    for (const kind of ["sources", "results"]) {
      const prefix = `pdf-ocr/${kind}/concept_note_upload/${uploadId}/`;
      let continuationToken: string | undefined;
      do {
        const page = await client.send(
          new sdk.ListObjectsV2Command({
            Bucket: BUCKET!,
            Prefix: prefix,
            ContinuationToken: continuationToken,
          }),
        );
        const objects = (page.Contents ?? []).flatMap((item) =>
          item.Key ? [{ Key: item.Key }] : [],
        );
        if (objects.length) {
          const result = await client.send(
            new sdk.DeleteObjectsCommand({
              Bucket: BUCKET!,
              Delete: { Objects: objects, Quiet: true },
            }),
          );
          if (result.Errors?.length) {
            logger.error(
              {
                uploadId,
                bucket: BUCKET,
                prefix,
                errors: result.Errors.map(({ Code, Message }) => ({
                  Code,
                  Message,
                })),
              },
              "Concept Note source cleanup failed",
            );
            throw new Error("Concept Note source cleanup failed");
          }
        }
        continuationToken = page.NextContinuationToken;
      } while (continuationToken);
    }
  }

  /**
   * Resolve the MIME type for known inventory file extensions.
   */
  static mimeTypeForFileType(fileType: "csv" | "xlsx" | "pdf"): string {
    switch (fileType) {
      case "xlsx":
        return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
      case "pdf":
        return "application/pdf";
      default:
        return "text/csv";
    }
  }
}
