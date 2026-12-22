"use client";

import { useEffect } from "react";

/**
 * Sends the browser to the Rider app as soon as the page shows, which closes
 * the in-app browser session the rider paid in. The page's link is the
 * fallback for a browser that blocks the automatic hand-over.
 */
export function RiderTopUpReturnRedirect({ href }: { href: string }) {
  useEffect(() => {
    window.location.replace(href);
  }, [href]);
  return null;
}
