import { getFormatter, getTranslations } from "next-intl/server";
import type { ArticleListBlock } from "@/contracts/mobile/shop/v1/home";
import { AppImage } from "../app-image";
import { EdgeFade, RAIL } from "../edge-fade";
import { AppText } from "../text";
import { BlockTitle } from "./block-title";

/** The newest articles of the store's blog, as cards in a row that scrolls. */
export async function ArticleList({ block }: { block: ArticleListBlock }) {
  const t = await getTranslations("admin.appPreview.articleList");
  const format = await getFormatter();
  if (block.articles.length === 0) return null;

  return (
    <div className="flex flex-col gap-3">
      {block.title ? <BlockTitle title={block.title} /> : null}
      <div className="relative">
        <div className={`${RAIL} gap-3 px-4`}>
          {block.articles.map((article) => (
            <div key={article.id} className="flex w-65 shrink-0 flex-col gap-2">
              {article.image ? (
                <AppImage image={article.image} size="card" aspectRatio={16 / 9} className="w-full rounded-[14px]" />
              ) : null}
              <AppText variant="product" lines={2}>
                {article.title}
              </AppText>
              {article.excerpt ? (
                <AppText variant="caption" lines={3}>
                  {article.excerpt}
                </AppText>
              ) : null}
              <AppText variant="caption">
                {article.publishedAt
                  ? t("byDate", {
                      author: article.authorName,
                      date: format.dateTime(new Date(article.publishedAt), { dateStyle: "medium" }),
                    })
                  : t("by", { author: article.authorName })}
              </AppText>
            </div>
          ))}
        </div>
        <EdgeFade />
      </div>
    </div>
  );
}
