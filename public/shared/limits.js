// Limits that the page and the server must agree on when many cards come from a file. They live here,
// inside public/, because both sides need the same numbers: the page to decide what to offer, the
// server to decide what to accept.

/** Above this many new cards the page asks once more before adding them. */
export const ASK_ABOVE = 20000;

/**
 * A larger file is refused, in bytes. This is a fuse and nothing more: it keeps a file that is not a
 * list of cards at all (a video dragged in by mistake) from being read into memory. 20 MB is about
 * 600,000 words. If you really have a larger list, raise this number.
 */
export const MAX_FILE = 20 * 1024 * 1024;

/** The same kind of fuse for an uploaded backup. A deck of 8,000 words with years of reviews is a few tens of megabytes. */
export const MAX_BACKUP = 300 * 1024 * 1024;
