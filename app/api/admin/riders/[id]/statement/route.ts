import { Types } from "mongoose";
import * as z from "zod";
import { withApi } from "@/lib/api/handler";
import { paginatedResponse } from "@/lib/api/response";
import { NotFoundError } from "@/lib/api/errors";
import { validateQuery } from "@/lib/api/validate";
import { csvResponse } from "@/lib/finance/csv";
import { loadStatementForExport, loadStatementPage, statementCsv, StatementQuery } from "@/lib/delivery/statement";

/** The Transactions tab's filters, a numbered page of them. */
const StatementPageQuery = StatementQuery.extend({
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

/**
 * GET /api/admin/riders/[id]/statement: a rider's wallet entries (payouts and
 * cash handovers are entries too), filtered by type, book, store-time days and
 * amount, newest first, with the running balance, a numbered page at a time
 * (`page`, `limit`). `?format=csv` sends every row the filters match as a
 * file.
 */
export const GET = withApi<{ id: string }>(
  { auth: "admin", rateLimit: { action: "admin:riders:statement" } },
  async ({ request, params }) => {
    if (!Types.ObjectId.isValid(params.id)) throw new NotFoundError("Rider");
    const query = validateQuery(request, StatementPageQuery);
    if (request.nextUrl.searchParams.get("format") === "csv") {
      const { items } = await loadStatementForExport(params.id, query);
      return csvResponse(`rider-statement-${params.id}.csv`, statementCsv(items));
    }
    const list = await loadStatementPage(params.id, query, { page: query.page, limit: query.limit ?? 10 });
    return paginatedResponse(list.items, list.page, list.limit, list.total);
  },
);
