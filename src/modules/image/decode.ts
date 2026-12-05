import { tm } from '../../i18n/messages';
import type { StudioFile } from '../../core/types';
import { BUNDLED_HEIC_DECODER, heicUnsupported } from './heicSupport';

/**
 * Decode an image into a bitmap, upright, with the browser's own decoders.
 *
 * HEIC photos, which only Safari's image decoder reads, are tried in turn
 * with: the browser's image decoder; its HEVC video decoder through
 * WebCodecs (webcodecsHeic.ts); and libheif, only in builds made with
 * HEIC_DECODER=libheif (see README, "HEIC and patents"). Otherwise they fail
 * with a message saying where they can be opened.
 */
export async function decodeImage(input: StudioFile, options?: ImageBitmapOptions): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(input.blob, options);
  } catch (err) {
    if (input.kind !== 'heic') throw new Error(tm('tools.code.decode.couldDecodedImage', '"{{name}}" could not be decoded as an image', { name: input.name }), { cause: err });
  }
  return decodeHeicPhoto(input);
}

async function decodeHeicPhoto(input: StudioFile): Promise<ImageBitmap> {
  const bytes = new Uint8Array(await input.blob.arrayBuffer());
  const { decodeHeicWithWebCodecs } = await import('./webcodecsHeic');
  let canvas: Awaited<ReturnType<typeof decodeHeicWithWebCodecs>>;
  try {
    canvas = await decodeHeicWithWebCodecs(bytes);
  } catch (err) {
    throw new Error(tm('tools.code.decode.couldReadHeic', '"{{name}}" could not be read as a HEIC photo: {{problem}}', { name: input.name, problem: err instanceof Error ? err.message : String(err) }), { cause: err });
  }
  if (canvas) return createImageBitmap(canvas as unknown as OffscreenCanvas);

  if (BUNDLED_HEIC_DECODER === 'libheif') {
    const { decodeHeic } = await import('./heic');
    const { width, height, data } = await decodeHeic(bytes, input.name);
    // libheif returns the pixels in the photo's own colour space; convert them as the WebCodecs path does.
    const [{ planHeic }, { converterToSrgb, profileFromColr }] = await Promise.all([import('./heif'), import('./colour')]);
    try {
      const profile = profileFromColr(planHeic(bytes).colour);
      if (profile) converterToSrgb(profile)?.(data);
    } catch {
      /* A layout this reader doesn't know (libheif reads more): keep the colours as decoded. */
    }
    return createImageBitmap(new ImageData(data, width, height));
  }
  throw new Error(`"${input.name}": ${heicUnsupported()}`);
}
