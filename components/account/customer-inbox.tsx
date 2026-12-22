"use client";

import { useCallback, useEffect, useState, type ComponentProps } from "react";
import { useTranslations } from "next-intl";
import { ArrowLeft } from "lucide-react";
import Link from "@/components/language/link";
import { Button } from "@/components/ui/button";
import { ConversationInbox } from "@/components/chat/inbox/conversation-inbox";
import type { PinnedThread } from "@/components/chat/inbox/conversation-list";
import type { RiderChatList, RiderChatSummary } from "@/contracts/mobile/shop/v1/rider-chat";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import { apiClient } from "@/lib/api/client";
import { Initial, RiderChatThread } from "./rider-chat-sheet";

/** The rider chats are read again this often while the inbox is in front. */
const POLL_MS = 20_000;

const idOf = (chat: RiderChatSummary) => `${chat.orderId}:${chat.jobId}`;

/**
 * The account's inbox: the conversations with the store and, above them in the
 * same list, the chats with the riders who deliver the shopper's orders, as the
 * shopper app's Messages lists them. A rider chat opens in the thread pane like
 * a conversation. The rider chats are read again every few seconds while the
 * tab is in front, and after anything the open chat changes.
 */
export function CustomerInbox({
  initialRiderChats,
  ...inbox
}: Omit<ComponentProps<typeof ConversationInbox>, "pinned"> & { initialRiderChats: RiderChatList }) {
  const tf = useFallbackTranslator(useTranslations());
  const [list, setList] = useState(initialRiderChats);

  const refresh = useCallback(async () => {
    try {
      setList(await apiClient.get<RiderChatList>("/api/rider-chats", { query: { limit: 40 } }));
    } catch {
      // The rows shown stay; the next read tries again.
    }
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const nameOf = (chat: RiderChatSummary) => chat.riderFirstName ?? tf("orders.riderChat.yourRider", "Your rider");
  const items: PinnedThread[] = list.items.map((chat) => ({
    id: idOf(chat),
    name: nameOf(chat),
    context: [
      chat.canSend ? tf("orders.riderChat.yourRider", "Your rider") : tf("orders.riderChat.closedShort", "Chat closed"),
      chat.vendorName,
      tf("orders.riderChat.orderNumber", "Order #{number}", { number: chat.orderNumber }),
    ]
      .filter(Boolean)
      .join(" · "),
    preview: chat.lastMessageFromMe
      ? tf("orders.riderChat.you", "You: {text}", { text: chat.lastMessagePreview })
      : chat.lastMessagePreview,
    at: chat.lastMessageAt,
    unreadCount: chat.unreadCount,
  }));

  return (
    <ConversationInbox
      {...inbox}
      pinned={{
        heading: tf("orders.riderChat.inboxTitle", "Chats with your riders"),
        items,
        renderThread: (id, back) => {
          const chat = list.items.find((item) => idOf(item) === id);
          if (!chat) return null;
          const name = nameOf(chat);
          return (
            <>
              <header className="flex h-16 shrink-0 items-center gap-3 border-b px-4 lg:ps-5">
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-9 shrink-0 rounded-full lg:hidden"
                  onClick={back.onBack}
                  aria-label={back.label}
                >
                  <ArrowLeft className="rtl:rotate-180" />
                </Button>
                <Initial name={name} />
                <div className="min-w-0">
                  <p className="truncate font-semibold">{name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {tf("orders.riderChat.yourRider", "Your rider")} ·{" "}
                    <Link href={`/account/orders/${chat.orderId}`} className="hover:underline">
                      {tf("orders.riderChat.orderNumber", "Order #{number}", { number: chat.orderNumber })}
                    </Link>
                  </p>
                </div>
              </header>
              <RiderChatThread
                key={id}
                orderId={chat.orderId}
                jobId={chat.jobId}
                riderName={name}
                onChange={() => void refresh()}
              />
            </>
          );
        },
      }}
    />
  );
}
