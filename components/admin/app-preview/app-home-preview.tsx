import type { ComponentType } from "react";
import type { HomeBlock } from "@/contracts/mobile/shop/v1/home";
import type { AppTabDestination } from "@/lib/app-storefront/navigation";
import type { AppTokenColors } from "@/lib/app-storefront/theme";
import { HOME_BLOCK_VIEWS, UNDRAWN_BLOCKS } from "./blocks";
import { Slideshow } from "./blocks/slideshow";
import type { AppPreviewCategory } from "./category-chips";
import { HomeHeader, type AppPreviewStore } from "./header";
import { STATUS_BAR_HEIGHT } from "./layout";
import { TAB_BAR_SPACE, TabBar } from "./tab-bar";
import { appSurfaceVars, type AppPreviewMode } from "./tokens";

export type { AppPreviewStore } from "./header";
export type { AppPreviewCategory } from "./category-chips";

/**
 * The blocks a phone draws: none of the kinds that draw nothing yet, and no
 * spacer left at the end, where it would only push the page past its last
 * block (the app's `drawnBlocks`).
 */
export function drawnBlocks(blocks: HomeBlock[]): HomeBlock[] {
  const drawn = blocks.filter((block) => !UNDRAWN_BLOCKS.has(block.type));
  let end = drawn.length;
  while (end > 0 && drawn[end - 1]?.type === "SPACER") end -= 1;
  return drawn.slice(0, end);
}

function BlockView({ block, categories }: { block: HomeBlock; categories: AppPreviewCategory[] }) {
  if (block.type === "SLIDESHOW") return <Slideshow block={block} categories={categories} />;
  // The table is keyed by the block's own kind, so the component takes this block.
  const View = HOME_BLOCK_VIEWS[block.type] as ComponentType<{ block: HomeBlock }>;
  return <View block={block} />;
}

/**
 * The shopper app's home as the phone draws it: the blocks the server mapped
 * for GET /home, in the app's own tokens. `chrome` is the whole screen — the
 * safe area, the header and the tab bar — or, off, only the blocks, for the
 * frame of one section.
 *
 * Every block's outermost element carries `data-section-id`, which the builder
 * uses to select a section from a click and to scroll to it.
 */
export async function AppHomePreview({
  blocks,
  store,
  mode,
  brand,
  tokenColors,
  categories = [],
  tabs,
  chrome,
}: {
  blocks: HomeBlock[];
  store: AppPreviewStore;
  mode: AppPreviewMode;
  brand: { primary: string; primaryForeground: string };
  /** The colours the merchant set for the app's tokens (Themes). */
  tokenColors?: AppTokenColors;
  /** The store's top-level departments, for the hero's chips. */
  categories?: AppPreviewCategory[];
  /** The tab bar the store arranged (Navigation); the app's own by default. */
  tabs?: readonly AppTabDestination[];
  chrome: boolean;
}) {
  const shown = drawnBlocks(blocks);

  return (
    <div
      className="min-h-full bg-(--ap-background) text-(--ap-foreground)"
      style={{
        ...appSurfaceVars(mode, brand, tokenColors),
        fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
      }}
    >
      <div
        className="flex flex-col gap-6"
        style={
          chrome
            ? { paddingTop: STATUS_BAR_HEIGHT + 8, paddingBottom: TAB_BAR_SPACE + 8 }
            : undefined
        }
      >
        {chrome ? <HomeHeader store={store} mode={mode} /> : null}
        {shown.map((block) => (
          <div key={block.id} data-section-id={block.id}>
            <BlockView block={block} categories={categories} />
          </div>
        ))}
      </div>
      {chrome ? <TabBar tabs={tabs} /> : null}
    </div>
  );
}
