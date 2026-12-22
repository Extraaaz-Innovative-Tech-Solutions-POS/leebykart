/**
 * An affiliate application's channel link, as typed: "https://…", or a bare
 * "instagram.com/name", to which `https://` is added. Anything else — "my
 * insta page", a handle with no site — is not a link a reviewer can open, so
 * the form and the API both refuse it. Pure, so the form checks as you type
 * with the same rule the server applies.
 */
export function normalizeChannelUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  // A real host: a name, a dot and a top-level domain ("instagram.com").
  if (!/^[^.]+(\.[^.]+)*\.\p{L}{2,}$/u.test(url.hostname)) return null;
  return candidate;
}
