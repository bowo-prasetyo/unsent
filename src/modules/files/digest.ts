/**
 * Streaming checksums. Files are read in chunks through `Blob.stream()` and
 * fed to incremental hashers (hash-wasm, WebAssembly), so memory use stays
 * constant: a 20 GB disk image hashes in the same few megabytes as a photo.
 *
 * WebCrypto was used before, but `crypto.subtle.digest` needs the whole file
 * in one ArrayBuffer, which fails for files of a few GB.
 */
import { createCRC32, createMD5, createSHA1, createSHA256, createSHA384, createSHA512, type IHasher } from 'hash-wasm';
import type { Algorithm } from './algorithms';

export { ALGORITHMS, type Algorithm } from './algorithms';

const FACTORIES: Record<Algorithm, () => Promise<IHasher>> = {
  sha256: createSHA256,
  sha512: createSHA512,
  sha384: createSHA384,
  sha1: createSHA1,
  md5: createMD5,
  crc32: () => createCRC32(),
};

export interface StreamOptions {
  signal?: AbortSignal;
  /** Called with bytes read so far, after each chunk. */
  onBytes?: (bytes: number) => void;
}

/** Hash a Blob (or File) chunk by chunk. */
export async function digestBlob(algorithm: Algorithm, blob: Blob, options: StreamOptions = {}): Promise<string> {
  const factory = FACTORIES[algorithm];
  if (!factory) throw new Error(`Unknown algorithm ${algorithm}`);
  const hasher = await factory();
  hasher.init();
  const reader = blob.stream().getReader();
  let bytes = 0;
  try {
    for (;;) {
      if (options.signal?.aborted) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
      const { done, value } = await reader.read();
      if (done) break;
      hasher.update(value);
      bytes += value.byteLength;
      options.onBytes?.(bytes);
    }
  } finally {
    reader.releaseLock();
  }
  return hasher.digest('hex');
}

/** Convenience for in-memory data (tests, small inputs). */
export const digest = (algorithm: Algorithm, data: Uint8Array): Promise<string> =>
  digestBlob(algorithm, new Blob([data as Uint8Array<ArrayBuffer>]));
