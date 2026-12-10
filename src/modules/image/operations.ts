import { tm } from '../../i18n/messages';
import type { InputInfo } from '../../core/memory';
import { REPORT_FORMAT_PARAM } from '../../core/report';
import { IMAGE_KINDS, type OperationDef, type ParamDef, type ParamValues } from '../../core/types';
import type { ImageJob } from './canvas';
import type { FitMode } from './geometry';
import { outputFormatFor } from './formats';
import { parseRatio } from './canvasLayout';
import type { WatermarkLayout } from './watermarkLayout';

/** Canvas code is loaded on first use, inside the worker. */
const canvas = () => import('./canvas');

const MODULE = 'image';

/**
 * Decoding makes a full RGBA bitmap (4 bytes per pixel); drawing, halving steps
 * and encoding hold up to three more copies. Without known dimensions, assume a
 * compressed image expands about 20×.
 */
const imageMemory = (inputs: InputInfo[], params: ParamValues) => {
  const i = inputs[0];
  if (!i) return 0;
  if (i.kind === 'svg') {
    // Drawn at the size asked for: the resize box, or its own size times the scale.
    const box = Number(params.width ?? 0) * Number(params.height ?? 0);
    const scale = Number(params.scale ?? 1);
    const pixels = box > 0 ? box : (i.pixels ?? 300 * 150) * scale * scale;
    return pixels * 4 * 4 + i.size * 4;
  }
  return i.pixels ? i.pixels * 4 * 4 + i.size * 2 : i.size * 20;
};
const accepts = IMAGE_KINDS;
/** Resize and Convert also draw SVG images into pixels. */
const acceptsSvg = [...IMAGE_KINDS, 'svg'] as const;

const scaleParam: ParamDef = {
  key: 'scale',
  type: 'select',
  label: 'SVG size',
  help: 'SVG images are drawn at their own size, or larger to stay sharp on high-resolution screens.',
  default: '1',
  options: [
    { value: '1', label: 'Own size (1×)' },
    { value: '2', label: 'Twice (2×)' },
    { value: '3', label: 'Three times (3×)' },
    { value: '4', label: 'Four times (4×)' },
  ],
  visibleWhen: (_v, kinds) => kinds.includes('svg'),
};

const notPng = (v: ParamValues) => v.format !== 'png';

const qualityParam: ParamDef = {
  key: 'quality',
  type: 'number',
  label: 'Quality',
  help: 'Higher is better quality and larger files. Ignored for PNG.',
  default: 80,
  min: 1,
  max: 100,
  step: 1,
  integer: true,
  unit: '%',
};

const metadataParam: ParamDef = {
  key: 'metadata',
  type: 'select',
  label: 'Metadata',
  help: 'EXIF (camera, date, GPS location) and colour profile. Strip it before sharing photos publicly.',
  default: 'keep',
  options: [
    { value: 'keep', label: 'Keep where possible' },
    { value: 'strip', label: 'Remove' },
  ],
};

const backgroundParam: ParamDef = {
  key: 'background',
  type: 'text',
  label: 'Background',
  help: 'Fills transparent areas when saving as JPEG.',
  default: '#ffffff',
  validate: (v) => (/^#[0-9a-f]{6}$/i.test(v) ? null : tm('tools.code.hexColour', 'Use a hex colour such as #ffffff')),
  visibleWhen: (v) => v.format === 'jpeg',
};

const formatOptions = [
  { value: 'same', label: 'Same as input' },
  { value: 'webp', label: 'WebP' },
  { value: 'jpeg', label: 'JPEG' },
  { value: 'png', label: 'PNG' },
  { value: 'avif', label: 'AVIF (smallest, slower)' },
] as const;

const encoderParam = (defaultValue: 'browser' | 'wasm'): ParamDef => ({
  key: 'encoder',
  type: 'select',
  label: 'Encoder',
  help: 'Smallest uses MozJPEG and OxiPNG: JPEGs about a third smaller, PNGs about 40% smaller, but slower.',
  default: defaultValue,
  options: [
    { value: 'browser', label: 'Fast' },
    { value: 'wasm', label: 'Smallest files' },
  ],
  visibleWhen: (v) => v.format !== 'avif',
});

function job(params: ParamValues, format: ImageJob['format'], resize?: ImageJob['resize']): ImageJob {
  return {
    scale: Number(params.scale ?? 1) || 1,
    resize,
    format,
    quality: Number(params.quality ?? 80) / 100,
    background: String(params.background ?? '#ffffff'),
    metadata: params.metadata === 'strip' ? 'strip' : 'keep',
    encoder: params.encoder === 'wasm' ? 'wasm' : 'browser',
  };
}

export const resizeImage: OperationDef = {
  id: 'image.resize',
  module: MODULE,
  title: 'Resize images',
  description: 'Scale images to fit, cover or fill a size. Leave a side at 0 to keep the aspect ratio. SVG images are drawn at that size, so they stay sharp.',
  keywords: ['scale', 'dimensions', 'shrink', 'enlarge', 'thumbnail', 'width', 'height', 'svg'],
  accepts: acceptsSvg,
  cardinality: 'each',
  requiresDom: true,
  params: [
    { key: 'width', type: 'number', label: 'Width', default: 1920, min: 0, max: 16384, integer: true, unit: 'px', help: '0 = auto' },
    { key: 'height', type: 'number', label: 'Height', default: 1080, min: 0, max: 16384, integer: true, unit: 'px', help: '0 = auto' },
    {
      key: 'fit',
      type: 'select',
      label: 'Fit',
      default: 'contain',
      options: [
        { value: 'contain', label: 'Fit inside (keep aspect ratio)' },
        { value: 'cover', label: 'Cover and crop centre' },
        { value: 'fill', label: 'Stretch to exact size' },
      ],
    },
    { key: 'enlarge', type: 'boolean', label: 'Allow enlarging smaller images', help: 'SVG images are always drawn at the size asked for.', default: false },
    { ...qualityParam, default: 90 },
    metadataParam,
    encoderParam('browser'),
  ],
  memory: imageMemory,
  outputKind: (input) => outputFormatFor(input, 'same'),
  async run([input], params, ctx) {
    const resize = {
      width: Number(params.width),
      height: Number(params.height),
      fit: params.fit as FitMode,
      enlarge: Boolean(params.enlarge),
    };
    return [await (await canvas()).processImage(input!, job(params, outputFormatFor(input!.kind, 'same'), resize), ctx)];
  },
};

export const convertImage: OperationDef = {
  id: 'image.convert',
  module: MODULE,
  title: 'Convert images',
  description: 'Convert between PNG, JPEG, WebP and AVIF. Reads GIF, BMP and SVG too.',
  keywords: ['format', 'png to jpg', 'jpg to png', 'webp', 'to webp', 'avif', 'bmp', 'gif', 'svg', 'svg to png', 'change format'],
  accepts: acceptsSvg,
  cardinality: 'each',
  requiresDom: true,
  params: [
    {
      key: 'format',
      type: 'select',
      label: 'Convert to',
      default: 'webp',
      options: formatOptions.filter((o) => o.value !== 'same'),
    },
    scaleParam,
    { ...qualityParam, visibleWhen: notPng },
    backgroundParam,
    metadataParam,
    encoderParam('browser'),
  ],
  memory: imageMemory,
  outputKind: (input, params) => outputFormatFor(input, String(params.format)),
  async run([input], params, ctx) {
    return [await (await canvas()).processImage(input!, job(params, outputFormatFor(input!.kind, String(params.format))), ctx)];
  },
};

export const compressImage: OperationDef = {
  id: 'image.compress',
  module: MODULE,
  title: 'Compress images',
  description: 'Make images smaller by re-encoding at a lower quality. Already well-compressed images are kept as they are, unless their metadata has to be removed.',
  keywords: ['optimize', 'reduce', 'smaller', 'file size', 'shrink', 'kb'],
  accepts,
  cardinality: 'each',
  requiresDom: true,
  params: [
    { key: 'format', type: 'select', label: 'Output format', default: 'same', options: formatOptions },
    { ...qualityParam, default: 70, visibleWhen: notPng },
    { ...backgroundParam, visibleWhen: (v) => v.format === 'jpeg' },
    metadataParam,
    encoderParam('wasm'),
  ],
  memory: imageMemory,
  outputKind: (input, params) => outputFormatFor(input, String(params.format)),
  async run([input], params, ctx) {
    const format = outputFormatFor(input!.kind, String(params.format));
    const out = await (await canvas()).processImage(input!, job(params, format), ctx);
    // Re-encoding an already-optimised file can make it bigger; keep the original then.
    // Never when metadata must be removed: the original still carries it (e.g. GPS location).
    if (format === input!.kind && out.blob.size >= input!.blob.size) {
      if (params.metadata !== 'strip') {
        ctx.warn(tm('tools.code.image.someFilesWere', 'Some files were already well compressed and were kept as they were.'));
        return [input!];
      }
      ctx.warn(tm('tools.code.image.someFilesGot', 'Some files got slightly larger because their metadata had to be removed by re-encoding them.'));
    }
    return [out];
  },
};

/** The canvas shapes offered by Fit on canvas. */
export const CANVAS_RATIOS = ['1:1', '4:5', '3:4', '2:3', '4:3', '3:2', '16:9'] as const;

export const canvasImage: OperationDef = {
  id: 'image.canvas',
  module: MODULE,
  title: 'Fit on canvas',
  description: 'Centre each photo on a square or other canvas with a plain background, without cropping it. Optionally trim plain borders first and keep files under a size, as online shops ask.',
  keywords: ['square', 'pad', 'padding', 'canvas', 'white background', 'product photo', 'marketplace', 'instagram', '1:1', 'aspect ratio', 'letterbox', 'border', 'trim', 'shop'],
  accepts,
  cardinality: 'each',
  requiresDom: true,
  params: [
    {
      key: 'ratio',
      type: 'select',
      label: 'Shape',
      default: '1:1',
      options: [
        { value: '1:1', label: 'Square (1:1)' },
        { value: '4:5', label: 'Portrait (4:5)' },
        { value: '3:4', label: 'Portrait (3:4)' },
        { value: '2:3', label: 'Portrait (2:3)' },
        { value: '4:3', label: 'Landscape (4:3)' },
        { value: '3:2', label: 'Landscape (3:2)' },
        { value: '16:9', label: 'Widescreen (16:9)' },
      ],
    },
    { key: 'size', type: 'number', label: 'Size', help: 'The canvas’s longest side. 0 = as large as the photo needs.', default: 0, min: 0, max: 16384, integer: true, unit: 'px' },
    { key: 'margin', type: 'number', label: 'Margin', help: 'Space left free on each side.', default: 0, min: 0, max: 40, integer: true, unit: '%' },
    {
      key: 'trim',
      type: 'boolean',
      label: 'Trim plain borders first',
      help: 'Removes a border of one colour around the photo, so the subject is centred and fills the canvas.',
      default: false,
    },
    {
      key: 'enlarge',
      type: 'boolean',
      label: 'Enlarge smaller photos to fill the size',
      help: 'Otherwise a small photo keeps its size and the canvas is made smaller to fit it.',
      default: false,
      visibleWhen: (v) => Number(v.size) > 0,
    },
    { key: 'format', type: 'select', label: 'Output format', default: 'jpeg', options: formatOptions },
    {
      key: 'transparent',
      type: 'boolean',
      label: 'Transparent background',
      help: 'Leaves the canvas see-through instead of filling it. Not for JPEG.',
      default: false,
      visibleWhen: (v) => v.format !== 'jpeg',
    },
    { ...backgroundParam, help: 'The canvas colour.', visibleWhen: (v) => v.format === 'jpeg' || !v.transparent },
    { ...qualityParam, default: 90, visibleWhen: notPng },
    {
      key: 'maxSize',
      type: 'number',
      label: 'Maximum file size',
      help: '0 = no limit. Quality is lowered as little as needed to stay under it.',
      default: 0,
      min: 0,
      max: 1048576,
      integer: true,
      unit: 'KB',
      visibleWhen: notPng,
    },
    // Product photos taken at home often carry their GPS location.
    { ...metadataParam, default: 'strip' },
    encoderParam('browser'),
  ],
  memory: (inputs, params) => {
    const size = Number(params.size ?? 0);
    const canvasPixels = size > 0 ? size * size : (inputs[0]?.pixels ?? 0) * 2;
    // The decoded photo, a copy to look for a border, and the canvas twice (drawing and encoding).
    return imageMemory(inputs, params) + (inputs[0]?.pixels ?? 0) * 4 + canvasPixels * 4 * 2;
  },
  outputKind: (input, params) => outputFormatFor(input, String(params.format)),
  async run([input], params, ctx) {
    const format = outputFormatFor(input!.kind, String(params.format));
    const ratio = parseRatio(String(params.ratio)) ?? [1, 1];
    return [
      await (await canvas()).processImage(
        input!,
        {
          ...job(params, format),
          canvas: {
            ratio,
            size: Number(params.size ?? 0),
            margin: Number(params.margin ?? 0) / 100,
            enlarge: Boolean(params.enlarge),
            trim: Boolean(params.trim),
            transparent: Boolean(params.transparent) && format !== 'jpeg',
          },
          maxBytes: Number(params.maxSize ?? 0) * 1024,
        },
        ctx,
      ),
    ];
  },
};

const hexColour = (v: string) => (/^#[0-9a-f]{6}$/i.test(v) ? null : tm('tools.code.hexColour', 'Use a hex colour such as #ffffff'));

export const watermarkImage: OperationDef = {
  id: 'image.watermark',
  module: MODULE,
  title: 'Add a watermark',
  description: 'Add text or a logo to photos: in a corner, in the middle, or repeated across the whole picture so it can’t be cropped off. Mark a copy of an ID card with what it is for.',
  keywords: ['watermark', 'logo', 'copyright', 'stamp', 'text on image', 'overlay', 'protect photos', 'id card', 'ktp', 'passport', 'brand'],
  accepts,
  cardinality: 'each',
  requiresDom: true,
  params: [
    {
      key: 'kind',
      type: 'select',
      label: 'Watermark',
      default: 'text',
      options: [
        { value: 'text', label: 'Text' },
        { value: 'logo', label: 'Logo' },
      ],
    },
    {
      key: 'text',
      type: 'text',
      label: 'Text',
      default: '',
      placeholder: '© Your name, or “For bank account opening only”',
      validate: (v, values) => {
        if (values?.kind === 'logo') return null;
        if (!v.trim()) return tm('tools.code.watermark.noText', 'Type the text of the watermark.');
        return v.length > 200 ? tm('tools.code.watermark.longText', 'Keep the watermark under 200 characters.') : null;
      },
      visibleWhen: (v) => v.kind !== 'logo',
    },
    {
      key: 'logo',
      type: 'image',
      label: 'Logo',
      help: 'PNG with a transparent background works best. Up to 1 MB; kept with saved workflows.',
      default: '',
      maxBytes: 1024 * 1024,
      validate: (v, values) => (values?.kind === 'logo' && !v ? tm('tools.code.watermark.noLogo', 'Choose a logo image.') : null),
      visibleWhen: (v) => v.kind === 'logo',
    },
    {
      key: 'layout',
      type: 'select',
      label: 'Position',
      default: 'bottom-right',
      options: [
        { value: 'bottom-right', label: 'Bottom right' },
        { value: 'bottom-left', label: 'Bottom left' },
        { value: 'top-right', label: 'Top right' },
        { value: 'top-left', label: 'Top left' },
        { value: 'center', label: 'Centre' },
        { value: 'tiled', label: 'Repeated across the picture' },
      ],
    },
    { key: 'size', type: 'number', label: 'Size', help: 'Height, as a share of the picture’s shorter side.', default: 6, min: 1, max: 50, integer: true, unit: '%' },
    { key: 'opacity', type: 'number', label: 'Opacity', help: 'Lower lets more of the picture show through.', default: 50, min: 5, max: 100, integer: true, unit: '%' },
    { key: 'colour', type: 'text', label: 'Colour', help: 'A thin outline keeps it readable on light and dark photos.', default: '#ffffff', validate: hexColour, visibleWhen: (v) => v.kind !== 'logo' },
    { key: 'format', type: 'select', label: 'Output format', default: 'same', options: formatOptions },
    { ...qualityParam, default: 90, visibleWhen: notPng },
    backgroundParam,
    metadataParam,
    encoderParam('browser'),
  ],
  memory: (inputs, params) => imageMemory(inputs, params) + String(params.logo ?? '').length * 8,
  outputKind: (input, params) => outputFormatFor(input, String(params.format)),
  async run([input], params, ctx) {
    const format = outputFormatFor(input!.kind, String(params.format));
    return [
      await (await canvas()).processImage(
        input!,
        {
          ...job(params, format),
          watermark: {
            kind: params.kind === 'logo' ? 'logo' : 'text',
            text: String(params.text ?? ''),
            logo: String(params.logo ?? ''),
            layout: String(params.layout) as WatermarkLayout,
            size: Number(params.size),
            opacity: Number(params.opacity) / 100,
            colour: String(params.colour),
          },
        },
        ctx,
      ),
    ];
  },
};

export const replaceBackground: OperationDef = {
  id: 'image.background',
  module: MODULE,
  title: 'Replace a plain background',
  description: 'Make the plain backdrop of product photos pure white, another colour or transparent. For photos taken against a white sheet, wall or light box; nothing is uploaded.',
  keywords: ['background', 'remove background', 'white background', 'transparent background', 'cut out', 'cutout', 'product photo', 'backdrop', 'amazon', 'marketplace', 'shop', 'png'],
  accepts,
  cardinality: 'each',
  requiresDom: true,
  params: [
    {
      key: 'fill',
      type: 'select',
      label: 'New background',
      default: 'colour',
      options: [
        { value: 'colour', label: 'A colour' },
        { value: 'transparent', label: 'Transparent' },
      ],
    },
    { key: 'colour', type: 'text', label: 'Colour', help: 'Pure white, #ffffff, is what Amazon asks for in main product images.', default: '#ffffff', validate: hexColour, visibleWhen: (v) => v.fill !== 'transparent' },
    {
      key: 'tolerance',
      type: 'number',
      label: 'Tolerance',
      help: 'How different from the backdrop a colour may be and still be removed. Raise it for shadows and uneven light; lower it if parts of the product disappear.',
      default: 12,
      min: 1,
      max: 50,
      integer: true,
      unit: '%',
    },
    { key: 'holes', type: 'boolean', label: 'Also remove the background inside gaps', help: 'Such as inside a mug handle. May remove white parts of the product too.', default: false },
    { key: 'smooth', type: 'boolean', label: 'Smooth edges', help: 'Blends the outline, and takes the backdrop’s colour out of it.', default: true },
    { key: 'format', type: 'select', label: 'Output format', help: 'A transparent background is saved as PNG when the photo would be a JPEG.', default: 'same', options: formatOptions },
    { ...qualityParam, default: 90, visibleWhen: notPng },
    { ...metadataParam, default: 'strip' },
    encoderParam('browser'),
  ],
  memory: (inputs, params) => imageMemory(inputs, params) + (inputs[0]?.pixels ?? inputs[0]?.size ?? 0) * 16,
  outputKind: (input, params) => backgroundFormat(input, params),
  async run([input], params, ctx) {
    const format = backgroundFormat(input!.kind, params);
    const fill = params.fill === 'transparent' ? null : String(params.colour ?? '#ffffff');
    return [
      await (await canvas()).processImage(
        input!,
        {
          ...job(params, format),
          background: fill ?? '#ffffff',
          backdrop: { fill, tolerance: Number(params.tolerance ?? 12), holes: Boolean(params.holes), smooth: params.smooth !== false },
        },
        ctx,
      ),
    ];
  },
};

/** The output format, except that a transparent background can't be a JPEG. */
function backgroundFormat(input: Parameters<typeof outputFormatFor>[0], params: ParamValues) {
  const format = outputFormatFor(input, String(params.format));
  return params.fill === 'transparent' && format === 'jpeg' ? 'png' : format;
}

export const stripImageMetadata: OperationDef = {
  id: 'image.strip-metadata',
  module: MODULE,
  title: 'Remove photo metadata',
  description: 'Remove GPS location, camera details and other hidden data from JPEG, PNG and WebP images without re-compressing them: the picture stays exactly the same.',
  keywords: ['remove exif', 'strip metadata', 'gps', 'location', 'privacy', 'clean photo', 'exif remover', 'xmp', 'lossless'],
  accepts: ['jpeg', 'png', 'webp'],
  cardinality: 'each',
  params: [
    {
      key: 'keepOrientation',
      type: 'boolean',
      label: 'Keep orientation',
      help: 'Phone photos often rely on it to display upright. Only this one value is kept.',
      default: true,
    },
    {
      key: 'keepColorProfile',
      type: 'boolean',
      label: 'Keep colour profile',
      help: 'Removing it can change how colours look. It contains no personal data.',
      default: true,
    },
  ],
  // Container edits only: the file plus a rewritten copy.
  memory: ([i]) => (i?.size ?? 0) * 3,
  outputKind: (input) => input,
  async run([input], params, ctx) {
    const { stripMetadata, removedName } = await import('./stripMetadata');
    const bytes = new Uint8Array(await input!.blob.arrayBuffer());
    let result;
    try {
      result = stripMetadata(input!.kind as 'jpeg' | 'png' | 'webp', bytes, {
        keepOrientation: Boolean(params.keepOrientation),
        keepColorProfile: Boolean(params.keepColorProfile),
      });
    } catch (err) {
      throw new Error(tm('tools.code.image.couldRead', '"{{name}}" could not be read: {{problem}}', { name: input!.name, problem: err instanceof Error ? err.message : String(err) }));
    }
    if (result.removed.length === 0) {
      ctx.warn(tm('tools.code.image.someImagesHad', 'Some images had no metadata to remove and are unchanged.'));
      return [input!];
    }
    // One message per kind of data, so a batch summary reads "Removed GPS location", not 200 lines.
    for (const r of result.removed) ctx.warn(tm('tools.code.image.removed', 'Removed {{what}}.', { what: removedName(r) }));
    return [{ ...input!, blob: new Blob([result.bytes as Uint8Array<ArrayBuffer>], { type: input!.blob.type }) }];
  },
};

export const findDuplicateImages: OperationDef = {
  id: 'image.duplicates',
  module: MODULE,
  title: 'Find duplicate photos',
  description: 'Find copies of the same photo, even resized or saved in another format, and keep one of each. Or get a list of them, and keep every file.',
  keywords: ['duplicate', 'duplicates', 'dedupe', 'deduplicate', 'remove duplicates', 'duplicate finder', 'same photo', 'similar photos', 'copies', 'clean up photos'],
  accepts,
  cardinality: 'all-to-many',
  minInputs: 2,
  requiresDom: true,
  params: [
    {
      key: 'match',
      type: 'select',
      label: 'Find',
      default: 'same',
      options: [
        { value: 'exact', label: 'Identical files only' },
        { value: 'same', label: 'The same picture, at any size or in any format' },
        { value: 'similar', label: 'Also near-identical shots (bursts, retakes)' },
      ],
    },
    {
      key: 'output',
      type: 'select',
      label: 'Result',
      default: 'unique',
      options: [
        { value: 'unique', label: 'The photos, without the extra copies' },
        { value: 'copies', label: 'Only the extra copies' },
        { value: 'report', label: 'A list of the copies (keeps every file)' },
      ],
    },
    {
      key: 'prefer',
      type: 'select',
      label: 'Of each set of copies, keep',
      default: 'largest',
      options: [
        { value: 'largest', label: 'The largest (most pixels, then largest file)' },
        { value: 'first', label: 'The first in the list' },
      ],
    },
    { ...REPORT_FORMAT_PARAM, visibleWhen: (v) => v.output === 'report' },
  ],
  // One photo at a time: its file, its decoded pixels and a small copy to measure.
  memory: (inputs) => Math.max(0, ...inputs.map((i) => (i.pixels ? i.pixels * 4 + i.size * 2 : i.size * 20))),
  outputKind: (input, params) => (params.output === 'report' ? (params.format === 'json' ? 'json' : 'csv') : input),
  async run(inputs, params, ctx) {
    return (await import('./findDuplicates')).findDuplicates(inputs, params, ctx);
  },
};

export const imageOperations: OperationDef[] = [resizeImage, convertImage, compressImage, canvasImage, replaceBackground, watermarkImage, stripImageMetadata, findDuplicateImages];
