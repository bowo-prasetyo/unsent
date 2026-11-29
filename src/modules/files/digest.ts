/**
 * Checksums. SHA-* use WebCrypto (fast, native). MD5 and CRC-32 are not in
 * WebCrypto but are still what many download pages publish, so they are
 * implemented here. MD5 is offered for checking downloads only; it is not
 * collision-resistant.
 */

export type Algorithm = 'sha256' | 'sha1' | 'sha384' | 'sha512' | 'md5' | 'crc32';

export const ALGORITHMS: { value: Algorithm; label: string; webCrypto?: string; sumsName: string }[] = [
  { value: 'sha256', label: 'SHA-256', webCrypto: 'SHA-256', sumsName: 'SHA256SUMS' },
  { value: 'sha512', label: 'SHA-512', webCrypto: 'SHA-512', sumsName: 'SHA512SUMS' },
  { value: 'sha384', label: 'SHA-384', webCrypto: 'SHA-384', sumsName: 'SHA384SUMS' },
  { value: 'sha1', label: 'SHA-1', webCrypto: 'SHA-1', sumsName: 'SHA1SUMS' },
  { value: 'md5', label: 'MD5 (legacy, for checking downloads)', sumsName: 'MD5SUMS' },
  { value: 'crc32', label: 'CRC-32', sumsName: 'CRC32SUMS' },
];

export const toHex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export async function digest(algorithm: Algorithm, data: Uint8Array): Promise<string> {
  const def = ALGORITHMS.find((a) => a.value === algorithm);
  if (!def) throw new Error(`Unknown algorithm ${algorithm}`);
  if (def.webCrypto) return toHex(new Uint8Array(await crypto.subtle.digest(def.webCrypto, data as Uint8Array<ArrayBuffer>)));
  if (algorithm === 'md5') return md5(data);
  return crc32(data).toString(16).padStart(8, '0');
}

// --- CRC-32 (IEEE 802.3, as used by ZIP and gzip) ---------------------------

let crcTable: Uint32Array | undefined;

export function crc32(data: Uint8Array): number {
  crcTable ??= Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  let crc = 0xffffffff;
  for (const byte of data) crc = crcTable[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// --- MD5 (RFC 1321) ---------------------------------------------------------

const S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);

export function md5(data: Uint8Array): string {
  const bitLength = data.length * 8;
  const paddedLength = (((data.length + 8) >>> 6) + 1) << 6;
  const buffer = new Uint8Array(paddedLength);
  buffer.set(data);
  buffer[data.length] = 0x80;
  const view = new DataView(buffer.buffer);
  view.setUint32(paddedLength - 8, bitLength >>> 0, true);
  view.setUint32(paddedLength - 4, Math.floor(bitLength / 2 ** 32), true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const m = new Uint32Array(16);
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) m[i] = view.getUint32(offset + i * 4, true);
    let [a, b, c, d] = [a0, b0, c0, d0];
    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) [f, g] = [(b & c) | (~b & d), i];
      else if (i < 32) [f, g] = [(d & b) | (~d & c), (5 * i + 1) % 16];
      else if (i < 48) [f, g] = [b ^ c ^ d, (3 * i + 5) % 16];
      else [f, g] = [c ^ (b | ~d), (7 * i) % 16];
      const sum = (a + f + K[i]! + m[g]!) >>> 0;
      a = d;
      d = c;
      c = b;
      b = (b + ((sum << S[i]!) | (sum >>> (32 - S[i]!)))) >>> 0;
    }
    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }
  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  [a0, b0, c0, d0].forEach((v, i) => outView.setUint32(i * 4, v, true));
  return toHex(out);
}
