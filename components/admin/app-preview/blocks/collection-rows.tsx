import type { CollectionRowsBlock } from "@/contracts/mobile/shop/v1/home";
import { cn } from "@/lib/utils";
import { AppImage } from "../app-image";
import { EdgeFade, RAIL } from "../edge-fade";
import { PHONE_WIDTH } from "../layout";
import { ProductCard } from "../product-card";
import { Paint } from "../slide";
import { AppText } from "../text";
import { BlockTitle } from "./block-title";

type Row = CollectionRowsBlock["rows"][number];

/** The rail's side margin and the gap between its cards. */
const INSET = 16;
const GAP = 10;
/** Two cards show whole and a slice of the third. */
const CARDS_IN_VIEW = 2.4;
const CARD_WIDTH = (PHONE_WIDTH - INSET - GAP * 2) / CARDS_IN_VIEW;
/** The card shadow's reach above and below a card. */
const SHADOW_ROOM = { top: 12, bottom: 24 } as const;

/**
 * The showcase panels: each collection as a panel painted as the store paints
 * it, the title and a button on top, its products as cards over its foot.
 */
export async function CollectionRows({ block }: { block: CollectionRowsBlock }) {
  return (
    <div className="flex flex-col gap-8">
      {block.title ? <BlockTitle title={block.title} viewAll /> : null}
      {block.rows.map((row) => (
        <CollectionPanel key={row.id} row={row} />
      ))}
    </div>
  );
}

function CollectionPanel({ row }: { row: Row }) {
  const [slide] = row.panel.slides;
  const title = slide?.heading ?? row.collection.title;
  const cta = slide?.cta;
  // Panels look the same in both themes: dark ink unless the store set a colour.
  const ink = slide?.textColor ? { color: slide.textColor } : undefined;

  return (
    <div className="relative">
      <div className="absolute inset-x-4 top-0 bottom-24 overflow-hidden rounded-[16px] bg-(--ap-surface-alt)">
        {slide?.background ? <Paint paint={slide.background} /> : null}
        {slide?.image ? (
          <AppImage image={slide.image} size="full" className="absolute inset-0 bg-transparent" />
        ) : null}
      </div>

      <div className="relative flex flex-row items-center justify-between gap-3 px-8 pt-6 pb-5">
        <AppText
          variant="display"
          lines={1}
          className={cn("min-w-0 shrink", !ink && "text-(--ap-scrim)")}
          style={ink}
        >
          {title}
        </AppText>
        {cta?.label ? (
          <div
            className={cn(
              "flex min-h-10 shrink-0 items-center justify-center rounded-full border-[1.5px] px-5",
              !ink && "border-(--ap-scrim)",
            )}
            style={ink ? { borderColor: ink.color } : undefined}
          >
            <AppText variant="label" lines={1} className={cn(!ink && "text-(--ap-scrim)")} style={ink}>
              {cta.label}
            </AppText>
          </div>
        ) : null}
      </div>

      {row.products.length > 0 ? (
        <div className="relative">
          <div
            className={RAIL}
            style={{
              gap: GAP,
              marginTop: -SHADOW_ROOM.top,
              marginBottom: -SHADOW_ROOM.bottom,
              paddingInline: INSET + 12,
              paddingTop: SHADOW_ROOM.top,
              paddingBottom: SHADOW_ROOM.bottom,
            }}
          >
            {row.products.map((product) => (
              <div key={product.id} className="flex shrink-0 flex-col" style={{ width: CARD_WIDTH }}>
                <ProductCard product={product} className="flex-1" />
              </div>
            ))}
          </div>
          <EdgeFade width={16} />
        </div>
      ) : null}
    </div>
  );
}
