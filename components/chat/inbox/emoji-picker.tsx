"use client";

import { Smile } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

/**
 * The ones a support reply reaches for: faces, hands, and the few objects a
 * shop talks about. Not a full picker — a reply that needs a rare one can
 * paste it, and the field takes any emoji.
 */
const EMOJIS = [
  "😀", "😃", "😄", "😁", "😊", "🙂", "😉", "😍",
  "🥰", "😘", "😎", "🤗", "🤔", "😅", "😂", "🤣",
  "😢", "😭", "😡", "😴", "🙏", "👍", "👎", "👏",
  "🙌", "👋", "💪", "🤝", "👌", "✌️", "🎉", "🔥",
  "⭐", "✨", "❤️", "💙", "💯", "✅", "❌", "⚠️",
  "📦", "🚚", "🛒", "💳", "🧾", "🎁", "📞", "✉️",
];

interface EmojiPickerProps {
  disabled?: boolean;
  onPick: (emoji: string) => void;
  label: string;
}

/** The composer's emoji button: a small grid that puts one emoji in the reply. */
export function EmojiPicker({ disabled = false, onPick, label }: EmojiPickerProps) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-8 rounded-full"
          disabled={disabled}
          aria-label={label}
          title={label}
        >
          <Smile className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" className="w-72 p-2">
        <ul className="grid grid-cols-8 gap-0.5" aria-label={label}>
          {EMOJIS.map((emoji) => (
            <li key={emoji}>
              <button
                type="button"
                className="grid size-8 place-items-center rounded-lg text-lg transition-colors hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                onClick={() => onPick(emoji)}
              >
                {emoji}
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
