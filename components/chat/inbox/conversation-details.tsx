"use client";

import { useMemo, useState } from "react";
import {
  ArrowLeft,
  Ban,
  ChevronRight,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Link as LinkIcon,
  Mail,
  Paperclip,
  Phone,
  ShieldCheck,
} from "lucide-react";
import Link from "@/components/language/link";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/utils";
import { ConversationAssignmentControl } from "@/components/chat/conversation-assignment-control";
import { channelLabel } from "@/lib/conversations/channels";
import type {
  ConversationDTO,
  ConversationMessageDTO,
} from "@/lib/conversations/types";
import { formatFileSize, getInitials } from "./shared";

type DetailsView = "details" | "media";
type MediaTab = "media" | "files" | "links";

interface ConversationDetailsProps {
  viewerMode: "customer" | "store";
  conversation: ConversationDTO;
  messages: ConversationMessageDTO[];
  onConversationUpdated: (conversation: ConversationDTO) => void;
  /** Marks the thread as spam, or takes it out of spam (store only). */
  onUpdateStatus: (status: "open" | "spam") => void;
  /** Goes back to the thread, on a screen where the panel fills the pane. */
  onBack: () => void;
  /** The shopper's profile in the admin, when the viewer may open it. */
  customerProfileHref?: string;
  /** The store's page, for the shopper's side. */
  visitStoreHref?: string;
  labels: {
    details: string;
    visitStore: string;
    viewProfile: string;
    assignedTo: string;
    markSpam: string;
    notSpam: string;
    spamTitle: string;
    spamDescription: string;
    cancel: string;
    mediaAndFiles: string;
    media: string;
    files: string;
    links: string;
    noMedia: string;
    noFiles: string;
    noLinks: string;
    subject: string;
    back: string;
    storeSupport: string;
  };
}

const URL_PATTERN = /https?:\/\/[^\s]+/g;

export function ConversationDetails({
  viewerMode,
  conversation,
  messages,
  onConversationUpdated,
  onUpdateStatus,
  onBack,
  customerProfileHref,
  visitStoreHref,
  labels,
}: ConversationDetailsProps) {
  const [view, setView] = useState<DetailsView>("details");
  const [mediaTab, setMediaTab] = useState<MediaTab>("media");
  const [confirmingSpam, setConfirmingSpam] = useState(false);

  const { mediaItems, fileItems, linkItems } = useMemo(() => {
    const media: Array<{ key: string; attachment: ConversationMessageDTO["attachments"][number] }> =
      [];
    const files: typeof media = [];
    const links: Array<{ key: string; url: string }> = [];

    for (const message of messages) {
      message.attachments.forEach((attachment, index) => {
        const entry = { key: `${message._id}-${index}`, attachment };
        if (attachment.type === "image" || attachment.type === "video") {
          media.push(entry);
        } else {
          files.push(entry);
        }
      });
      const matches = message.body?.match(URL_PATTERN);
      if (matches) {
        matches.forEach((url, index) =>
          links.push({ key: `${message._id}-link-${index}`, url }),
        );
      }
    }

    return {
      mediaItems: media.reverse(),
      fileItems: files.reverse(),
      linkItems: links.reverse(),
    };
  }, [messages]);

  const isSpam = conversation.status === "spam";
  const displayName =
    viewerMode === "store"
      ? conversation.contact.name
      : conversation.ownerName || labels.storeSupport;
  const avatarImage =
    viewerMode === "store" ? conversation.contact.image : conversation.ownerImage;

  if (view === "media") {
    return (
      <>
        <div className="flex h-16 shrink-0 items-center gap-2 border-b px-4">
          <Button
            variant="ghost"
            size="icon"
            className="size-8 shrink-0 rounded-full"
            onClick={() => setView("details")}
            aria-label={labels.back}
          >
            <ArrowLeft className="rtl:rotate-180" />
          </Button>
          <h3 className="text-base font-bold">{labels.mediaAndFiles}</h3>
        </div>

        <div className="flex shrink-0 border-b">
          {(["media", "files", "links"] as MediaTab[]).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setMediaTab(tab)}
              className={cn(
                "relative flex-1 py-2.5 text-xs font-medium transition-colors",
                mediaTab === tab
                  ? "text-primary"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {labels[tab]}
              {mediaTab === tab ? (
                <span className="absolute inset-x-0 bottom-0 h-0.5 bg-primary" />
              ) : null}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {mediaTab === "media" ? (
            mediaItems.length === 0 ? (
              <EmptyPanel icon={ImageIcon} text={labels.noMedia} />
            ) : (
              <div className="grid grid-cols-3 gap-1">
                {mediaItems.map(({ key, attachment }) => (
                  <a
                    key={key}
                    href={attachment.url}
                    target="_blank"
                    rel="noreferrer"
                    className="relative aspect-square overflow-hidden rounded-md bg-muted"
                  >
                    {attachment.type === "image" ? (
                      // Provider media is served through an authenticated
                      // same-origin endpoint when its upstream URL is private.
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={attachment.url}
                        alt={attachment.name || ""}
                        loading="lazy"
                        className="size-full object-cover"
                      />
                    ) : (
                      <span className="grid size-full place-items-center">
                        <Paperclip className="size-4 text-muted-foreground" />
                      </span>
                    )}
                  </a>
                ))}
              </div>
            )
          ) : mediaTab === "files" ? (
            fileItems.length === 0 ? (
              <EmptyPanel icon={FileText} text={labels.noFiles} />
            ) : (
              <div className="space-y-1">
                {fileItems.map(({ key, attachment }) => (
                  <a
                    key={key}
                    href={attachment.url}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center gap-2.5 rounded-lg p-2 transition-colors hover:bg-muted/60"
                  >
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                      <FileText className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium">
                        {attachment.name || attachment.url}
                      </span>
                      <span className="block text-[10px] text-muted-foreground">
                        {formatFileSize(attachment.size)}
                      </span>
                    </span>
                  </a>
                ))}
              </div>
            )
          ) : linkItems.length === 0 ? (
            <EmptyPanel icon={LinkIcon} text={labels.noLinks} />
          ) : (
            <div className="space-y-1">
              {linkItems.map(({ key, url }) => (
                <a
                  key={key}
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2.5 rounded-lg p-2 transition-colors hover:bg-muted/60"
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                    <LinkIcon className="size-4" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs font-medium text-primary">
                    {url}
                  </span>
                </a>
              ))}
            </div>
          )}
        </div>
      </>
    );
  }

  const store = viewerMode === "store";

  return (
    <>
      <div className="flex h-16 shrink-0 items-center gap-2 border-b px-4 lg:px-6">
        {/* Below `lg` the panel fills the pane, so it needs a way back. */}
        <Button
          variant="ghost"
          size="icon"
          className="size-8 shrink-0 rounded-full lg:hidden"
          onClick={onBack}
          aria-label={labels.back}
        >
          <ArrowLeft className="rtl:rotate-180" />
        </Button>
        <h3 className="text-base font-bold">{labels.details}</h3>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="flex flex-col items-center border-b px-6 pb-5 pt-7 text-center">
          <Avatar className="size-18">
            {avatarImage ? (
              <AvatarImage src={avatarImage} alt={displayName} />
            ) : null}
            <AvatarFallback className="bg-primary/10 text-xl font-bold text-primary">
              {getInitials(displayName)}
            </AvatarFallback>
          </Avatar>
          <h4 className="mt-3 max-w-full truncate text-base font-semibold">
            {displayName}
          </h4>
          {/* The channel is the shopper's no news: every thread of theirs is with a store. */}
          {store ? (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {channelLabel(conversation.channel)}
            </p>
          ) : null}
          {!store && visitStoreHref ? (
            <Button asChild variant="outline" size="sm" className="mt-3.5">
              <Link href={visitStoreHref} target="_blank" rel="noreferrer">
                {labels.visitStore}
                <ExternalLink className="rtl:-scale-x-100" />
              </Link>
            </Button>
          ) : null}
          {store && customerProfileHref ? (
            <Button asChild variant="outline" size="sm" className="mt-3.5">
              <Link href={customerProfileHref}>
                {labels.viewProfile}
                <ExternalLink className="rtl:-scale-x-100" />
              </Link>
            </Button>
          ) : null}
        </div>

        {store ? (
          <div className="border-b px-6 py-4">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {labels.assignedTo}
            </p>
            <ConversationAssignmentControl
              conversation={conversation}
              onUpdated={onConversationUpdated}
              triggerClassName="h-10 w-full"
            />
          </div>
        ) : null}

        {store &&
        (conversation.subject ||
          conversation.contact.email ||
          conversation.contact.phone) ? (
          <dl className="space-y-3 border-b px-6 py-4 text-xs">
            {conversation.subject ? (
              <Row label={labels.subject} value={conversation.subject} />
            ) : null}
            {conversation.contact.email ? (
              <Row
                icon={Mail}
                label={conversation.contact.email}
                href={`mailto:${conversation.contact.email}`}
              />
            ) : null}
            {conversation.contact.phone ? (
              <Row
                icon={Phone}
                label={conversation.contact.phone}
                href={`tel:${conversation.contact.phone}`}
              />
            ) : null}
          </dl>
        ) : null}

        <button
          type="button"
          onClick={() => setView("media")}
          className="flex w-full items-center gap-3 border-b px-6 py-4 text-start transition-colors hover:bg-muted/50"
        >
          <ImageIcon className="size-[18px] text-muted-foreground" />
          <span className="flex-1 text-sm font-medium">
            {labels.mediaAndFiles}
          </span>
          <span className="text-xs tabular-nums text-muted-foreground">
            {mediaItems.length + fileItems.length + linkItems.length}
          </span>
          <ChevronRight className="size-4 text-muted-foreground/70 rtl:rotate-180" />
        </button>

        {/* Pinned to the foot, like Instagram's block/report: out of the way. */}
        {store ? (
          <div className="mt-auto border-t px-4 pb-4 pt-2">
            <button
              type="button"
              onClick={() =>
                isSpam ? onUpdateStatus("open") : setConfirmingSpam(true)
              }
              className={cn(
                "flex h-10 w-full items-center gap-2.5 rounded-xl px-2 text-sm font-semibold transition-colors",
                isSpam
                  ? "text-foreground hover:bg-muted/60"
                  : "text-destructive hover:bg-destructive/10",
              )}
            >
              {isSpam ? (
                <ShieldCheck className="size-[17px]" />
              ) : (
                <Ban className="size-[17px]" />
              )}
              {isSpam ? labels.notSpam : labels.markSpam}
            </button>
          </div>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirmingSpam}
        onOpenChange={setConfirmingSpam}
        type="danger"
        title={labels.spamTitle}
        description={labels.spamDescription}
        confirmText={labels.markSpam}
        cancelText={labels.cancel}
        confirmVariant="destructive"
        onConfirm={() => {
          setConfirmingSpam(false);
          onUpdateStatus("spam");
        }}
      />
    </>
  );
}

function Row({
  icon: Icon,
  label,
  value,
  href,
}: {
  icon?: React.ElementType;
  label: string;
  value?: string;
  href?: string;
}) {
  const body = (
    <>
      {Icon ? <Icon className="size-3.5 shrink-0 text-muted-foreground" /> : null}
      <span className="min-w-0 flex-1 break-words">{value || label}</span>
    </>
  );
  return (
    <div>
      {value ? (
        <dt className="mb-0.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
          {label}
        </dt>
      ) : null}
      <dd className="flex items-center gap-2">
        {href ? (
          <a
            href={href}
            className="flex min-w-0 flex-1 items-center gap-2 hover:underline"
          >
            {body}
          </a>
        ) : (
          body
        )}
      </dd>
    </div>
  );
}

function EmptyPanel({
  icon: Icon,
  text,
}: {
  icon: React.ElementType;
  text: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
      <span className="grid size-10 place-items-center rounded-full bg-muted">
        <Icon className="size-4 text-muted-foreground" />
      </span>
      <p className="text-xs text-muted-foreground">{text}</p>
    </div>
  );
}
