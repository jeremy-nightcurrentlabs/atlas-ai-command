// Stop takes the place of Send the moment a request is sent. The second click of a double-click on Send would then
// stop the request before it has started, so Stop does not count for a moment.
export const SETTLE_MS = 1200;       // longer than the slowest double-click Windows can be set to
export const EARLY_WORDS = 'That click came right after Send, so nothing was stopped. Press Stop again to stop.';
/** since: when Stop appeared. */
export const tooSoon = (since, now = Date.now()) => now - since < SETTLE_MS;
