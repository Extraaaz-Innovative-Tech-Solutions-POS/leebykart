import { getTranslations } from "next-intl/server";
import { AppText } from "../text";

/** A block's title, with "View All" at the end when the block leads somewhere. */
export async function BlockTitle({ title, viewAll = false }: { title: string; viewAll?: boolean }) {
  const t = await getTranslations("admin.appPreview.common");

  return (
    <div className="flex flex-row items-center justify-between px-4">
      <AppText variant="heading" role="heading">
        {title}
      </AppText>
      {viewAll ? (
        <AppText variant="label" className="shrink-0 text-(--ap-primary)">
          {t("viewAll")}
        </AppText>
      ) : null}
    </div>
  );
}
