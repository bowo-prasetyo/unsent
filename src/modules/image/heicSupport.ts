import { tm } from '../../i18n/messages';
import { canDecodeHevc } from './webcodecsHeic';

/** Which HEIC decoder this build ships besides the browser's own: set by HEIC_DECODER at build time (vite.config.ts). */
declare const __HEIC_DECODER__: string;
export const BUNDLED_HEIC_DECODER: 'libheif' | null = typeof __HEIC_DECODER__ === 'string' && __HEIC_DECODER__ === 'libheif' ? 'libheif' : null;

/** Shown when a HEIC photo can't be opened here. */
export const heicUnsupported = () =>
  tm(
    'tools.code.heic.unsupported',
    'This browser can’t open HEIC photos. Safari can, and so can Chrome and Edge on most Mac, Windows and Android devices. On an iPhone you can also take photos as JPEG: Settings → Camera → Formats → Most Compatible.',
  );

/** A tiny HEIC photo (src/modules/image/fixtures/photo.heic), to ask the browser whether it can decode HEIC itself. */
const SAMPLE = 'AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAAAb5tZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAADRpbG9jAAAAAERAAAIAAQAAAAAB4gABAAAAAAAAAzsAAgAAAAAFHQABAAAAAAAAALAAAAA4aWluZgAAAAAAAgAAABVpbmZlAgAAAAABAABodmMxAAAAABVpbmZlAgAAAQACAABFeGlmAAAAAA5waXRtAAAAAAABAAAA/WlwcnAAAADdaXBjbwAAAHZodmNDAQNwAAAAkAAAAAAAHvAA/P34+AAADwNgAAEAGEABDAH//wNwAAADAJAAAAMAAAMAHroCQGEAAQAqQgEBA3AAAAMAkAAAAwAAAwAeoCCBBZbq5Ka5uAhoMCAAAAMDIAAAAwAhYgABAAZEAcFzwIkAAAATY29scm5jbHgAAQANAAaAAAAAFGlzcGUAAAAAAAAAQAAAAEAAAAAoY2xhcAAAAEAAAAABAAAAMAAAAAEAAAAAAAAAAv////AAAAACAAAAEHBpeGkAAAAAAwgICAAAABhpcG1hAAAAAAAAAAEAAQWBAgMFhAAAABppcmVmAAAAAAAAAA5jZHNjAAIAAQABAAAD821kYXQAAAM3KAGvBjg9Mh56/jp3RPgSrXTfh784F/q+bDzrgR3u6o8AX2DizQMCZCRUjnJtuR3Ez4U0CPaThv/lVrBnKDD6XvuBqNUgmRcwZd5Xld+YHIZbJXLpxSpSuwIo4bv8yfzNRIdgpkPQnf1BdXRYbs876fvyGc3RK8cZ8coMqv+tmSaZO5cS+fasSBvHbZ8ach7svOEdLbgr04YZw5h8Bk3lnlA4mRGYHKBpzLp/Xucx4cqaSzGBKY6KQTnpOwyERhMTTowPbm6X0XojisLLSKuA1DD54aqBtY8wyKXPw0qmWTLXu8E0yWf3C8ncELGrd9aegI+dIlXmUGewP1gdt9QyZHk0KND9mePzVh64ttDXaWyHyELp2LA1cFqUwqKP8jVNH/QRM4aSVikCL9MONs8CH7jd7VWj+UYe+OOj2IDjA/2M87z8VNDv1C2CRrjj1Df44eGIbVTl8F55UfoBzUgvFXqLY4dQngjIG2dCga1N6tSwv0MXJo3OS6C+1BPIS2wMg8uoqERgGt6idNA+91/EL+IRVLcQWvJBXsB/UHXRnJ7HumvY1k/PeIoLi0euwbjXOFDVVb1ly1MP+uKEoVlQwn+QPIHRUuY8FGX9eh7XEzKQ/+Jerv2uuJX0qrrPJH5VycFq/YcuFMUzt6jJv4CZRLt/b9VJT/7OHNEWk2eSeneEmzp0MV0eibM0rjEj9b7Mjyx+R1fxfCMZlFUAvF5VBRknIcZV1qPAVInUpwuwrrr1ey6ePxREJ6yJffztZ/A8NdZfu63CyHzCBZ6wjOumGDm+ntMA8ygGYos0yhPZbT4HQfQNNS/9393d+/scqhnPUmIMm/kGwmrnlA6msObZvvlT6vtPoQXdN7fcXlfm8QnT/wWg+waF/j8lF/QZ31RTqA1aPEoifi43fjNeAwl+DzNQSOFEnGem5MWTn8v8cma4y88OdRhcIEp0/Ygw4QaJVu97Aoyb0aNSf2/3IPeo2FuvkYbfo5xwTQg54J0w44nOvgWJFROicgz4m6IMR++3f/1rrifhEWSONO4Pv+v54ZYNBbn6X3vrGdhhDXk9dZHZPp/zxjOpuT8+wda47ucGXWl4/ef+8AAAAAZFeGlmAABNTQAqAAAACAADAQ8AAgAAAA4AAAAyARIAAwAAAAEAAQAAiCUABAAAAAEAAABAAAAAAFVuc2VudFRlc3RDYW0AAAQAAQACAAAAAk4AAAAAAgAFAAAAAwAAAHYAAwACAAAAAkUAAAAABAAFAAAAAwAAAI4AAAAAAAAANAAAAAEAAAAWAAAAAQAAAAAAAAABAAAABAAAAAEAAAA1AAAAAQAAAAAAAAAB';

let cached: Promise<boolean> | null = null;

/**
 * Whether HEIC photos can be opened in this browser: by its own image
 * decoder (Safari), its HEVC video decoder (WebCodecs: Chrome and Edge on
 * most devices), or a decoder included in this build.
 */
export function canOpenHeic(): Promise<boolean> {
  cached ??= (async () => {
    if (BUNDLED_HEIC_DECODER) return true;
    try {
      const bytes = Uint8Array.from(atob(SAMPLE), (c) => c.charCodeAt(0));
      (await createImageBitmap(new Blob([bytes], { type: 'image/heic' }))).close();
      return true;
    } catch {
      return canDecodeHevc();
    }
  })();
  return cached;
}
