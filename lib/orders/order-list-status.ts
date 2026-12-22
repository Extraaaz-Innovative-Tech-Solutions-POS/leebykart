/**
 * The My Orders tab that is not a stored status: every order still on its way.
 *
 * Alone in its own module because the list component (a client component) and
 * the API's query builder both name it, and the builder reaches for the
 * server-side validation helpers a browser bundle should not carry.
 */
export const IN_PROGRESS_FILTER = "in_progress";
