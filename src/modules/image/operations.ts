import { IMAGE_KINDS, type OperationDef, type ParamDef, type ParamValues } from '../../core/types';
import type { ImageJob } from './canvas';
import type { FitMode } from './geometry';
import { outputFormatFor } from './formats';

/** Canvas code is loaded on first use, inside the worker. */
const canvas = () => import('./canvas');

const MODULE = 'image';
const accepts = IMAGE_KINDS;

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
  validate: (v) => (/^#[0-9a-f]{6}$/i.test(v) ? null : 'Use a hex colour such as #ffffff'),
  visibleWhen: (v) => v.format === 'jpeg',
};

const formatOptions = [
  { value: 'same', label: 'Same as input' },
  { value: 'webp', label: 'WebP' },
  { value: 'jpeg', label: 'JPEG' },
  { value: 'png', label: 'PNG' },
] as const;

function job(params: ParamValues, format: ImageJob['format'], resize?: ImageJob['resize']): ImageJob {
  return {
    resize,
    format,
    quality: Number(params.quality ?? 80) / 100,
    background: String(params.background ?? '#ffffff'),
    metadata: params.metadata === 'strip' ? 'strip' : 'keep',
  };
}

export const resizeImage: OperationDef = {
  id: 'image.resize',
  module: MODULE,
  title: 'Resize images',
  description: 'Scale images to fit, cover or fill a size. Leave a side at 0 to keep the aspect ratio.',
  keywords: ['scale', 'dimensions', 'shrink', 'enlarge', 'thumbnail', 'width', 'height'],
  accepts,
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
    { key: 'enlarge', type: 'boolean', label: 'Allow enlarging smaller images', default: false },
    { ...qualityParam, default: 90 },
    metadataParam,
  ],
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
  description: 'Convert between PNG, JPEG and WebP. Reads GIF, BMP and AVIF too.',
  keywords: ['format', 'png to jpg', 'jpg to png', 'webp', 'to webp', 'avif', 'bmp', 'gif', 'change format'],
  accepts,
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
    { ...qualityParam, visibleWhen: notPng },
    backgroundParam,
    metadataParam,
  ],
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
  ],
  outputKind: (input, params) => outputFormatFor(input, String(params.format)),
  async run([input], params, ctx) {
    const format = outputFormatFor(input!.kind, String(params.format));
    const out = await (await canvas()).processImage(input!, job(params, format), ctx);
    // Re-encoding an already-optimised file can make it bigger; keep the original then.
    // Never when metadata must be removed: the original still carries it (e.g. GPS location).
    if (format === input!.kind && out.blob.size >= input!.blob.size) {
      if (params.metadata !== 'strip') {
        ctx.warn('Some files were already well compressed and were kept as they were.');
        return [input!];
      }
      ctx.warn('Some files got slightly larger because their metadata had to be removed by re-encoding them.');
    }
    return [out];
  },
};

export const imageOperations: OperationDef[] = [resizeImage, convertImage, compressImage];
