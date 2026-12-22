"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Loader2, Lock, SendHorizontal } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import {
  RIDER_CHAT_MESSAGE_MAX_LENGTH,
  type RiderChat,
  type RiderChatMessage,
  type RiderChatMessagePage,
  type RiderChatSendResult,
} from "@/contracts/mobile/shop/v1/rider-chat";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { apiClient, ApiClientError } from "@/lib/api/client";
import { cn } from "@/lib/utils";

/** While the chat is open and the tab in front, it is read again this often. */
const POLL_MS = 5_000;
const PAGE_SIZE = 30;
/** Messages of one side further apart than this start a new run, with its own time. */
const RUN_GAP_MS = 5 * 60_000;

type Pending = { clientMessageId: string; body: string; failed: boolean; error?: string };

export interface RiderChatSheetProps {
  orderId: string;
  jobId: string;
  /** "Karim", or "Your rider" when the store did not send a name. */
  riderName: string;
  orderNumber?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Something changed that a list or a button counts: a message sent, the chat read. */
  onChange?: () => void;
}

/**
 * The chat with the rider who delivers one of the shopper's orders, on the
 * account's order page and in its inbox: the messages, newest at the bottom,
 * read again every few seconds while it is open, marked read as they arrive,
 * and the composer while the rider is on the job. A closed chat stays readable
 * and says why it closed. The shopper app draws the same chat
 * (`/account/orders/[id]/rider-chat/[jobId]`).
 */
export function RiderChatSheet({
  orderId,
  jobId,
  riderName,
  orderNumber,
  open,
  onOpenChange,
  onChange,
}: RiderChatSheetProps) {
  const tf = useFallbackTranslator(useTranslations());

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full gap-0 p-0 sm:max-w-md">
        <SheetHeader className="border-b px-5 py-4 pe-12">
          <div className="flex items-center gap-3">
            <Initial name={riderName} />
            <div className="min-w-0">
              <SheetTitle className="truncate">{riderName}</SheetTitle>
              <SheetDescription className="truncate">
                {orderNumber
                  ? tf("orders.riderChat.yourRiderOnOrder", "Your rider · Order #{number}", {
                      number: orderNumber,
                    })
                  : tf("orders.riderChat.yourRider", "Your rider")}
              </SheetDescription>
            </div>
          </div>
        </SheetHeader>
        {open ? (
          <RiderChatThread orderId={orderId} jobId={jobId} riderName={riderName} onChange={onChange} />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

/** The first letter of a name in a circle. */
export function Initial({ name, className }: { name: string; className?: string }) {
  const letter = Array.from(name.trim())[0]?.toUpperCase() ?? "";
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold",
        className,
      )}
    >
      {letter}
    </span>
  );
}

/**
 * The chat itself, under whatever header holds it (this sheet, or the account
 * inbox's thread pane): the messages and the composer, or why it closed. Give
 * it a `key` per chat so another chat starts from nothing.
 */
export function RiderChatThread({
  orderId,
  jobId,
  riderName,
  onChange,
}: {
  orderId: string;
  jobId: string;
  riderName: string;
  onChange?: () => void;
}) {
  const tf = useFallbackTranslator(useTranslations());
  const base = `/api/orders/${orderId}/rider-chats/${jobId}`;
  const [latest, setLatest] = useState<RiderChatMessagePage | null>(null);
  const [older, setOlder] = useState<RiderChatMessage[]>([]);
  const [olderCursor, setOlderCursor] = useState<string | null | undefined>(undefined);
  const [olderLoading, setOlderLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  const changed = useRef(onChange);
  useEffect(() => {
    changed.current = onChange;
  });

  const read = useCallback(async () => {
    try {
      const page = await apiClient.get<RiderChatMessagePage>(`${base}/messages`, {
        query: { limit: PAGE_SIZE },
      });
      setLatest(page);
      setLoadError(null);
      if (page.chat.unreadCount > 0) {
        await apiClient.post(`${base}/read`).catch(() => undefined);
        changed.current?.();
      }
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : String(error));
    }
  }, [base]);

  // Read at once, then again every few seconds while the tab is in front.
  useEffect(() => {
    void read();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void read();
    }, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void read();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [read]);

  const nextOlder = olderCursor === undefined ? latest?.nextCursor : olderCursor;
  const loadOlder = async () => {
    if (!nextOlder || olderLoading) return;
    setOlderLoading(true);
    try {
      const page = await apiClient.get<RiderChatMessagePage>(`${base}/messages`, {
        query: { limit: PAGE_SIZE, cursor: nextOlder },
      });
      setOlder((current) => [...current, ...page.items]);
      setOlderCursor(page.nextCursor);
    } catch {
      // The button stays: another tap tries again.
    } finally {
      setOlderLoading(false);
    }
  };

  /** Oldest first, each message once: the latest page and the older pages overlap as new ones arrive. */
  const messages = useMemo(() => {
    const byId = new Map<string, RiderChatMessage>();
    for (const message of [...older, ...(latest?.items ?? [])]) byId.set(message.id, message);
    return [...byId.values()].sort(
      (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt),
    );
  }, [latest, older]);
  const storedIds = new Set(messages.map((message) => message.clientMessageId).filter(Boolean));
  const waiting = pending.filter((reply) => !storedIds.has(reply.clientMessageId));

  const send = async (reply: Pending) => {
    setPending((current) => [
      ...current.filter((item) => item.clientMessageId !== reply.clientMessageId),
      { ...reply, failed: false, error: undefined },
    ]);
    try {
      const result = await apiClient.post<RiderChatSendResult>(`${base}/messages`, {
        message: reply.body,
        clientMessageId: reply.clientMessageId,
      });
      setLatest((current) =>
        current
          ? {
              ...current,
              chat: result.chat,
              items: [result.message, ...current.items.filter((item) => item.id !== result.message.id)],
            }
          : current,
      );
      setPending((current) => current.filter((item) => item.clientMessageId !== reply.clientMessageId));
      changed.current?.();
    } catch (error) {
      const closed = error instanceof ApiClientError && error.status === 409;
      setPending((current) =>
        current.map((item) =>
          item.clientMessageId === reply.clientMessageId
            ? { ...item, failed: true, error: error instanceof Error ? error.message : undefined }
            : item,
        ),
      );
      // The chat closed under the shopper: read it again for why.
      if (closed) void read();
    }
  };

  if (!latest) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        {loadError ? (
          <>
            <AlertCircle className="size-6 text-destructive" aria-hidden />
            <p className="text-sm text-muted-foreground">
              {tf("orders.riderChat.readFailed", "The messages could not be loaded.")}
            </p>
            <Button variant="outline" size="sm" onClick={() => void read()}>
              {tf("orders.riderChat.retry", "Try again")}
            </Button>
          </>
        ) : (
          <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />
        )}
      </div>
    );
  }

  return (
    <>
      <Messages
        messages={messages}
        pending={waiting}
        chat={latest.chat}
        riderName={riderName}
        olderAvailable={Boolean(nextOlder)}
        olderLoading={olderLoading}
        onOlder={() => void loadOlder()}
        onRetry={(reply) => void send(reply)}
      />
      {latest.chat.canSend ? (
        <Composer
          onSend={(body) =>
            void send({ clientMessageId: crypto.randomUUID(), body, failed: false })
          }
        />
      ) : (
        <ClosedNotice reason={latest.chat.closedReason} />
      )}
    </>
  );
}

function Messages({
  messages,
  pending,
  chat,
  riderName,
  olderAvailable,
  olderLoading,
  onOlder,
  onRetry,
}: {
  messages: RiderChatMessage[];
  pending: Pending[];
  chat: RiderChat;
  riderName: string;
  olderAvailable: boolean;
  olderLoading: boolean;
  onOlder: () => void;
  onRetry: (reply: Pending) => void;
}) {
  const tf = useFallbackTranslator(useTranslations());
  const locale = useLocale();
  const scroller = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const count = messages.length + pending.length;

  // New messages keep the newest in view, unless the shopper scrolled back to read.
  useLayoutEffect(() => {
    const node = scroller.current;
    if (node && stuck.current) node.scrollTop = node.scrollHeight;
  }, [count]);

  const peerRead = chat.peerReadAt ? Date.parse(chat.peerReadAt) : Number.NaN;
  const seenId = Number.isNaN(peerRead)
    ? undefined
    : [...messages].reverse().find((message) => message.fromMe && Date.parse(message.createdAt) <= peerRead)?.id;
  const dayOf = (iso: string) => new Date(iso).toDateString();
  const clock = (iso: string) =>
    new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(new Date(iso));

  return (
    <div
      ref={scroller}
      onScroll={(event) => {
        const node = event.currentTarget;
        stuck.current = node.scrollHeight - node.scrollTop - node.clientHeight < 48;
      }}
      className="flex-1 overflow-y-auto px-4 py-3"
      aria-live="polite"
    >
      {olderAvailable ? (
        <div className="flex justify-center pb-2">
          <Button variant="ghost" size="sm" onClick={onOlder} disabled={olderLoading}>
            {olderLoading ? <Loader2 className="me-2 size-4 animate-spin" aria-hidden /> : null}
            {tf("orders.riderChat.loadEarlier", "Load earlier messages")}
          </Button>
        </div>
      ) : null}
      {messages.length === 0 && pending.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          {tf("orders.riderChat.empty", "No messages yet. Write to your rider about this delivery.")}
        </p>
      ) : null}
      {messages.map((message, index) => {
        const previous = messages[index - 1];
        const next = messages[index + 1];
        const newDay = !previous || dayOf(previous.createdAt) !== dayOf(message.createdAt);
        const together = (other?: RiderChatMessage) =>
          other !== undefined &&
          other.fromMe === message.fromMe &&
          dayOf(other.createdAt) === dayOf(message.createdAt) &&
          Math.abs(Date.parse(other.createdAt) - Date.parse(message.createdAt)) <= RUN_GAP_MS;
        const startsRun = !together(previous);
        const endsRun = !together(next) && !(message.fromMe && next === undefined && pending.length > 0);
        const seen = message.id === seenId;
        return (
          <div key={message.id}>
            {newDay ? (
              <p className="pb-1 pt-4 text-center text-xs font-medium text-muted-foreground">
                {new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(
                  new Date(message.createdAt),
                )}
              </p>
            ) : null}
            <Bubble
              mine={message.fromMe}
              first={startsRun}
              body={message.body}
              who={message.fromMe ? undefined : riderName}
            />
            {endsRun || seen ? (
              <p
                className={cn(
                  "pt-1 text-xs text-muted-foreground",
                  message.fromMe ? "text-end" : "ps-10",
                )}
              >
                {[endsRun ? clock(message.createdAt) : null, seen ? tf("orders.riderChat.seen", "Seen") : null]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            ) : null}
          </div>
        );
      })}
      {pending.map((reply) => (
        <div key={reply.clientMessageId}>
          <Bubble mine first={false} body={reply.body} faded={!reply.failed} failed={reply.failed} />
          {reply.failed ? (
            <div className="flex flex-col items-end gap-1 pt-1">
              <p className="flex items-center gap-1 text-xs text-destructive">
                <AlertCircle className="size-3.5" aria-hidden />
                {reply.error || tf("orders.riderChat.notSent", "Not sent")}
              </p>
              <Button variant="link" size="sm" className="h-auto p-0" onClick={() => onRetry(reply)}>
                {tf("orders.riderChat.retry", "Try again")}
              </Button>
            </div>
          ) : (
            <p className="pt-1 text-end text-xs text-muted-foreground">
              {tf("orders.riderChat.sending", "Sending…")}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

function Bubble({
  mine,
  first,
  body,
  who,
  faded = false,
  failed = false,
}: {
  mine: boolean;
  first: boolean;
  body: string;
  /** The rider's name: their initial beside the run's first bubble. */
  who?: string;
  faded?: boolean;
  failed?: boolean;
}) {
  return (
    <div className={cn("flex items-end gap-2", first ? "pt-3" : "pt-1", mine ? "justify-end ps-10" : "pe-10")}>
      {mine ? null : first && who ? (
        <Initial name={who} className="size-8 text-xs" />
      ) : (
        <span className="w-8 shrink-0" aria-hidden />
      )}
      <p
        className={cn(
          "max-w-full whitespace-pre-wrap break-words rounded-[20px] px-4 py-2.5 text-sm",
          mine ? "bg-primary text-primary-foreground" : "bg-muted text-foreground",
          first && (mine ? "rounded-se-md" : "rounded-ss-md"),
          faded && "opacity-70",
          failed && "ring-2 ring-destructive",
        )}
      >
        {body}
      </p>
    </div>
  );
}

function Composer({ onSend }: { onSend: (body: string) => void }) {
  const tf = useFallbackTranslator(useTranslations());
  const [text, setText] = useState("");
  const body = text.trim();

  const submit = () => {
    if (!body) return;
    onSend(body);
    setText("");
  };

  return (
    <form
      className="flex items-end gap-2 border-t p-3"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit();
          }
        }}
        rows={1}
        maxLength={RIDER_CHAT_MESSAGE_MAX_LENGTH}
        placeholder={tf("orders.riderChat.placeholder", "Write a message")}
        aria-label={tf("orders.riderChat.placeholder", "Write a message")}
        className="max-h-32 min-h-10 resize-none rounded-2xl"
      />
      <Button
        type="submit"
        size="icon"
        className="size-10 shrink-0 rounded-full"
        disabled={!body}
        aria-label={tf("orders.riderChat.send", "Send")}
      >
        <SendHorizontal className="size-4 rtl:rotate-180" aria-hidden />
      </Button>
    </form>
  );
}

function ClosedNotice({ reason }: { reason?: string }) {
  const tf = useFallbackTranslator(useTranslations());
  const words: Record<string, [string, string]> = {
    delivered: ["orders.riderChat.closed.delivered", "This chat closed when your parcel was delivered."],
    returned: ["orders.riderChat.closed.returned", "This chat closed when the parcel went back to the store."],
    cancelled: ["orders.riderChat.closed.cancelled", "This chat closed when the order was cancelled."],
    reassigned: ["orders.riderChat.closed.reassigned", "Another rider took over this delivery, so this chat is closed."],
  };
  const [key, fallback] = (reason && words[reason]) || [
    "orders.riderChat.closed.other",
    "This chat is closed.",
  ];
  return (
    <div className="flex items-center gap-2 border-t bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
      <Lock className="size-4 shrink-0" aria-hidden />
      {tf(key, fallback)}
    </div>
  );
}
