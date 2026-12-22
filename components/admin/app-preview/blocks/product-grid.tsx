import { getTranslations } from "next-intl/server";
import type { ProductGridBlock } from "@/contracts/mobile/shop/v1/home";
import { Button } from "../button";
import { ProductCard } from "../product-card";
import { BlockTitle } from "./block-title";

function pairs<T>(items: T[]): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2));
  return rows;
}

/**
 * Products in two columns, with the button that loads the next page when the
 * store says there is more — the first page only, as the phone opens on it.
 */
export async function ProductGrid({ block }: { block: ProductGridBlock }) {
  const t = await getTranslations("admin.appPreview.common");
  const maxProducts = block.browse?.maxProducts;
  const products =
    maxProducts === undefined ? block.products : block.products.slice(0, maxProducts);
  const hasMore =
    Boolean(block.browse?.nextCursor) &&
    (maxProducts === undefined || block.products.length < maxProducts);
  if (products.length === 0) return null;

  return (
    <div className="flex flex-col gap-3">
      {block.title ? <BlockTitle title={block.title} /> : null}
      <div className="flex flex-col gap-3 px-4">
        {pairs(products).map((row) => (
          <div key={row[0]?.id} className="flex flex-row gap-2.5">
            {row.map((product) => (
              <ProductCard key={product.id} product={product} className="min-w-0 flex-1" />
            ))}
            {row.length === 1 ? <div className="flex-1" /> : null}
          </div>
        ))}
      </div>
      {hasMore ? (
        <Button variant="outline" size="sm" className="self-center" label={t("viewAll")} />
      ) : null}
    </div>
  );
}
