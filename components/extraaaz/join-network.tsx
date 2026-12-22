"use client";

import { useState } from "react";
import Link from "@/components/language/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { netApi } from "@/components/extraaaz/network-ui";

export function JoinNetwork({ token, email }: { token: string; email: string }) {
  const [joined, setJoined] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const accept = async () => {
    setBusy(true);
    const result = await netApi.post<{ organisationId: string; name: string }>("/invites/accept", { token });
    setBusy(false);
    if (result) setJoined(result.name);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{joined ? `Welcome to ${joined}` : "Accept your invitation"}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm">
        {!token ? (
          <p className="text-destructive">This link has no invitation token. Open the link from your email again.</p>
        ) : joined ? (
          <>
            <p>Your email is verified. Next, submit your KYC so your parent organisation can approve you.</p>
            <Button asChild>
              <Link href="/network">Open the partner portal</Link>
            </Button>
          </>
        ) : (
          <>
            <p>
              You are signed in as <strong>{email}</strong>. The invitation must have been sent to this address.
            </p>
            <Button onClick={accept} disabled={busy}>
              {busy ? "Accepting…" : "Accept invitation"}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
