/**
 * Gathers what the memory pre-flight needs about each file, reading only
 * small parts of it: image dimensions from the header, and the uncompressed
 * size of ZIP/XLSX files from their central directory. Results are cached per
 * file, so re-checking after a settings change is instant.
 */
import { zipDirectory } from '../core/detect';
import { deviceBudget, type Budget, type InputInfo } from '../core/memory';
import { IMAGE_KINDS, type FileKind, type StudioFile } from '../core/types';
import { readImageSize } from '../modules/image/imageInfo';

const cache = new WeakMap<Blob, Promise<Omit<InputInfo, 'name' | 'kind' | 'size'>>>();
/** JPEG dimensions can sit after a large EXIF block (thumbnails), so read generously. */
const HEADER_BYTES = 512 * 1024;

async function details(file: StudioFile): Promise<Omit<InputInfo, 'name' | 'kind' | 'size'>> {
  if ((IMAGE_KINDS as readonly FileKind[]).includes(file.kind)) {
    const size = readImageSize(new Uint8Array(await file.blob.slice(0, HEADER_BYTES).arrayBuffer()));
    return size ? { width: size.width, height: size.height, pixels: size.width * size.height } : {};
  }
  if (file.kind === 'svg') {
    const { decodeSvg, svgSize } = await import('../modules/image/svg');
    const size = svgSize(decodeSvg(new Uint8Array(await file.blob.slice(0, 64 * 1024).arrayBuffer())));
    return size ? { width: size.width, height: size.height, pixels: Math.round(size.width * size.height) } : {};
  }
  if (file.kind === 'zip' || file.kind === 'xlsx') {
    const dir = await zipDirectory(file.blob);
    return dir ? { uncompressed: dir.uncompressed } : {};
  }
  return {};
}

export async function describeInputs(files: StudioFile[]): Promise<InputInfo[]> {
  return Promise.all(
    files.map(async (file) => {
      let pending = cache.get(file.blob);
      if (!pending) {
        pending = details(file).catch(() => ({}));
        cache.set(file.blob, pending);
      }
      return { name: file.name, kind: file.kind, size: file.blob.size, ...(await pending) };
    }),
  );
}

/** This browser's budget, from the (non-standard, Chromium-only) memory hints where available. */
export function currentBudget(): Budget {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : undefined;
  const perf = typeof performance !== 'undefined' ? (performance as Performance & { memory?: { jsHeapSizeLimit?: number } }) : undefined;
  return deviceBudget({
    deviceMemory: nav?.deviceMemory,
    jsHeapSizeLimit: perf?.memory?.jsHeapSizeLimit,
    userAgent: nav?.userAgent,
    platform: nav?.platform,
    maxTouchPoints: nav?.maxTouchPoints,
  });
}
