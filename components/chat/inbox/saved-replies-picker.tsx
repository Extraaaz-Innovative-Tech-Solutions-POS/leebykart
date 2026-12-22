"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Loader2, Pencil, Plus, Search, Trash2, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast-notification";
import { cn } from "@/lib/utils";
import {
  SAVED_REPLY_BODY_MAX_LENGTH,
  SAVED_REPLY_TITLE_MAX_LENGTH,
} from "@/lib/conversations/saved-reply-limits";

interface SavedReply {
  _id: string;
  title: string;
  body: string;
}

interface SavedRepliesPickerProps {
  conversationId: string;
  disabled?: boolean;
  /** What is typed in the reply box: a leading "/" opens the list by itself. */
  text: string;
  /** Puts a reply in the box; `replaceAll` when the text was only the "/" search. */
  onPick: (body: string, replaceAll: boolean) => void;
  labels: {
    button: string;
    search: string;
    empty: string;
    error: string;
    create: string;
    edit: string;
    remove: string;
    title: string;
    body: string;
    save: string;
    back: string;
    saved: string;
    removed: string;
    saveFailed: string;
    typeHint: string;
  };
}

/** A "/" and the start of a word, nothing else: the reply box asking for a saved reply. */
const SLASH_COMMAND = /^\/\S*$/;

/**
 * The composer's saved replies: a list of the answers this store keeps ready
 * ("Where is my order?", "Our return window…"), found by title or words, put
 * in the reply box with one click. Typing "/" opens it too, narrowed by what
 * follows. The same panel keeps them: add, change and remove.
 */
export function SavedRepliesPicker({
  conversationId,
  disabled = false,
  text,
  onPick,
  labels,
}: SavedRepliesPickerProps) {
  const [manualOpen, setManualOpen] = useState(false);
  // The text the list was dismissed at: typing on opens it again.
  const [dismissedAt, setDismissedAt] = useState<string | null>(null);
  const slashActive = !disabled && SLASH_COMMAND.test(text);
  const slashOpen = slashActive && dismissedAt !== text;
  const open = manualOpen || slashOpen;

  const [replies, setReplies] = useState<SavedReply[] | null>(null);
  const [loadedFor, setLoadedFor] = useState<string>();
  const [loadError, setLoadError] = useState<string>();
  const [query, setQuery] = useState("");
  // `null`: the list; `{}`: a new reply; `{ reply }`: one being changed.
  const [form, setForm] = useState<null | { reply?: SavedReply }>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const response = await fetch(
          `/api/chat/conversations/${conversationId}/saved-replies`,
          { signal },
        );
        const payload = await response.json().catch(() => null);
        if (!response.ok || !payload?.success) {
          throw new Error(payload?.message || labels.error);
        }
        setReplies(payload.data.replies as SavedReply[]);
        setLoadedFor(conversationId);
        setLoadError(undefined);
      } catch (error) {
        if (signal?.aborted) return;
        setLoadError(error instanceof Error ? error.message : labels.error);
        setLoadedFor(conversationId);
      }
    },
    [conversationId, labels.error],
  );

  // Read when first opened for a conversation, not with every keystroke.
  useEffect(() => {
    if (!open || loadedFor === conversationId) return;
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [open, loadedFor, conversationId, load]);

  const loading = open && loadedFor !== conversationId;
  const term = (slashOpen && !manualOpen ? text.slice(1) : query)
    .trim()
    .toLowerCase();
  const visible = (loadedFor === conversationId ? (replies ?? []) : []).filter(
    (reply) =>
      !term ||
      reply.title.toLowerCase().includes(term) ||
      reply.body.toLowerCase().includes(term),
  );

  const close = () => {
    setManualOpen(false);
    setQuery("");
    setForm(null);
    if (slashActive) setDismissedAt(text);
  };

  const openForm = (reply?: SavedReply) => {
    setTitle(reply?.title ?? "");
    setBody(reply?.body ?? "");
    setForm({ reply });
    setManualOpen(true);
  };

  const submit = async () => {
    if (!form || saving || !title.trim() || !body.trim()) return;
    setSaving(true);
    try {
      const editing = form.reply;
      const response = await fetch(
        editing
          ? `/api/chat/conversations/${conversationId}/saved-replies/${editing._id}`
          : `/api/chat/conversations/${conversationId}/saved-replies`,
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title, body }),
        },
      );
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.message || labels.saveFailed);
      }
      await load();
      setForm(null);
      toast.success(labels.saved);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : labels.saveFailed);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    const editing = form?.reply;
    if (!editing || saving) return;
    setSaving(true);
    try {
      const response = await fetch(
        `/api/chat/conversations/${conversationId}/saved-replies/${editing._id}`,
        { method: "DELETE" },
      );
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.success) {
        throw new Error(payload?.message || labels.saveFailed);
      }
      await load();
      setForm(null);
      toast.success(labels.removed);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : labels.saveFailed);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setManualOpen(true);
        else close();
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="size-8 rounded-full"
          disabled={disabled}
          aria-label={labels.button}
          title={labels.button}
        >
          <Zap className="text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="top"
        className="w-[min(22rem,calc(100vw-2rem))] p-0"
        // Typing "/" keeps the cursor in the reply box; opened by the button,
        // the search field takes it.
        onOpenAutoFocus={(event) => {
          if (slashOpen && !manualOpen) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          if (slashActive) event.preventDefault();
        }}
      >
        {form ? (
          <div className="space-y-3 p-3">
            <button
              type="button"
              className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
              onClick={() => setForm(null)}
            >
              <ArrowLeft className="size-3.5 rtl:rotate-180" />
              {labels.back}
            </button>
            <Input
              autoFocus
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={labels.title}
              aria-label={labels.title}
              maxLength={SAVED_REPLY_TITLE_MAX_LENGTH}
              dir="auto"
            />
            <Textarea
              value={body}
              onChange={(event) => setBody(event.target.value)}
              placeholder={labels.body}
              aria-label={labels.body}
              maxLength={SAVED_REPLY_BODY_MAX_LENGTH}
              rows={5}
              dir="auto"
              className="min-h-28 resize-none"
            />
            <div className="flex items-center justify-between gap-2">
              {form.reply ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  disabled={saving}
                  onClick={() => void remove()}
                >
                  <Trash2 />
                  {labels.remove}
                </Button>
              ) : (
                <span />
              )}
              <Button
                type="button"
                size="sm"
                disabled={saving || !title.trim() || !body.trim()}
                onClick={() => void submit()}
              >
                {saving ? <Loader2 className="animate-spin" /> : null}
                {labels.save}
              </Button>
            </div>
          </div>
        ) : (
          <>
            {slashOpen && !manualOpen ? (
              <p className="border-b px-3 py-2 text-xs text-muted-foreground">
                {labels.typeHint}
              </p>
            ) : (
              <div className="relative border-b p-2">
                <Search
                  className="pointer-events-none absolute start-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  autoFocus
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={labels.search}
                  aria-label={labels.search}
                  className="h-9 rounded-full ps-8"
                />
              </div>
            )}
            <div className="max-h-72 overflow-y-auto p-1.5" aria-busy={loading}>
              {loading ? (
                <div className="grid h-24 place-items-center">
                  <Loader2 className="size-5 animate-spin text-muted-foreground" />
                </div>
              ) : loadError ? (
                <p className="px-3 py-6 text-center text-sm text-destructive">
                  {loadError}
                </p>
              ) : visible.length === 0 ? (
                <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                  {labels.empty}
                </p>
              ) : (
                <ul className="space-y-0.5">
                  {visible.map((reply) => (
                    <li key={reply._id} className="group relative">
                      <button
                        type="button"
                        className="block w-full rounded-xl p-2 pe-9 text-start hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                        onClick={() => {
                          onPick(reply.body, slashActive);
                          close();
                        }}
                      >
                        <span className="block truncate text-sm font-medium">
                          {reply.title}
                        </span>
                        <span
                          dir="auto"
                          className="mt-0.5 line-clamp-2 text-xs text-muted-foreground"
                        >
                          {reply.body}
                        </span>
                      </button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className={cn(
                          "absolute end-1 top-1.5 size-7 rounded-full opacity-0 transition-opacity",
                          "group-hover:opacity-100 focus-visible:opacity-100",
                        )}
                        onClick={() => openForm(reply)}
                        aria-label={`${labels.edit}: ${reply.title}`}
                        title={labels.edit}
                      >
                        <Pencil className="size-3.5" />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="border-t p-1.5">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full justify-start"
                onClick={() => openForm()}
              >
                <Plus />
                {labels.create}
              </Button>
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
