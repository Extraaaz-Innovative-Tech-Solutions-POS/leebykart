import { sanitizeHtml } from "@/lib/sanitize";
import { cn } from "@/lib/utils";

/**
 * The merchant's formatted text as the app draws it (src/components/ui/
 * rich-text.tsx): headings, paragraphs, bold and italic, lists, links and
 * pictures, at the app's type sizes. The html is the one the API sends, run
 * through the same sanitizer again before it is placed.
 */
export function RichText({ html, className }: { html: string; className?: string }) {
  return (
    <div
      className={cn(
        "flex flex-col gap-4 text-(--ap-foreground)",
        "[&_p]:text-[15px] [&_p]:leading-[24px]",
        "[&_h1]:mt-2 [&_h1]:text-[18px] [&_h1]:leading-[24px] [&_h1]:font-bold",
        "[&_h2]:mt-2 [&_h2]:text-[18px] [&_h2]:leading-[24px] [&_h2]:font-bold",
        "[&_h3]:mt-2 [&_h3]:text-[16px] [&_h3]:leading-[22px] [&_h3]:font-medium",
        "[&_h4]:mt-2 [&_h4]:text-[16px] [&_h4]:leading-[22px] [&_h4]:font-medium",
        "[&_h5]:mt-2 [&_h5]:text-[16px] [&_h5]:leading-[22px] [&_h5]:font-medium",
        "[&_h6]:mt-2 [&_h6]:text-[16px] [&_h6]:leading-[22px] [&_h6]:font-medium",
        "[&_ul]:flex [&_ul]:list-disc [&_ul]:flex-col [&_ul]:gap-2 [&_ul]:ps-7 [&_ul]:text-[15px] [&_ul]:leading-[24px]",
        "[&_ol]:flex [&_ol]:list-decimal [&_ol]:flex-col [&_ol]:gap-2 [&_ol]:ps-7 [&_ol]:text-[15px] [&_ol]:leading-[24px]",
        "[&_a]:underline [&_strong]:font-bold [&_b]:font-bold [&_em]:italic [&_i]:italic",
        "[&_img]:h-auto [&_img]:w-full [&_img]:rounded-[10px] [&_img]:object-contain",
        className,
      )}
      // Sanitized above; the app draws a subset of it, never the page's own scripts or styles.
      dangerouslySetInnerHTML={{ __html: sanitizeHtml(html) }}
    />
  );
}
