import { Globe } from "lucide-react";
import {
  InstagramGlyph,
  MessengerGlyph,
  TelegramGlyph,
  WhatsAppGlyph,
  type BrandGlyph,
} from "@/components/ui/brand-glyphs";
import { channelLabel } from "@/lib/conversations/channels";
import { cn } from "@/lib/utils";
import type { ConversationChannel } from "@/models/conversation.model";

/**
 * Each channel's mark and brand colour, the same ones the channel connection
 * panel uses. Live chat is the store's own, so it wears the theme's primary.
 */
const CHANNEL_MARKS: Record<
  ConversationChannel,
  { glyph?: BrandGlyph; className: string }
> = {
  live_chat: { className: "bg-primary text-primary-foreground" },
  whatsapp: { glyph: WhatsAppGlyph, className: "bg-[#25D366] text-white" },
  messenger: { glyph: MessengerGlyph, className: "bg-[#0084FF] text-white" },
  instagram: { glyph: InstagramGlyph, className: "bg-[#E4405F] text-white" },
  telegram: { glyph: TelegramGlyph, className: "bg-[#229ED9] text-white" },
};

/**
 * A small round mark for the corner of an avatar: which channel a
 * conversation came in on, in place of a text chip under every row.
 */
export function ChannelBadge({
  channel,
  className,
}: {
  channel: ConversationChannel;
  className?: string;
}) {
  const mark = CHANNEL_MARKS[channel] ?? CHANNEL_MARKS.live_chat;
  const Glyph = mark.glyph;
  const label = channelLabel(channel);
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn(
        "grid size-5 place-items-center rounded-full",
        mark.className,
        className,
      )}
    >
      {Glyph ? (
        <Glyph className="size-2.5" />
      ) : (
        <Globe className="size-2.5" aria-hidden="true" />
      )}
    </span>
  );
}
