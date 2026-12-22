"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { MessageCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import type { ScanEvent } from "@/components/shipping/scan-history";
import type { RiderChat } from "@/contracts/mobile/shop/v1/rider-chat";
import { useFallbackTranslator } from "@/hooks/use-fallback-translator";
import {
  OrderStatusTimeline,
  statusSteps,
  type RiderDeliveryView,
  type StatusParcel,
} from "./order-status-timeline";
import { RiderChatSheet } from "./rider-chat-sheet";

/** What the section reads of `GET /api/orders/[id]`. */
export interface TrackedOrder {
  _id: string;
  orderNumber: string;
  status: string;
  createdAt: string;
  processingAt?: string;
  shippedAt?: string;
  deliveredAt?: string;
  cancelledAt?: string;
  trackingEvents?: ScanEvent[];
  delivery?: RiderDeliveryView;
  subOrders?: Array<{
    _id?: string;
    vendorId?: string;
    vendorName?: string;
    status: string;
    shippedAt?: string;
    deliveredAt?: string;
    events?: ScanEvent[];
    delivery?: RiderDeliveryView;
  }>;
  riderChats?: RiderChat[];
}

/**
 * The account order page's tracking, as the shopper app shows it: the order's
 * status steps (each seller's parcel on its own on a split order), the store's
 * rider while they carry it, and "Chat with Karim" for each rider chat of the
 * order. The rider's push opens the page at `?riderChat={jobId}`, which opens
 * that chat.
 */
export function OrderTrackingSection({
  order,
  onChange,
}: {
  order: TrackedOrder;
  /** A message was sent or read: the order's unread counts move. */
  onChange: () => void;
}) {
  const tf = useFallbackTranslator(useTranslations());
  const searchParams = useSearchParams();
  const chats = order.riderChats ?? [];
  const [openJob, setOpenJob] = useState<string | null>(() => {
    // Null outside the app router (a test render).
    const asked = searchParams?.get("riderChat");
    return asked && chats.some((chat) => chat.jobId === asked) ? asked : null;
  });

  const shipments = order.subOrders ?? [];
  const parcels: StatusParcel[] =
    shipments.length > 1
      ? shipments.map((shipment, index) => ({
          key: shipment._id ?? shipment.vendorId ?? String(index),
          vendorName: shipment.vendorName,
          delivery: shipment.delivery,
          steps: statusSteps(
            shipment.status,
            {
              placedAt: order.createdAt,
              shippedAt: shipment.shippedAt,
              deliveredAt: shipment.deliveredAt,
              cancelledAt: order.cancelledAt,
            },
            shipment.events,
            shipment.delivery,
          ),
        }))
      : [
          {
            key: "order",
            delivery: order.delivery,
            steps: statusSteps(
              order.status,
              {
                placedAt: order.createdAt,
                processingAt: order.processingAt,
                shippedAt: order.shippedAt,
                deliveredAt: order.deliveredAt,
                cancelledAt: order.cancelledAt,
              },
              order.trackingEvents,
              order.delivery,
            ),
          },
        ];

  const nameOf = (chat: RiderChat) =>
    chat.riderFirstName ?? tf("orders.riderChat.yourRider", "Your rider");
  const opened = chats.find((chat) => chat.jobId === openJob);

  return (
    <>
      <OrderStatusTimeline
        parcels={parcels}
        action={
          chats.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {chats.map((chat) => (
                <Button
                  key={chat.jobId}
                  variant={chat.canSend ? "default" : "outline"}
                  size="sm"
                  onClick={() => setOpenJob(chat.jobId)}
                >
                  <MessageCircle className="me-2 h-4 w-4" aria-hidden />
                  {chat.riderFirstName
                    ? tf("orders.riderChat.chatWith", "Chat with {name}", { name: chat.riderFirstName })
                    : tf("orders.riderChat.chatWithRider", "Chat with your rider")}
                  {chat.unreadCount > 0 ? (
                    <span className="ms-2 min-w-5 rounded-full bg-destructive px-1.5 text-center text-xs font-semibold leading-5 text-white">
                      <span className="sr-only">
                        {tf("orders.riderChat.unread", "{count} unread", { count: chat.unreadCount })}
                      </span>
                      <span aria-hidden>{chat.unreadCount}</span>
                    </span>
                  ) : null}
                </Button>
              ))}
            </div>
          ) : undefined
        }
      />
      {opened ? (
        <RiderChatSheet
          orderId={order._id}
          jobId={opened.jobId}
          riderName={nameOf(opened)}
          orderNumber={order.orderNumber}
          open
          onOpenChange={(open) => {
            if (!open) setOpenJob(null);
          }}
          onChange={onChange}
        />
      ) : null}
    </>
  );
}
