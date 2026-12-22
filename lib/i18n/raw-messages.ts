import "server-only";
import { readFileSync } from "node:fs";
import path from "node:path";
import { isRecord } from "@/lib/utils";
import { isValidLocale, type Locale } from "@/config/i18n.config";

/**
 * A locale's messages, read straight off disk rather than through next-
 * intl's own import. `next.config.ts`'s plugin runs with `precompile: true`,
 * which rewrites every `locales/*.json` **import** — including
 * `lib/i18n/request.ts`'s own, and any other module that imports the same
 * file — into an optimized array-based AST at build time (`"text {arg}"`
 * becomes `["text ", ["arg"]]`). The translator's own raw-string accessor
 * refuses outright ("... is not supported when messages are precompiled.",
 * thrown on the server exactly as on the client); a second static `import`
 * of the same JSON gets the same rewritten shape, not the plain string. A
 * runtime `fs` read is the only path untouched by that webpack loader,
 * because it is not a module import at all.
 *
 * For a locale other than English, this is that locale's own file alone —
 * no fallback-merge with English, unlike next-intl's own request config.
 * Fine for what this exists for today (the referral share-message
 * template): `scripts/i18n/add-referral-keys.mjs` wrote every one of the 18
 * files directly, so none of them are missing it.
 */
function readLocaleFile(locale: Locale): Record<string, unknown> {
  const file = path.join(process.cwd(), "locales", `${locale}.json`);
  return JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
}

/** A dotted path into a locale's raw messages — "account.refer.shareMessage". */
export function getRawMessage(locale: string, dottedKey: string): string {
  const safeLocale: Locale = isValidLocale(locale) ? locale : "en";
  let node: unknown;
  try {
    node = readLocaleFile(safeLocale);
  } catch {
    return "";
  }
  for (const part of dottedKey.split(".")) {
    if (!isRecord(node)) return "";
    node = node[part];
  }
  return typeof node === "string" ? node : "";
}
