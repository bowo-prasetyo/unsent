import { BRAND_NAME, LOCKUP, WORDMARK, markShapes } from '../brand/brand';

const MARK = markShapes('standard');

/** The Unsent lockup, inline so the wordmark follows the theme's text colour. */
export function Logo({ height = 30 }: { height?: number }) {
  return (
    <svg
      className="logo"
      role="img"
      aria-label={BRAND_NAME}
      viewBox={`0 0 ${LOCKUP.width} ${LOCKUP.height}`}
      height={height}
      width={Math.round((LOCKUP.width * height) / LOCKUP.height)}
    >
      <g dangerouslySetInnerHTML={{ __html: MARK }} />
      <path transform={LOCKUP.wordmarkTransform} fill="currentColor" d={WORDMARK.d} />
    </svg>
  );
}
