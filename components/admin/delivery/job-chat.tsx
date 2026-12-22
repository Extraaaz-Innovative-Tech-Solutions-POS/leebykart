"use client";

import { useEffect, useState } from "react";
import { MessageSquare } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiClient, describeApiError } from "@/lib/api/client";
import type { DispatchJobDetail } from "@/lib/delivery/job-detail";

type JobChats = DispatchJobDetail["chats"];

const CLOSED_REASON: Record<string, string> = {
  delivered: "the order was delivered",
  returned: "the order went back to the store",
  cancelled: "the order was cancelled",
  reassigned: "the job went to another rider",
};

const when = (value: string) =>
  new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * "Chat with customer": everything the job's rider and the customer wrote to
 * each other, read-only (staff read it for disputes and support). One block per
 * rider the job has had; nobody writes here.
 */
export function JobChatSection({ chats }: { chats: JobChats }) {
  return (
    <section aria-labelledby="job-chat-title" className="space-y-3">
      <h3 id="job-chat-title" className="text-sm font-semibold">
        Chat with customer
      </h3>
      {chats.length === 0 ? (
        <p className="text-sm text-muted-foreground">No chat yet. It opens when a rider is given the job.</p>
      ) : (
        chats.map((chat) => (
          <div key={chat.id} className="space-y-2 rounded-md border p-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">
                {chat.riderName} and {chat.customerName}
              </span>
              <Badge variant={chat.open ? "default" : "secondary"}>{chat.open ? "Open" : "Closed"}</Badge>
              {!chat.open && chat.closedReason ? (
                <span className="text-xs text-muted-foreground">
                  Closed because {CLOSED_REASON[chat.closedReason] ?? "the job ended"}
                  {chat.closedAt ? `, ${when(chat.closedAt)}` : ""}
                </span>
              ) : null}
            </div>
            {chat.truncated ? (
              <p className="text-xs text-muted-foreground">Older messages are not shown.</p>
            ) : null}
            {chat.messages.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing was written.</p>
            ) : (
              <ol className="space-y-2">
                {chat.messages.map((message) => (
                  <li key={message.id} className="text-sm">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-medium">{message.senderName}</span>
                      <span className="text-xs text-muted-foreground">
                        {message.from === "rider" ? "Rider" : "Customer"} · {when(message.createdAt)}
                      </span>
                    </div>
                    <p className="whitespace-pre-wrap break-words">{message.body}</p>
                  </li>
                ))}
              </ol>
            )}
          </div>
        ))
      )}
    </section>
  );
}

/** A button on a board row that opens the job's chat transcript. */
export function JobChatButton({ jobId, orderNumber }: { jobId: string; orderNumber?: string }) {
  const [open, setOpen] = useState(false);
  const [chats, setChats] = useState<JobChats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    apiClient.get<DispatchJobDetail>(`/api/admin/dispatch/jobs/${jobId}`).then(
      (detail) => {
        if (!cancelled) setChats(detail.chats ?? []);
      },
      (failure) => {
        if (!cancelled) setError(describeApiError(failure, "The chat could not be loaded."));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [open, jobId]);

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 px-2 text-xs"
        onClick={() => {
          setChats(null);
          setError(null);
          setOpen(true);
        }}
        aria-label={`Chat with customer, order ${orderNumber ?? jobId}`}
      >
        <MessageSquare className="me-1 h-3.5 w-3.5" aria-hidden />
        Chat
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Chat with customer</DialogTitle>
            <DialogDescription>Order {orderNumber ?? jobId}. Read-only.</DialogDescription>
          </DialogHeader>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : chats ? (
            <JobChatSection chats={chats} />
          ) : (
            <p className="text-sm text-muted-foreground">Loading…</p>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
