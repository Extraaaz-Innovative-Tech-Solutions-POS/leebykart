"use client";

import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Loader2 } from "lucide-react";
import { useLocale } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast-notification";
import { ApiClientError, apiClient, describeApiError } from "@/lib/api/client";

/**
 * A rider's documents and their expiry (module spec §3, /admin/riders/[id]):
 * what they applied with, when each runs out, and a renewal they uploaded that
 * waits for a reviewer. Accepting a renewal makes it theirs and lifts the pause
 * if nothing else needed for work has expired. Left out for a team role that
 * may not review applications (the route answers 403).
 */

interface RiderDocumentView {
  id: string;
  key: string;
  label: string;
  status: "valid" | "expiring" | "expired" | "under_review";
  neededForWork: boolean;
  fileName: string;
  expiresOn?: string;
  daysLeft?: number;
  url: string;
  renewal?: { fileName: string; expiresOn?: string; uploadedAt: string; url: string };
}

const STATUS: Record<RiderDocumentView["status"], { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  valid: { label: "Valid", variant: "secondary" },
  expiring: { label: "Expiring soon", variant: "default" },
  expired: { label: "Expired", variant: "destructive" },
  under_review: { label: "Renewal to review", variant: "default" },
};

export function RiderDocumentsCard({ riderId, canReview = true }: { riderId: string; canReview?: boolean }) {
  const locale = useLocale();
  const [items, setItems] = useState<RiderDocumentView[] | null>(null);
  const [paused, setPaused] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [note, setNote] = useState("");

  const load = useCallback(
    () =>
      apiClient
        .get<{ paused: boolean; items: RiderDocumentView[] }>(`/api/admin/riders/${riderId}/documents`)
        .then(
          (result) => {
            setItems(result?.items ?? []);
            setPaused(Boolean(result?.paused));
          },
          (error) => {
            if (error instanceof ApiClientError && (error.status === 403 || error.status === 404)) setHidden(true);
            else toast.error(describeApiError(error, "The documents could not be loaded."));
          },
        ),
    [riderId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (document: RiderDocumentView, decision: "accept" | "reject") => {
    setBusy(document.id);
    try {
      await apiClient.post(`/api/admin/riders/${riderId}/documents/${document.id}/decision`, {
        decision,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      toast.success(decision === "accept" ? "Renewal accepted." : "Renewal rejected. The rider is told why.");
      setRejecting(null);
      setNote("");
      await load();
    } catch (error) {
      toast.error(describeApiError(error, "That could not be done."));
    } finally {
      setBusy(null);
    }
  };

  if (hidden) return null;
  const day = (iso?: string) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString(locale, { timeZone: "UTC" }) : null);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Documents</CardTitle>
        <CardDescription>
          The papers they applied with and when each runs out. The store reminds them before then; once a document needed
          for work has expired they cannot go on duty or get new jobs until a renewal is accepted.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {paused ? (
          <p className="rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive">
            Paused: a document needed for work has expired.
          </p>
        ) : null}
        {items === null ? (
          <div className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" />
            Loading…
          </div>
        ) : items.length === 0 ? (
          <p className="text-muted-foreground text-sm">No documents on file.</p>
        ) : (
          items.map((document) => (
            <div key={document.id} className="space-y-2 rounded-lg border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{document.label}</span>
                <Badge variant={STATUS[document.status].variant}>{STATUS[document.status].label}</Badge>
                {document.neededForWork ? <Badge variant="outline">Needed for work</Badge> : null}
              </div>
              <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                <a href={document.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
                  {document.fileName}
                  <ExternalLink className="size-3.5" />
                </a>
                {document.expiresOn ? (
                  <span>
                    Expires {day(document.expiresOn)}
                    {typeof document.daysLeft === "number"
                      ? document.daysLeft >= 0
                        ? ` (${document.daysLeft} days left)`
                        : ` (${-document.daysLeft} days ago)`
                      : ""}
                  </span>
                ) : (
                  <span>No expiry date</span>
                )}
              </div>
              {document.renewal ? (
                <div className="bg-muted/50 space-y-2 rounded-md p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="font-medium">Renewal uploaded {new Date(document.renewal.uploadedAt).toLocaleDateString(locale)}</span>
                    <a href={document.renewal.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline">
                      {document.renewal.fileName}
                      <ExternalLink className="size-3.5" />
                    </a>
                    {document.renewal.expiresOn ? <span className="text-muted-foreground">new expiry {day(document.renewal.expiresOn)}</span> : null}
                  </div>
                  {canReview ? (
                    rejecting === document.id ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <Input
                          className="max-w-sm"
                          aria-label="Why it was not accepted"
                          placeholder="Why it was not accepted (the rider is told)"
                          maxLength={1000}
                          value={note}
                          onChange={(event) => setNote(event.target.value)}
                        />
                        <Button size="sm" variant="destructive" disabled={busy === document.id || note.trim().length < 3} onClick={() => void decide(document, "reject")}>
                          Reject
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setRejecting(null)}>
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      <div className="flex gap-2">
                        <Button size="sm" disabled={busy === document.id} onClick={() => void decide(document, "accept")}>
                          Accept
                        </Button>
                        <Button size="sm" variant="outline" disabled={busy === document.id} onClick={() => setRejecting(document.id)}>
                          Reject
                        </Button>
                      </div>
                    )
                  ) : null}
                </div>
              ) : null}
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
