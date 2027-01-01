/**
 * The artifact store on S3: the shared file-upload bucket the app already uses
 * (`AWS_FILE_UPLOAD_S3_BUCKET_ID`, `AWS_FILE_UPLOAD_REGION`), through
 * InventoryFileStorageService, so its client, region, encryption and lazy SDK
 * load apply. Objects hold document content: no log line or error carries an
 * object's bytes or the S3 client's message, only the key, which holds IDs only,
 * and the error's name.
 */
import InventoryFileStorageService, {
  isS3Configured,
} from "@/backend/InventoryFileStorageService";
import { logger } from "@/modules/shared";
import { KEY_PREFIX } from "../artifact-keys";
import {
  type ArtifactStore,
  decodeStoredJson,
  encodeStoredJson,
  storedObjectUnavailable,
} from "../contracts";

/** The name of the error's class, such as "NoSuchKey"; never its message. */
function errorName(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

/**
 * Refuses, before any S3 call, a key that is not one of a run's: the bucket
 * also holds users' inventory uploads, and an upload overwrites. The error
 * does not repeat the key.
 */
function assertRunKey(key: string): void {
  if (!key.startsWith(KEY_PREFIX)) {
    throw new Error(
      `The PDF extraction artifact store takes only keys under ${KEY_PREFIX}`,
    );
  }
}

/** Throws a configuration error when the bucket is not configured. */
export function createS3ArtifactStore(): ArtifactStore {
  if (!isS3Configured()) {
    throw new Error(
      "The PDF extraction artifact store needs S3: set AWS_FILE_UPLOAD_S3_BUCKET_ID " +
        "(and AWS_FILE_UPLOAD_REGION) to the bucket's values.",
    );
  }
  return {
    async putJson(key, value) {
      assertRunKey(key);
      const { body, stored } = encodeStoredJson(key, value);
      try {
        await InventoryFileStorageService.putFile(
          key,
          body,
          "application/json",
        );
      } catch (error) {
        logger.error(
          { key, errorName: errorName(error) },
          "PDF extraction object upload failed",
        );
        throw new Error(`Could not store the object ${key}`);
      }
      return stored;
    },

    async getJson(key, expectedSha256) {
      assertRunKey(key);
      let body: Buffer;
      try {
        body = await InventoryFileStorageService.getFileBuffer(key);
      } catch (error) {
        logger.error(
          { key, errorName: errorName(error) },
          "PDF extraction object download failed",
        );
        throw storedObjectUnavailable(key);
      }
      try {
        return decodeStoredJson(key, body, expectedSha256);
      } catch (error) {
        logger.error(
          { key },
          "PDF extraction object does not match its recorded SHA-256 or is not JSON",
        );
        throw error;
      }
    },
  };
}
