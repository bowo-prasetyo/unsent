/** Checksum algorithms offered in the UI. Kept apart from digest.ts so the UI does not load hash-wasm. */
export type Algorithm = 'sha256' | 'sha1' | 'sha384' | 'sha512' | 'md5' | 'crc32';

export const ALGORITHMS: { value: Algorithm; label: string; sumsName: string }[] = [
  { value: 'sha256', label: 'SHA-256', sumsName: 'SHA256SUMS' },
  { value: 'sha512', label: 'SHA-512', sumsName: 'SHA512SUMS' },
  { value: 'sha384', label: 'SHA-384', sumsName: 'SHA384SUMS' },
  { value: 'sha1', label: 'SHA-1', sumsName: 'SHA1SUMS' },
  { value: 'md5', label: 'MD5 (legacy, for checking downloads)', sumsName: 'MD5SUMS' },
  { value: 'crc32', label: 'CRC-32', sumsName: 'CRC32SUMS' },
];
