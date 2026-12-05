import { tm } from '../../i18n/messages';
import type factory from 'libheif-js/libheif-wasm/libheif-bundle.mjs';

/**
 * HEIC decoding with libheif and libde265 (LGPL-3.0), compiled to
 * WebAssembly by libheif-js. Loaded only when a HEIC photo has to be decoded
 * and the browser can't do it itself (only Safari can), inside the worker
 * that runs the operation.
 *
 * The library is not bundled with Unsent's code: the build copies
 * libheif-js's pre-built file unmodified to
 * assets/vendor/libheif-js-<version>/libheif-bundle.js (vite.config.ts), and
 * it is loaded from there by URL, so it can be replaced as the LGPL allows.
 * See THIRD_PARTY_NOTICES.md.
 *
 * libheif applies the photo's rotation and mirroring ('irot'/'imir'), so the
 * pixels come out upright. Colours are returned as stored: wide-gamut
 * (Display P3) photos are treated as sRGB, which looks very slightly less
 * saturated.
 */
declare const __LIBHEIF_JS_VERSION__: string;

type LibHeif = ReturnType<typeof factory>;
let lib: Promise<LibHeif> | null = null;

/** Where the unmodified libheif-js file is served from. */
export function libheifUrl(): string {
  if (import.meta.env.DEV) return '/node_modules/libheif-js/libheif-wasm/libheif-bundle.mjs';
  const version = typeof __LIBHEIF_JS_VERSION__ === 'string' ? __LIBHEIF_JS_VERSION__ : 'unknown';
  return `${import.meta.env.BASE_URL}assets/vendor/libheif-js-${version}/libheif-bundle.js`;
}

async function load(): Promise<LibHeif> {
  // Unit tests run in Node, where the package itself is imported.
  const specifier =
    import.meta.env.MODE === 'test' ? 'libheif-js/libheif-wasm/libheif-bundle.mjs' : new URL(libheifUrl(), self.location.href).href;
  try {
    const mod = (await import(/* @vite-ignore */ specifier)) as { default: typeof factory };
    return mod.default();
  } catch (err) {
    // Builds may leave the decoder out (see README, "HEIC and patents"), or it may not be cached offline yet.
    throw new Error(tm('tools.code.heic.browserTRead', 'this browser can’t read HEIC photos, and the HEIC decoder could not be loaded (it may not be included in this copy of Unsent, or you may be offline)'), { cause: err });
  }
}

export interface DecodedImage {
  width: number;
  height: number;
  /** RGBA, 4 bytes a pixel. */
  data: Uint8ClampedArray<ArrayBuffer>;
}

export async function decodeHeic(bytes: Uint8Array, name: string): Promise<DecodedImage> {
  let images: ReturnType<InstanceType<LibHeif['HeifDecoder']>['decode']> = [];
  try {
    lib ??= load();
    lib.catch(() => (lib = null));
    const libheif = await lib;
    images = new libheif.HeifDecoder().decode(bytes);
    const image = images.find((i) => i.is_primary()) ?? images[0];
    if (!image) throw new Error(tm('tools.code.heic.containsImage', 'it contains no image'));
    const width = image.get_width();
    const height = image.get_height();
    const data = new Uint8ClampedArray(width * height * 4);
    await new Promise<void>((resolve, reject) =>
      image.display({ data, width, height }, (result) => (result ? resolve() : reject(new Error(tm('tools.code.heic.couldDecoded', 'it could not be decoded'))))),
    );
    return { width, height, data };
  } catch (err) {
    throw new Error(tm('tools.code.heic.couldReadHeic', '"{{name}}" could not be read as a HEIC photo: {{problem}}', { name, problem: err instanceof Error ? err.message : String(err) }));
  } finally {
    for (const i of images) i.free();
  }
}
