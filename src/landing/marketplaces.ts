import type { ParamValues } from '../core/types';

/**
 * Photo presets for online marketplaces: Fit on canvas (image.canvas) set to
 * what each marketplace asks of product photos. Each has its own landing page
 * (landings.ts), e.g. /tools/shopee-product-image-size.
 *
 * Marketplaces change their rules and rarely publish them in one place, and
 * sellers' guides disagree. So each preset is a conservative choice that
 * satisfies every figure found in its sources, and records them and the day
 * they were checked. marketplaces.test.ts fails a year after `checked`:
 * look again, update the figures and the date. Unsent is not affiliated with
 * any of them; their names only say what a preset is for.
 */
export interface Marketplace {
  /** Landing page slug. */
  slug: string;
  /** The marketplace's name, as it writes it. */
  name: string;
  /** The page's title: what sellers search for. */
  title: string;
  /** Square canvas size in pixels. */
  size: number;
  /** The file-size limit applied, in KB (0 = none). */
  maxKB: number;
  /** What the sources say, for the page (English; translated in the catalogues). */
  rule: string;
  /** Settings for image.canvas beyond the shared ones (MARKETPLACE_PARAMS). */
  params?: ParamValues;
  /** Where the figures come from. `official` marks the marketplace's own help pages. */
  sources: { url: string; official: boolean }[];
  /** When the sources were last read (YYYY-MM-DD). */
  checked: string;
}

/** Shared by every preset: square JPEG, enlarged to the size if smaller, MozJPEG, metadata removed. */
export const MARKETPLACE_PARAMS: ParamValues = { ratio: '1:1', enlarge: true, format: 'jpeg', encoder: 'wasm', metadata: 'strip' };

export const MARKETPLACES: Marketplace[] = [
  {
    slug: 'shopee-product-image-size',
    name: 'Shopee',
    title: 'Shopee product image size',
    size: 1024,
    maxKB: 2048,
    rule: 'Shopee asks for square photos of at least 500 × 500 pixels, in JPG or PNG; seller guides give 2 MB as the largest file (some say 5 MB).',
    sources: [
      { url: 'https://ginee.com/my/insights/shopee-product-image-size', official: false },
      { url: 'https://golocad.com/blog/sellers-guide-to-shopee-product-images/', official: false },
    ],
    checked: '2026-12-10',
  },
  {
    slug: 'tokopedia-product-image-size',
    name: 'Tokopedia',
    title: 'Tokopedia product image size',
    size: 1200,
    maxKB: 5120,
    rule: 'Tokopedia accepts product photos up to 5 MB, from 300 × 300 to 2048 × 2048 pixels, and suggests at least 700 × 700.',
    sources: [
      { url: 'https://www.tokopedia.com/help/article/a-0603', official: true },
      { url: 'https://umkmdkerens.depok.go.id/cms/api/Master/application/pdf/i1afu0ob2v6utt8k1712045048.pdf', official: false },
    ],
    checked: '2026-12-10',
  },
  {
    slug: 'lazada-product-image-size',
    name: 'Lazada',
    title: 'Lazada product image size',
    size: 1200,
    maxKB: 2048,
    rule: 'Seller guides for Lazada ask for square photos between 500 × 500 (some say 800 × 800) and 2000 × 2000 pixels, up to 2 MB, with a white background for the main photo.',
    sources: [
      { url: 'https://ginee.com/my/insights/lazada-product-image/', official: false },
      { url: 'https://support.channelengine.com/hc/en-us/articles/4409485398685-Lazada-marketplace-guide', official: false },
    ],
    checked: '2026-12-10',
  },
  {
    slug: 'tiktok-shop-product-image-size',
    name: 'TikTok Shop',
    title: 'TikTok Shop product image size',
    size: 1200,
    maxKB: 5120,
    rule: 'TikTok Shop takes square JPG or PNG product photos larger than 300 × 300 pixels and up to 5 MB; guides suggest 800 × 800 or more.',
    sources: [
      { url: 'https://support.aftership.com/en/articles/15326022-supported-image-formats-to-sync-product-listings-on-tiktok-shop', official: false },
      { url: 'https://www.rewarx.com/blogs/tiktok-shop-product-image-resolution-guide-for-sellers', official: false },
    ],
    checked: '2026-12-10',
  },
  {
    slug: 'amazon-product-image-size',
    name: 'Amazon',
    title: 'Amazon product image size',
    size: 2000,
    maxKB: 0,
    rule: 'Amazon wants main images of at least 1,000 pixels on the longest side (so buyers can zoom), at most 10,000, on a pure white background with the product filling about 85% of the picture.',
    // The main image: plain borders trimmed, so the product fills the picture, on pure white.
    params: { trim: true, margin: 2, background: '#ffffff' },
    sources: [
      { url: 'https://sellercentral.amazon.com/gp/help/external/G9FUUH87RBNXGKB7', official: true },
      { url: 'https://sellercentral.amazon.com/gp/help/external/G200498950', official: true },
    ],
    checked: '2026-12-10',
  },
  {
    slug: 'etsy-listing-photo-size',
    name: 'Etsy',
    title: 'Etsy listing photo size',
    size: 2000,
    maxKB: 0,
    rule: 'Etsy recommends listing photos at least 2000 pixels wide and tall; the first photo should be at least 635 pixels.',
    sources: [{ url: 'https://help.etsy.com/hc/articles/115015663347', official: true }],
    checked: '2026-12-10',
  },
];

/** The settings a marketplace's landing page presets on Fit on canvas. */
export const marketplaceParams = (m: Marketplace): ParamValues => ({ ...MARKETPLACE_PARAMS, size: m.size, maxSize: m.maxKB, ...m.params });
