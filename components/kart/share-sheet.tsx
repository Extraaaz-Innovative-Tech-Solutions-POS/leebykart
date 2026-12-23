"use client";

import { useSyncExternalStore } from "react";
import { Copy, Link2, MessageCircle, Share2 } from "lucide-react";
import { BottomSheet } from "@/components/kart/bottom-sheet";
import { rupees } from "@/components/kart/format";
import { toast } from "@/components/ui/toast-notification";

const noop = () => () => {};

export function shareMessage(name: string, pricePaise: number, url: string | null) {
  return [name, `Now at just ${rupees(pricePaise)}`, url ? `Order here: ${url}` : null].filter(Boolean).join("\n");
}

interface ShareProps {
  name: string;
  image: string | null;
  pricePaise: number;
  url: string | null;
}

/** WhatsApp first, then a link, then the phone's own share menu: how Indian resellers sell. */
export function ShareActions({ name, image, pricePaise, url, preview = true }: ShareProps & { preview?: boolean }) {
  const canNativeShare = useSyncExternalStore(
    noop,
    () => typeof navigator !== "undefined" && typeof navigator.share === "function",
    () => false,
  );
  const message = shareMessage(name, pricePaise, url);

  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(done);
    } catch {
      toast.error("Could not copy. Long-press the text to copy it instead.");
    }
  };

  return (
    <div className="grid gap-4">
      {preview ? (
        <div className="overflow-hidden rounded-[20px] bg-kart-surface shadow-kart">
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={image} alt="" className="aspect-[4/3] w-full object-cover" />
          ) : null}
          <p className="whitespace-pre-line p-4 text-sm leading-relaxed text-kart-ink">{message}</p>
        </div>
      ) : null}

      <a
        href={`https://wa.me/?text=${encodeURIComponent(message)}`}
        target="_blank"
        rel="noopener noreferrer"
        className="flex h-13 items-center justify-center gap-2 rounded-2xl bg-[#25D366] text-base font-semibold text-white shadow-kart transition-transform active:scale-[0.98]"
      >
        <MessageCircle className="size-5" aria-hidden />
        Share on WhatsApp
      </a>

      <div className="grid grid-cols-3 gap-2">
        <ShareButton icon={Link2} label="Copy link" disabled={!url} onClick={() => url && void copy(url, "Link copied")} />
        <ShareButton icon={Copy} label="Copy message" onClick={() => void copy(message, "Message copied")} />
        <ShareButton
          icon={Share2}
          label="More apps"
          disabled={!canNativeShare}
          onClick={() => void navigator.share({ title: name, text: message, url: url ?? undefined }).catch(() => {})}
        />
      </div>
    </div>
  );
}

export function ShareSheet({
  open,
  onOpenChange,
  title = "Share and start selling",
  ...share
}: ShareProps & { open: boolean; onOpenChange: (open: boolean) => void; title?: string }) {
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title={title} description="Customers order from your link at your price.">
      <ShareActions {...share} />
    </BottomSheet>
  );
}

function ShareButton({
  icon: Icon,
  label,
  onClick,
  disabled,
}: {
  icon: typeof Copy;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex flex-col items-center gap-1.5 rounded-2xl bg-kart-surface px-2 py-3 text-xs font-medium text-kart-ink shadow-kart transition-transform active:scale-[0.97] disabled:opacity-40"
    >
      <Icon className="size-5 text-kart-accent" aria-hidden />
      {label}
    </button>
  );
}
