// The address of the game's assets (DESIGN.md 12.6). The server fills it into the page with the
// current assets version (/assets/v-1a2b3c4d/), so the browser can keep the files for 7 days and
// still gets new ones after an update.

const meta = document.querySelector<HTMLMetaElement>('meta[name="assets"]')?.content ?? '';

/** Ends with a slash. */
export const ASSETS = meta.startsWith('/assets/') ? meta : '/assets/';
