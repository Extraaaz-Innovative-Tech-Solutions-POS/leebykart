"use client";

import { ListFilter, Loader2, Search } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { channelLabel } from "@/lib/conversations/channels";
import type { ConversationDTO } from "@/lib/conversations/types";
import type { ConversationChannel } from "@/models/conversation.model";
import { ChannelBadge } from "./channel-badge";
import {
  formatRelativeTime,
  getInitials,
  LIST_TOOLS_THRESHOLD,
  type AssigneeFilter,
  type InboxFilter,
} from "./shared";

/**
 * A thread that is not one of the store's conversations (a shopper's chat with
 * the rider of an order), listed above them and opened by the inbox's owner.
 */
export interface PinnedThread {
  id: string;
  name: string;
  /** The line under the name: whose chat it is, on which order. */
  context: string;
  preview: string;
  /** ISO time of the last message. */
  at: string;
  unreadCount: number;
}

interface ConversationListProps {
  locale: string;
  /** Threads listed above the conversations, under their own heading. */
  pinned?: {
    heading: string;
    items: PinnedThread[];
    selectedId?: string;
    onSelect: (id: string) => void;
  };
  viewerMode: "customer" | "store";
  conversations: ConversationDTO[];
  totalCount: number;
  selectedConversationId?: string;
  onSelect: (conversationId: string) => void;
  search: string;
  onSearchChange: (value: string) => void;
  filter: InboxFilter;
  onFilterChange: (filter: InboxFilter) => void;
  filters: Array<{ key: InboxFilter; label: string }>;
  /** The store's channel and assignee filters; absent on the shopper's side. */
  channelFilter?: ConversationChannel | "all";
  onChannelFilterChange?: (channel: ConversationChannel | "all") => void;
  /** The channels the loaded conversations came in on. */
  channels?: ConversationChannel[];
  assigneeFilter?: AssigneeFilter;
  onAssigneeFilterChange?: (assignee: AssigneeFilter) => void;
  title: string;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  labels: {
    search: string;
    empty: string;
    loadMore: string;
    storeSupport: string;
    count: string;
    /** "3 unread", for the unread pill, which only shows the number. */
    unread: (count: number) => string;
    filterButton: string;
    filterChannel: string;
    filterAssignee: string;
    allChannels: string;
    assigneeAll: string;
    assigneeMine: string;
    assigneeUnassigned: string;
    clearFilters: string;
  };
}

export function ConversationList({
  locale,
  pinned,
  viewerMode,
  conversations,
  totalCount,
  selectedConversationId,
  onSelect,
  search,
  onSearchChange,
  filter,
  onFilterChange,
  filters,
  channelFilter = "all",
  onChannelFilterChange,
  channels = [],
  assigneeFilter = "all",
  onAssigneeFilterChange,
  title,
  hasMore,
  loadingMore,
  onLoadMore,
  labels,
}: ConversationListProps) {
  // The shopper's list is calm by default: with a few conversations there is
  // nothing to search or narrow, so the box and the chips wait for five. A
  // search or filter already in use stays, so it can still be cleared.
  const showTools =
    viewerMode === "store" ||
    totalCount >= LIST_TOOLS_THRESHOLD ||
    Boolean(search) ||
    filter !== "all";
  const showChannelAssigneeFilter =
    viewerMode === "store" &&
    Boolean(onChannelFilterChange && onAssigneeFilterChange);
  const narrowed = channelFilter !== "all" || assigneeFilter !== "all";
  // A search narrows the pinned threads too; the status chips are the store's
  // conversations' own, so a chip other than "All" leaves them out.
  const term = search.trim().toLowerCase();
  const pinnedShown =
    pinned && filter === "all"
      ? pinned.items.filter(
          (item) =>
            !term ||
            [item.name, item.context, item.preview].some((text) => text.toLowerCase().includes(term)),
        )
      : [];

  return (
    <>
      <div className="shrink-0 space-y-3 border-b px-4 pb-3 pt-4">
        <div>
          <h2 className="text-lg font-bold leading-tight">{title}</h2>
          <p className="text-xs text-muted-foreground">{labels.count}</p>
        </div>

        {showTools ? (
          <>
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(event) => onSearchChange(event.target.value)}
                  placeholder={labels.search}
                  aria-label={labels.search}
                  className="h-9 rounded-full border-transparent bg-muted/60 ps-9 text-sm"
                />
              </div>

              {showChannelAssigneeFilter ? (
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className={cn(
                        "relative size-9 shrink-0 rounded-full bg-muted/60",
                        narrowed && "bg-primary/10 text-primary",
                      )}
                      aria-label={labels.filterButton}
                      title={labels.filterButton}
                    >
                      <ListFilter />
                      {narrowed ? (
                        <span
                          className="absolute end-1.5 top-1.5 size-2 rounded-full bg-primary ring-2 ring-card"
                          aria-hidden="true"
                        />
                      ) : null}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end" className="w-72 space-y-4 p-4">
                    <FilterGroup label={labels.filterChannel}>
                      <FilterChoice
                        selected={channelFilter === "all"}
                        onSelect={() => onChannelFilterChange?.("all")}
                      >
                        {labels.allChannels}
                      </FilterChoice>
                      {channels.map((channel) => (
                        <FilterChoice
                          key={channel}
                          selected={channelFilter === channel}
                          onSelect={() => onChannelFilterChange?.(channel)}
                        >
                          {channelLabel(channel)}
                        </FilterChoice>
                      ))}
                    </FilterGroup>
                    <FilterGroup label={labels.filterAssignee}>
                      <FilterChoice
                        selected={assigneeFilter === "all"}
                        onSelect={() => onAssigneeFilterChange?.("all")}
                      >
                        {labels.assigneeAll}
                      </FilterChoice>
                      <FilterChoice
                        selected={assigneeFilter === "mine"}
                        onSelect={() => onAssigneeFilterChange?.("mine")}
                      >
                        {labels.assigneeMine}
                      </FilterChoice>
                      <FilterChoice
                        selected={assigneeFilter === "unassigned"}
                        onSelect={() => onAssigneeFilterChange?.("unassigned")}
                      >
                        {labels.assigneeUnassigned}
                      </FilterChoice>
                    </FilterGroup>
                    {narrowed ? (
                      <button
                        type="button"
                        className="text-xs font-medium text-primary hover:underline"
                        onClick={() => {
                          onChannelFilterChange?.("all");
                          onAssigneeFilterChange?.("all");
                        }}
                      >
                        {labels.clearFilters}
                      </button>
                    ) : null}
                  </PopoverContent>
                </Popover>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-x-0.5 gap-y-1">
              {filters.map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => onFilterChange(tab.key)}
                  aria-pressed={filter === tab.key}
                  className={cn(
                    "shrink-0 rounded-button px-2 py-1 text-xs font-medium transition-colors",
                    filter === tab.key
                      ? "bg-primary/10 text-primary"
                      : "text-muted-foreground hover:bg-muted/70",
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {pinned && pinnedShown.length > 0 ? (
          <div className="mb-1 border-b pb-1">
            <p className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {pinned.heading}
            </p>
            {pinnedShown.map((item) => (
              <PinnedRow
                key={item.id}
                item={item}
                locale={locale}
                selected={item.id === pinned.selectedId}
                unreadLabel={labels.unread(item.unreadCount)}
                onSelect={() => pinned.onSelect(item.id)}
              />
            ))}
          </div>
        ) : null}
        {conversations.length === 0 && pinnedShown.length > 0 ? null : conversations.length === 0 ? (
          <p className="px-4 py-16 text-center text-sm text-muted-foreground">
            {labels.empty}
          </p>
        ) : (
          conversations.map((conversation) => {
            const selected = conversation._id === selectedConversationId;
            const unread = conversation.unreadCount > 0;
            const displayName =
              viewerMode === "store"
                ? conversation.contact.name
                : conversation.ownerName || labels.storeSupport;
            const avatarImage =
              viewerMode === "store"
                ? conversation.contact.image
                : conversation.ownerImage;
            return (
              <button
                key={conversation._id}
                type="button"
                onClick={() => onSelect(conversation._id)}
                aria-current={selected ? "true" : undefined}
                className={cn(
                  "flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-start transition-colors",
                  selected ? "bg-primary/10" : "hover:bg-muted/60",
                )}
              >
                <span className="relative shrink-0">
                  <Avatar className="size-12">
                    {avatarImage ? (
                      <AvatarImage
                        src={avatarImage}
                        alt={displayName}
                      />
                    ) : null}
                    <AvatarFallback className="bg-primary/10 text-sm font-semibold text-primary">
                      {getInitials(displayName)}
                    </AvatarFallback>
                  </Avatar>
                  {/* Which channel it came in on, for the store; the shopper's
                      threads are all with a store, so the mark would say nothing. */}
                  {viewerMode === "store" ? (
                    <ChannelBadge
                      channel={conversation.channel}
                      className={cn(
                        "absolute -bottom-0.5 -end-0.5 ring-2 ring-card",
                        selected &&
                          "ring-[color-mix(in_oklab,var(--card),var(--primary)_10%)]",
                      )}
                    />
                  ) : null}
                </span>

                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span
                      className={cn(
                        "truncate text-sm",
                        unread ? "font-bold" : "font-medium",
                      )}
                    >
                      {displayName}
                    </span>
                    {/* Relative to now, which the server and the browser read a moment apart. */}
                    <span
                      className="shrink-0 text-[11px] text-muted-foreground"
                      suppressHydrationWarning
                    >
                      {formatRelativeTime(conversation.lastMessageAt, locale)}
                    </span>
                  </span>

                  <span className="mt-0.5 flex items-center gap-1.5">
                    <span
                      dir="auto"
                      className={cn(
                        "line-clamp-1 flex-1 text-xs",
                        unread
                          ? "font-medium text-foreground"
                          : "text-muted-foreground",
                      )}
                    >
                      {conversation.lastMessagePreview}
                    </span>
                    {unread ? (
                      <span
                        aria-label={labels.unread(conversation.unreadCount)}
                        className="grid size-4.5 shrink-0 place-items-center rounded-full bg-primary text-[10px] font-semibold tabular-nums text-primary-foreground"
                      >
                        {conversation.unreadCount > 9
                          ? "9+"
                          : conversation.unreadCount}
                      </span>
                    ) : null}
                  </span>
                </span>
              </button>
            );
          })
        )}

        {hasMore && totalCount > 0 ? (
          <div className="p-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full rounded-full"
              disabled={loadingMore}
              onClick={onLoadMore}
            >
              {loadingMore ? <Loader2 className="animate-spin" /> : null}
              {labels.loadMore}
            </Button>
          </div>
        ) : null}
      </div>
    </>
  );
}

/** A pinned thread's row, drawn as a conversation's: who, the line about it, the last message, when, and the unread count. */
function PinnedRow({
  item,
  locale,
  selected,
  unreadLabel,
  onSelect,
}: {
  item: PinnedThread;
  locale: string;
  selected: boolean;
  unreadLabel: string;
  onSelect: () => void;
}) {
  const unread = item.unreadCount > 0;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? "true" : undefined}
      className={cn(
        "flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-start transition-colors",
        selected ? "bg-primary/10" : "hover:bg-muted/60",
      )}
    >
      <Avatar className="size-12 shrink-0">
        <AvatarFallback className="bg-primary/10 text-sm font-semibold text-primary">
          {getInitials(item.name)}
        </AvatarFallback>
      </Avatar>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className={cn("truncate text-sm", unread ? "font-bold" : "font-medium")}>{item.name}</span>
          <span className="shrink-0 text-[11px] text-muted-foreground" suppressHydrationWarning>
            {formatRelativeTime(item.at, locale)}
          </span>
        </span>
        <span className="block truncate text-[11px] text-muted-foreground">{item.context}</span>
        <span className="mt-0.5 flex items-center gap-1.5">
          <span
            dir="auto"
            className={cn(
              "line-clamp-1 flex-1 text-xs",
              unread ? "font-medium text-foreground" : "text-muted-foreground",
            )}
          >
            {item.preview}
          </span>
          {unread ? (
            <span
              aria-label={unreadLabel}
              className="grid size-4.5 shrink-0 place-items-center rounded-full bg-primary text-[10px] font-semibold tabular-nums text-primary-foreground"
            >
              {item.unreadCount > 9 ? "9+" : item.unreadCount}
            </span>
          ) : null}
        </span>
      </span>
    </button>
  );
}

function FilterGroup({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

function FilterChoice({
  selected,
  onSelect,
  children,
}: {
  selected: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={cn(
        "rounded-button border px-2.5 py-1 text-xs font-medium transition-colors",
        selected
          ? "border-primary/30 bg-primary/10 text-primary"
          : "border-transparent bg-muted/60 text-muted-foreground hover:bg-muted",
      )}
    >
      {children}
    </button>
  );
}
