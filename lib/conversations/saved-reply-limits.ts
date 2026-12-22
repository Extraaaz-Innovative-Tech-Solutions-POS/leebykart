/**
 * How long a saved reply's title and text can be. Kept apart from the model so
 * the reply box (a client component) and the routes read one number without
 * the client pulling Mongoose in.
 */
export const SAVED_REPLY_TITLE_MAX_LENGTH = 80;
export const SAVED_REPLY_BODY_MAX_LENGTH = 4000;
