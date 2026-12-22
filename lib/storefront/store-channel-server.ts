import "server-only";

import { cookies } from "next/headers";
import {
  parseStoreChannel,
  STORE_CHANNEL_COOKIE,
  type StoreChannel,
} from "./store-channel";

/** The side of the Web | Mobile App switch the admin is on (store-channel.ts). */
export async function getAdminStoreChannel(): Promise<StoreChannel> {
  const store = await cookies();
  return parseStoreChannel(store.get(STORE_CHANNEL_COOKIE)?.value);
}
