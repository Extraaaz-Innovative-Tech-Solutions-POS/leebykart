/**
 * The section types the shopper app can draw on its home — one per block
 * mapper in lib/api-core/shop/home/blocks.ts (`HOME_BLOCK_MAPPERS`). The app's
 * own home page (`template:home:app`) offers and stores only these: a section
 * the app cannot draw would sit in the editor and never reach a phone.
 *
 * A plain list rather than the mapper table itself, so the Customize page and
 * the write gate do not pull every section loader in with it;
 * tests/mobile-api/home.test.ts keeps the two in step.
 */
export const APP_HOME_SECTION_TYPES: ReadonlySet<string> = new Set([
  "slideshow",
  "promotion-grid",
  "promotion-banner",
  "category-list",
  "category-mosaic",
  "product-grid",
  "product-browser",
  "product-group",
  "sponsored-rail",
  "featured-collection",
  "collection-list",
  "brand-list",
  "vendor-list",
  "countdown-offer",
  "coupon-banner",
  "get-the-look",
  "looks-list",
  "rich-text",
  "image-text",
  "heading",
  "gap",
  "image-gallery",
  "blog-posts",
  "testimonials",
  "service-benefits",
  "faq",
  "become-vendor",
]);
