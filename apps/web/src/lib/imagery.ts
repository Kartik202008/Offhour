import type { ProductDetail } from '@offhour/shared';

export type RailDisplayType = 'hanger-shirt' | 'hanger-trousers' | 'hanger-dress' | 'hanger-scarf' | 'plinth-shoes';

export interface CuratedGarmentMedia {
  cutoutSrc: string;
  editorialSrc: string;
  alt: string;
  displayType: RailDisplayType;
  editionCode: string;
  materialNote: string;
  originNote: string;
  careNote: string;
  silhouetteNote: string;
  /** Width & height ratio of the 3D draped garment plane in world units */
  worldWidth: number;
  worldHeight: number;
  /** Exact normalized Y (0=top, 1=bottom) where the brass hook apex sits (or shoe sole for plinth) */
  anchorFracY: number;
  /** Physical garment mass factor affecting spring pendulum sway (higher = heavier/calmer) */
  mass: number;
  /** Subtle fabric sheen color for physically based lighting */
  sheenColor: string;
  sheenStrength: number;
  /** Subtle color swatch hexes used when real API color names match */
  swatchHex: Record<string, string>;
}

const DEFAULT_SWATCHES: Record<string, string> = {
  White: '#F4F2EC',
  Ivory: '#EAE3D2',
  Navy: '#1C2638',
  Black: '#181615',
  Floral: '#8A8374',
};

const CURATED_BY_SLUG: Record<string, CuratedGarmentMedia> = {
  'classic-white-oxford-shirt': {
    cutoutSrc: '/images/cutouts/oxford-shirt.png',
    editorialSrc: '/images/editorial/oxford-shirt.png',
    alt: 'Classic White Oxford Shirt hanging on a dark walnut hanger',
    displayType: 'hanger-shirt',
    editionCode: 'OH — 01',
    materialNote: '100% long-staple combed organic cotton Oxford weave, 175 gsm',
    originNote: 'Cut and single-needle finished in small batches',
    careNote: 'Cold gentle wash, hang damp on a broad wooden hanger, warm iron',
    silhouetteNote: 'Relaxed architectural shoulder with crisp box-pleat back',
    worldWidth: 2.02,
    worldHeight: 2.69,
    anchorFracY: 0.1,
    mass: 1.15,
    sheenColor: '#f8f5ef',
    sheenStrength: 0.25,
    swatchHex: { White: '#F4F2EC' },
  },
  'navy-chino-trousers': {
    cutoutSrc: '/images/cutouts/navy-trousers.png',
    editorialSrc: '/images/editorial/navy-trousers.png',
    alt: 'Navy Chino Trousers folded cleanly over a walnut trouser bar hanger',
    displayType: 'hanger-trousers',
    editionCode: 'OH — 02',
    materialNote: 'Heavyweight brushed cotton cavalry twill, deep midnight dye',
    originNote: 'Pressed leg crease with natural corozo nut buttons',
    careNote: 'Dry clean recommended or cold inside-out wash, steam vertically',
    silhouetteNote: 'Mid-rise tailored straight leg with clean break at the ankle',
    worldWidth: 1.92,
    worldHeight: 2.56,
    anchorFracY: 0.069,
    mass: 1.35,
    sheenColor: '#2d3a52',
    sheenStrength: 0.3,
    swatchHex: { Navy: '#1C2638' },
  },
  'floral-summer-dress': {
    cutoutSrc: '/images/cutouts/floral-dress.png',
    editorialSrc: '/images/editorial/floral-dress.png',
    alt: 'Floral Summer Dress in muted botanical silk-linen hanging on walnut hanger',
    displayType: 'hanger-dress',
    editionCode: 'OH — 03',
    materialNote: 'Fluid mulberry silk and European flax linen blend, botanical ink print',
    originNote: 'Bias-cut drape with French-seamed interior finish',
    careNote: 'Gentle dry clean only; steam lightly from reverse to preserve drape',
    silhouetteNote: 'Elongated column bodice falling into a softly moving midi hem',
    worldWidth: 2.08,
    worldHeight: 2.77,
    anchorFracY: 0.068,
    mass: 0.9,
    sheenColor: '#dfd7c8',
    sheenStrength: 0.42,
    swatchHex: { Floral: '#8A8374' },
  },
  'silk-scarf-ivory': {
    cutoutSrc: '/images/cutouts/silk-scarf.png',
    editorialSrc: '/images/editorial/silk-scarf.png',
    alt: 'Ivory Silk Scarf with hairline taupe border draped over a walnut bar hanger',
    displayType: 'hanger-scarf',
    editionCode: 'OH — 04',
    materialNote: '18-momme Grade-6A mulberry silk twill with hand-rolled hem',
    originNote: 'Woven with a quiet hairline espresso border for architectural framing',
    careNote: 'Hand wash cool with silk detergent or dry clean; store flat or draped',
    silhouetteNote: 'Generous square drape suited for neck, shoulder, or coat layering',
    worldWidth: 1.82,
    worldHeight: 2.42,
    anchorFracY: 0.063,
    mass: 0.72,
    sheenColor: '#f3ead9',
    sheenStrength: 0.65,
    swatchHex: { Ivory: '#EAE3D2' },
  },
  'black-leather-loafers': {
    cutoutSrc: '/images/cutouts/black-loafers.png',
    editorialSrc: '/images/editorial/black-loafers.png',
    alt: 'Black Leather Loafers in smooth calfskin presented on honed travertine',
    displayType: 'plinth-shoes',
    editionCode: 'OH — 05',
    materialNote: 'Full-grain aniline black calfskin upper with leather-lined interior',
    originNote: 'Blake-stitched low stacked leather sole with hand-apron seam',
    careNote: 'Rest on cedar shoe trees; brush gently and condition with neutral cream',
    silhouetteNote: 'Balanced almond toe with pared-back penny strap profile',
    worldWidth: 1.96,
    worldHeight: 1.47,
    anchorFracY: 0.782,
    mass: 1.6,
    sheenColor: '#3a3735',
    sheenStrength: 0.55,
    swatchHex: { Black: '#181615' },
  },
};

const FALLBACK_PLACEHOLDER_PREFIX = 'https://images.unsplash.com/photo-1523381210434-271e8be1f52b';

export function getCuratedMedia(slug: string, index = 0): CuratedGarmentMedia {
  const known = CURATED_BY_SLUG[slug];
  if (known) return known;

  return {
    cutoutSrc: '/images/cutouts/oxford-shirt.png',
    editorialSrc: '/images/editorial/oxford-shirt.png',
    alt: slug.replace(/-/g, ' '),
    displayType: 'hanger-shirt',
    editionCode: `OH — ${String(index + 1).padStart(2, '0')}`,
    materialNote: 'Natural woven fibers sourced for longevity and drape',
    originNote: 'Produced in limited atelier editions',
    careNote: 'Refer to interior garment care label',
    silhouetteNote: 'Architectural quiet-luxury fit designed for everyday ease',
    worldWidth: 1.95,
    worldHeight: 2.6,
    anchorFracY: 0.1,
    mass: 1.15,
    sheenColor: '#f2eee7',
    sheenStrength: 0.25,
    swatchHex: DEFAULT_SWATCHES,
  };
}

export function resolveProductEditorialImage(product: Pick<ProductDetail, 'slug' | 'images'>): {
  src: string;
  alt: string;
} {
  const apiImg = product.images?.[0];
  const isGenericSeedPlaceholder = !apiImg?.url || apiImg.url.startsWith(FALLBACK_PLACEHOLDER_PREFIX);
  const curated = getCuratedMedia(product.slug);

  if (!isGenericSeedPlaceholder && apiImg) {
    return {
      src: apiImg.url,
      alt: apiImg.alt ?? curated.alt,
    };
  }

  return {
    src: curated.editorialSrc,
    alt: apiImg?.alt ?? curated.alt,
  };
}

export function resolveColorSwatch(color: string, slug: string): string {
  const curated = CURATED_BY_SLUG[slug];
  return curated?.swatchHex[color] ?? DEFAULT_SWATCHES[color] ?? '#8E857B';
}

export const ATELIER_SPACE_IMAGE = '/images/editorial/atelier-space.png';
