import { cookies } from "next/headers";
import {
  INBOX_INFO_COOKIE,
  parseInboxInfoOpen,
} from "@/lib/conversations/inbox-view";

/**
 * Whether this person last left the inbox's details panel open, for the
 * server to draw on the first byte. Reads the request, so only a page that is
 * already dynamic (every inbox reads the session) may call it.
 */
export async function readInboxInfoOpen(): Promise<boolean> {
  const store = await cookies();
  return parseInboxInfoOpen(store.get(INBOX_INFO_COOKIE)?.value);
}
