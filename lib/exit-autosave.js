// What the shell sends when the page is hidden or closed (docs/APP_SHELL_SPEC.md 5.4): the pages'
// fragments for one dictionary merged into one /autosave body, sent as a beacon or, when the
// browser refuses the beacon, as a fetch the browser may finish after the page is gone.
(function initExitAutosave(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.ConlexiconExitAutosave = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function createExitAutosave() {
  // Fragments are the pages' exitAutosave() results; null means the page has nothing to send.
  function exitAutosaveRequest(dictionaryId, fragments, updatedAt) {
    const present = fragments.filter(Boolean);
    if (!present.length) {
      return null;
    }
    return {
      path: `/api/dictionaries/${encodeURIComponent(dictionaryId)}/autosave`,
      payload: JSON.stringify(Object.assign({ updatedAt }, ...present)),
    };
  }

  function sendExitAutosave({ path, payload }, { navigator, fetch }) {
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

  return { exitAutosaveRequest, sendExitAutosave };
});
