/**
 * The app's API writes every picture and link as an absolute address on the
 * store's configured origin (NEXT_PUBLIC_APP_URL): the app is not on the
 * store's domain, so it needs them whole. The phone preview sits on whatever
 * address the admin was opened at — a LAN address, another port, a staging
 * domain — and a picture asked of the configured origin would come from a
 * server that is not the one being edited, or from none. Here the pictures are
 * asked of the page's own origin, the one that is serving the admin.
 */
export function withSameOrigin<T>(value: T, origin: string): T {
  const prefix = `${origin.replace(/\/$/, "")}/`;

  const walk = (node: unknown): unknown => {
    if (typeof node === "string") {
      return node.startsWith(prefix) ? `/${node.slice(prefix.length)}` : node;
    }
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === "object") {
      return Object.fromEntries(
        Object.entries(node).map(([key, item]) => [key, walk(item)]),
      );
    }
    return node;
  };

  return walk(value) as T;
}
