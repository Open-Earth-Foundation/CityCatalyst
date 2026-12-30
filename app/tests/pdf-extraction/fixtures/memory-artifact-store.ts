import {
  type ArtifactStore,
  decodeStoredJson,
  encodeStoredJson,
  type StoredObject,
  storedObjectUnavailable,
} from "@/backend/pdf-extraction/contracts";

/**
 * An artifact store in memory, for tests. It encodes, hashes and checks like
 * the S3 one (`encodeStoredJson`, `decodeStoredJson`), so a missing, changed or
 * broken object is `result_unavailable` here too. It keeps its own copy of the
 * bytes; `replaceBytes` changes an object behind the store's back, as a change
 * in the bucket would.
 */
export class MemoryArtifactStore implements ArtifactStore {
  private readonly objects = new Map<string, Buffer>();

  async putJson(key: string, value: unknown): Promise<StoredObject> {
    const { body, stored } = encodeStoredJson(key, value);
    this.objects.set(key, body);
    return stored;
  }

  async getJson(key: string, expectedSha256: string): Promise<unknown> {
    const body = this.objects.get(key);
    if (!body) throw storedObjectUnavailable(key);
    return decodeStoredJson(key, body, expectedSha256);
  }

  /** The keys it holds, in the order they were first stored. */
  keys(): string[] {
    return [...this.objects.keys()];
  }

  /** A copy of the bytes stored under `key`, or undefined. */
  bytesOf(key: string): Buffer | undefined {
    const body = this.objects.get(key);
    return body && Buffer.from(body);
  }

  /** Replaces the bytes of an object it holds, leaving its record as it was. */
  replaceBytes(key: string, bytes: Buffer): void {
    if (!this.objects.has(key)) {
      throw new Error(`The store holds no object ${key}`);
    }
    this.objects.set(key, Buffer.from(bytes));
  }
}
