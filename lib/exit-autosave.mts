// What the shell sends when the page is hidden or closed (docs/APP_SHELL_SPEC.md 5.4): the pages'
// fragments for one dictionary merged into one /autosave body, sent as a beacon or, when the
// browser refuses the beacon, as a fetch the browser may finish after the page is gone.

export interface ExitAutosaveRequest {
  path: string;
  payload: string;
}

// What the shell passes in: the page's navigator and fetch, or stand-ins in Node.
export interface ExitAutosaveTransport {
  navigator: { sendBeacon?: (url: string, data: Blob) => boolean };
  fetch: (url: string, init: RequestInit) => Promise<unknown>;
}

// Fragments are the pages' exitAutosave() results; null means the page has nothing to send.
function exitAutosaveRequest(
  dictionaryId: string,
  fragments: readonly (object | null | undefined)[],
  updatedAt: string,
): ExitAutosaveRequest | null {
  const present = fragments.filter(Boolean);
  if (!present.length) {
    return null;
  }
  return {
    path: `/api/dictionaries/${encodeURIComponent(dictionaryId)}/autosave`,
    payload: JSON.stringify(Object.assign({ updatedAt }, ...present)),
  };
}

function sendExitAutosave({ path, payload }: ExitAutosaveRequest, { navigator, fetch }: ExitAutosaveTransport): void {
  const queued = typeof navigator.sendBeacon === "function"
    && navigator.sendBeacon(path, new Blob([payload], { type: "application/json" }));
  if (queued) {
    return;
  }
  fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: payload,
    keepalive: true,
  }).catch((error) => console.error(error));
}

export { exitAutosaveRequest, sendExitAutosave };
