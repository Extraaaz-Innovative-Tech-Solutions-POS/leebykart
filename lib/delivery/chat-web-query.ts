import * as z from "zod";
import { LIST_MAX_LIMIT } from "@/contracts/mobile/shop/v1/common";

/**
 * A page of the shopper's rider chats or of one chat's messages, as the
 * account pages ask for it in the query string (where the limit is text).
 */
export const RiderChatWebPageQuery = z.object({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(LIST_MAX_LIMIT).optional(),
});
