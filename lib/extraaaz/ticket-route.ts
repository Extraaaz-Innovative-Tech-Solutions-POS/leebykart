/**
 * Where a ticket goes in the tree (FR-43). Paths start at the platform's
 * root organisation, which is the platform itself: a ticket reaching it is
 * held by the platform (`null`).
 */

/** The holder one hop above `current`, or null for the platform. */
export function nextHop(path: readonly string[], current: string | null): string | null {
  if (current === null) return null;
  const at = path.indexOf(current);
  if (at <= 1) return null;
  return path[at - 1]!;
}

/** Who first holds a new ticket: a seller's own branch, or a branch's parent. */
export function firstHolder(path: readonly string[], requesterOrganisationId?: string): string | null {
  if (requesterOrganisationId) return nextHop(path, requesterOrganisationId);
  return path.length > 1 ? path[path.length - 1]! : null;
}
