"use client";

import { useEffect, useMemo, useRef } from "react";
import {
  Clock3,
  FileText,
  Film,
  Loader2,
  Lock,
  Paperclip,
  Send,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { WarningBanner } from "@/components/ui/warning-banner";
import { cn } from "@/lib/utils";
import { EmojiPicker } from "./emoji-picker";

interface MessageComposerProps {
  value: string;
  onChange: (value: string) => void;
  /** Sends the typed text and any staged files together. */
  onSubmit: () => void;
  /**
   * Files picked but not sent yet. With `onAttachmentsChange` the composer
   * offers the paperclip: picking stages a file here, with a preview and a
   * remove button, and only Send sends it — as in Messenger or WhatsApp.
   */
  attachments?: File[];
  onAttachmentsChange?: (files: File[]) => void;
  /** The file types the conversation's channel takes, for the file picker. */
  attachAccept?: string;
  sending: boolean;
  uploading?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  placeholder: string;
  sendLabel: string;
  attachLabel?: string;
  removeAttachmentLabel?: string;
  /** More buttons beside the file button: the product picker. */
  actions?: React.ReactNode;
  /** What is put on the reply before it is sent: a product to share. */
  attachment?: React.ReactNode;
  /** Something to send besides text (a product): the send button works without any. */
  hasAttachment?: boolean;
  /** Rendered above the input — the reply-window warning, template composer. */
  notice?: React.ReactNode;
  warning?: string;
  /**
   * How it is drawn. `pill` is the shopper's: one rounded line with the
   * buttons inside and a round send button beside it. `panel` is the store's:
   * a box with the buttons under the text and a Send button, which can carry
   * the Reply / Internal note tabs.
   */
  variant?: "pill" | "panel";
  /** The Reply / Internal note tabs (panel only); absent, no tabs show. */
  modes?: {
    value: "reply" | "note";
    onChange: (mode: "reply" | "note") => void;
    replyLabel: string;
    noteLabel: string;
  };
  /** A short pill beside the tabs: the reply window is about to close. */
  hint?: string;
  /** Names the emoji button, which only the panel carries. */
  emojiLabel?: string;
  /** The Send button's words on the panel (the pill's button is only an icon). */
  sendText?: string;
}

/**
 * Whether Enter should send: not while an input method is still composing a
 * character (Bengali phonetic, Chinese, Japanese and Korean input commit with
 * Enter), and not on a touch screen, where the on-screen keyboard's Enter is
 * the only way to start a new line and the send button is right there.
 */
function enterSends(event: React.KeyboardEvent<HTMLTextAreaElement>) {
  if (event.key !== "Enter" || event.shiftKey) return false;
  if (event.nativeEvent.isComposing || event.keyCode === 229) return false;
  return !window.matchMedia?.("(pointer: coarse)").matches;
}

/** A staged file as its chip shows it; image chips carry a local preview. */
function useStagedPreviews(files: File[]) {
  const previews = useMemo(
    () =>
      files.map((file) => ({
        file,
        url: file.type.startsWith("image/") ? URL.createObjectURL(file) : "",
      })),
    [files],
  );
  // The object URLs live as long as their chips.
  useEffect(
    () => () => {
      for (const preview of previews) if (preview.url) URL.revokeObjectURL(preview.url);
    },
    [previews],
  );
  return previews;
}

/**
 * The composer is a `shrink-0` row inside a `min-h-0` flex column, so it stays
 * pinned to the bottom of the pane no matter how long the thread grows. The
 * previous inbox let the message list size itself, which pushed the composer
 * out of the clipped container once a thread got long enough — the reply box
 * simply vanished and there was no way to scroll it back.
 */
export function MessageComposer({
  value,
  onChange,
  onSubmit,
  attachments = [],
  onAttachmentsChange,
  attachAccept,
  sending,
  uploading = false,
  disabled = false,
  autoFocus = false,
  placeholder,
  sendLabel,
  attachLabel,
  removeAttachmentLabel,
  actions,
  attachment,
  hasAttachment = false,
  notice,
  warning,
  variant = "pill",
  modes,
  hint,
  emojiLabel,
  sendText,
}: MessageComposerProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const previews = useStagedPreviews(attachments);
  const busy = sending || uploading;
  const ready = Boolean(value.trim()) || hasAttachment || attachments.length > 0;
  const panel = variant === "panel";
  const note = modes?.value === "note";

  /** Puts an emoji where the caret is (or the end), and keeps typing there. */
  const insertAtCaret = (text: string) => {
    const field = textareaRef.current;
    const from = field?.selectionStart ?? value.length;
    const to = field?.selectionEnd ?? value.length;
    onChange(`${value.slice(0, from)}${text}${value.slice(to)}`);
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(from + text.length, from + text.length);
    });
  };

  const fileButton = onAttachmentsChange ? (
    <>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={attachAccept}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          const picked = Array.from(event.target.files ?? []);
          if (picked.length > 0) onAttachmentsChange([...attachments, ...picked]);
          event.target.value = "";
        }}
      />
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="size-8 rounded-full"
        disabled={busy || disabled}
        onClick={() => fileInputRef.current?.click()}
        aria-label={attachLabel}
        title={attachLabel}
      >
        <Paperclip className="text-muted-foreground" />
      </Button>
    </>
  ) : null;

  const field = (
    <Textarea
      ref={textareaRef}
      autoFocus={autoFocus}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder={placeholder}
      aria-label={placeholder}
      dir="auto"
      maxLength={4000}
      disabled={disabled}
      rows={panel ? 2 : 1}
      className={cn(
        "max-h-40 flex-1 resize-none border-0 bg-transparent px-2 shadow-none focus-visible:ring-0 dark:bg-transparent",
        panel ? "min-h-14 px-4 pb-1 pt-3.5" : "min-h-10 py-2.5",
      )}
      onKeyDown={(event) => {
        if (enterSends(event)) {
          event.preventDefault();
          if (ready && !busy && !disabled) onSubmit();
        }
      }}
    />
  );

  return (
    <div
      className={cn(
        "shrink-0 border-t bg-card",
        panel ? "px-5 pb-4" : "px-5 pb-4 pt-3.5",
      )}
    >
      {panel && modes ? (
        <div className="flex h-11 items-center justify-between gap-3">
          <div className="flex h-full gap-5" role="tablist">
            {(["reply", "note"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                role="tab"
                aria-selected={modes.value === mode}
                onClick={() => modes.onChange(mode)}
                className={cn(
                  "-mb-px flex h-full items-center gap-1.5 border-b-2 text-[13px] transition-colors",
                  modes.value === mode
                    ? "border-primary font-semibold text-primary"
                    : "border-transparent font-medium text-muted-foreground hover:text-foreground",
                )}
              >
                {mode === "note" ? (
                  <Lock className="size-3.5" aria-hidden="true" />
                ) : null}
                {mode === "reply" ? modes.replyLabel : modes.noteLabel}
              </button>
            ))}
          </div>
          {hint ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
              <Clock3 className="size-3" aria-hidden="true" />
              {hint}
            </span>
          ) : null}
        </div>
      ) : null}

      {notice}

      {warning ? (
        <WarningBanner icon={Clock3} className="mb-3">
          {warning}
        </WarningBanner>
      ) : null}

      {attachment}

      {previews.length > 0 ? (
        <ul className="mb-2 flex flex-wrap gap-2">
          {previews.map(({ file, url }, index) => (
            <li
              key={`${file.name}-${file.size}-${index}`}
              className="relative flex h-16 items-center gap-2 overflow-hidden rounded-xl border bg-muted/40"
            >
              {url ? (
                // A local blob preview: next/image cannot optimise it.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={url} alt={file.name} className="h-16 w-16 object-cover" />
              ) : (
                <span className="flex max-w-48 items-center gap-2 ps-3 pe-8 text-xs">
                  {file.type.startsWith("video/") ? (
                    <Film className="size-4 shrink-0 text-muted-foreground" />
                  ) : (
                    <FileText className="size-4 shrink-0 text-muted-foreground" />
                  )}
                  <span className="truncate">{file.name}</span>
                </span>
              )}
              <button
                type="button"
                onClick={() =>
                  onAttachmentsChange?.(attachments.filter((_, i) => i !== index))
                }
                disabled={busy}
                aria-label={
                  removeAttachmentLabel ? `${removeAttachmentLabel}: ${file.name}` : file.name
                }
                className="absolute end-1 top-1 grid size-5 place-items-center rounded-full bg-background/90 text-foreground shadow-sm transition-colors hover:bg-background disabled:opacity-50"
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {panel ? (
        <div
          className={cn(
            "rounded-2xl border bg-card transition-colors focus-within:border-ring",
            note && "border-amber-500/40 bg-amber-500/5 focus-within:border-amber-500/70",
          )}
        >
          {field}
          <div className="flex items-center justify-between gap-2 px-2 pb-2 pt-1">
            <div className="flex items-center gap-0.5">
              {emojiLabel && !note ? (
                <EmojiPicker
                  label={emojiLabel}
                  disabled={busy || disabled}
                  onPick={insertAtCaret}
                />
              ) : null}
              {fileButton}
              {actions}
            </div>
            <Button
              type="button"
              className="h-9 shrink-0 gap-2 px-4"
              disabled={!ready || busy || disabled}
              onClick={onSubmit}
              aria-label={sendLabel}
              title={sendLabel}
            >
              {sendText ?? sendLabel}
              {busy ? (
                <Loader2 className="animate-spin" />
              ) : (
                <Send className="rtl:-scale-x-100" />
              )}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex items-end gap-2.5">
          <div className="flex min-h-12 min-w-0 flex-1 items-end gap-1 rounded-3xl border bg-card px-2 py-1 transition-colors focus-within:border-ring">
            {onAttachmentsChange || actions ? (
              <div className="flex shrink-0 items-center gap-0.5 pb-1">
                {fileButton}
                {actions}
              </div>
            ) : null}
            {field}
          </div>

          <Button
            type="button"
            size="icon"
            className="size-12 shrink-0 rounded-full"
            disabled={!ready || busy || disabled}
            onClick={onSubmit}
            aria-label={sendLabel}
            title={sendLabel}
          >
            {busy ? (
              <Loader2 className="animate-spin" />
            ) : (
              <Send className="rtl:-scale-x-100" />
            )}
          </Button>
        </div>
      )}
    </div>
  );
}
