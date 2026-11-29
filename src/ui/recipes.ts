import type { Recipe } from '../core/pipeline';

/** Built-in starting points; the first mirrors the example in the spec. */
export const PRESET_RECIPES: Recipe[] = [
  {
    id: 'preset.web-photos',
    name: 'Web-ready photos (1920×1080 WebP)',
    steps: [
      { opId: 'image.resize', params: { width: 1920, height: 1080, fit: 'contain', enlarge: false, quality: 90, metadata: 'strip' } },
      { opId: 'image.convert', params: { format: 'webp', quality: 80, background: '#ffffff', metadata: 'strip' } },
    ],
  },
  {
    id: 'preset.share-photos',
    name: 'Share photos privately (strip location, 2048px JPEG)',
    steps: [
      { opId: 'image.resize', params: { width: 2048, height: 2048, fit: 'contain', enlarge: false, quality: 85, metadata: 'strip' } },
      { opId: 'image.convert', params: { format: 'jpeg', quality: 85, background: '#ffffff', metadata: 'strip' } },
    ],
  },
  {
    id: 'preset.merge-reverse',
    name: 'Merge PDFs, then reverse page order',
    steps: [
      { opId: 'pdf.merge', params: { fileName: 'merged.pdf' } },
      { opId: 'pdf.reorder', params: { pages: 'last-1' } },
    ],
  },
];
