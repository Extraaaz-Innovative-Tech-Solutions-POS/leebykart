"use client";

import { useCallback, useEffect, useState } from "react";
import type { DataTablePaginationType } from "@/components/ui/data-table";
import { toast } from "@/components/ui/toast-notification";
import { useApplyOnChange } from "@/hooks/use-apply-on-change";
import type { ListController } from "@/hooks/use-list-navigation";
import { apiClient, describeApiError } from "@/lib/api/client";

/** The standard paginated envelope (`paginatedResponse`), and what rides beside the rows. */
type PageAnswer<T> = {
  data: T[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
} & Record<string, unknown>;

export interface UseApiListOptions {
  /** The endpoint; null holds the list, and nothing is fetched. */
  url: string | null;
  /** Query param the active tab maps to. Defaults to "status". */
  tabParam?: string;
  /** The tab a fresh list opens on; it is not sent. Defaults to "all". */
  defaultTab?: string;
  filterIds?: string[];
  /** Filters a tab change clears: a choice that belongs to one tab means nothing on the next. */
  resetOnTabChange?: string[];
  defaultSortBy?: string;
  defaultSortOrder?: "asc" | "desc";
  defaultPageSize?: number;
  /**
   * The list's params as the endpoint takes them, e.g. a date filter's period
   * as the `from`/`to` days. Called on every render, so it need not be
   * memoised.
   */
  toQuery?: (params: Record<string, string>) => Record<string, string>;
  /** What a failed load says. */
  errorMessage: string;
}

/**
 * List state for a DataTable that reads its rows from a JSON endpoint: a
 * table inside a detail page's tab, where the URL belongs to the page, so
 * `useListNavigation` cannot keep the list's state there. Every control sets
 * component state and the page is fetched again; the endpoint answers the
 * standard paginated envelope (`paginatedResponse`), and whatever rides beside
 * the rows (a tab's counts) comes back as `meta`.
 *
 * The same controller as `useListNavigation`, so a table body is written once
 * whichever of the two feeds it.
 */
export function useApiList<T, M extends Record<string, unknown> = Record<string, unknown>>({
  url,
  tabParam = "status",
  defaultTab = "all",
  filterIds,
  resetOnTabChange,
  defaultSortBy = "createdAt",
  defaultSortOrder = "desc",
  defaultPageSize = 10,
  toQuery,
  errorMessage,
}: UseApiListOptions): ListController<T> & {
  meta: M | null;
  failed: boolean;
  /** What the endpoint is asked for now, e.g. for an export of the same rows. */
  query: Record<string, string>;
} {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultPageSize);
  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState(defaultTab);
  const [sort, setSort] = useState<{ by: string; order: "asc" | "desc" } | null>(null);
  const [filters, setFilters] = useState<Record<string, string>>(() =>
    Object.fromEntries((filterIds ?? []).map((id) => [id, "all"])),
  );
  const [revision, setRevision] = useState(0);
  const [answer, setAnswer] = useState<PageAnswer<T> | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  // The query as one string: the fetch and the loading flag follow it, and a
  // string keeps its identity across renders (see use-apply-on-change.ts).
  const params: Record<string, string> = {
    page: String(page),
    limit: String(pageSize),
    ...(search ? { search } : {}),
    ...(activeTab !== defaultTab ? { [tabParam]: activeTab } : {}),
    ...Object.fromEntries(Object.entries(filters).filter(([, value]) => value && value !== "all")),
    ...(sort ? { sortBy: sort.by, sortOrder: sort.order } : {}),
  };
  const query = toQuery ? toQuery(params) : params;
  const key = JSON.stringify(query);

  useApplyOnChange([url, key, revision], () => {
    setIsLoading(true);
  });

  useEffect(() => {
    if (!url) return;
    let active = true;
    apiClient
      .get<PageAnswer<T>>(url, { query: JSON.parse(key) as Record<string, string> })
      .then(
        (result) => {
          if (!active) return;
          setAnswer(result);
          setFailed(false);
        },
        (error) => {
          if (!active) return;
          setFailed(true);
          toast.error(describeApiError(error, errorMessage));
        },
      )
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [url, key, revision, errorMessage]);

  const handleSearchChange = useCallback((value: string) => {
    setSearch(value);
    setPage(1);
  }, []);

  const resetKey = resetOnTabChange?.join(",") ?? "";
  const handleTabChange = useCallback(
    (tabId: string) => {
      setActiveTab(tabId);
      setPage(1);
      if (resetKey) {
        setFilters((current) => ({
          ...current,
          ...Object.fromEntries(resetKey.split(",").map((id) => [id, "all"])),
        }));
      }
    },
    [resetKey],
  );

  const handlePageChange = useCallback((next: number) => setPage(next), []);

  const handlePageSizeChange = useCallback((size: number) => {
    setPageSize(size);
    setPage(1);
  }, []);

  const handleSortChange = useCallback((column: string, direction: "asc" | "desc") => {
    setSort({ by: column, order: direction });
    setPage(1);
  }, []);

  const handleFilterChange = useCallback((filterId: string, value: string) => {
    setFilters((current) => ({ ...current, [filterId]: value }));
    setPage(1);
  }, []);

  const refetch = useCallback(() => setRevision((value) => value + 1), []);

  const pagination: DataTablePaginationType = answer
    ? {
        page: answer.pagination.page,
        pageSize: answer.pagination.limit,
        total: answer.pagination.total,
        totalPages: answer.pagination.totalPages,
      }
    : { page, pageSize, total: 0, totalPages: 1 };
  const meta = answer
    ? (Object.fromEntries(Object.entries(answer).filter(([name]) => name !== "data" && name !== "pagination")) as M)
    : null;

  return {
    items: answer?.data ?? [],
    isLoading,
    pagination,
    search,
    activeTab,
    sortBy: sort?.by ?? defaultSortBy,
    sortOrder: sort?.order ?? defaultSortOrder,
    filters,
    refetch,
    handleSearchChange,
    handleTabChange,
    handlePageChange,
    handlePageSizeChange,
    handleSortChange,
    handleFilterChange,
    meta,
    failed,
    query,
  };
}
