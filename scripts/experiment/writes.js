// Compare the user-visible request intervals. No mocked responses, timers,
// throttling or network interception here. A lone intent followed by a
// second shortcut or navigation must not post the same snapshot twice.
const assert = require("node:assert/strict");
const { expect } = require("@playwright/test");
const { getEntry, openView, putSettings } = require("../../e2e/support/app");

async function network(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  const requests = new Map();
  let origin = 0;
  const ms = time => Math.round((time - origin) * 10000) / 10;
  cdp.on("Network.requestWillBeSent", ({ requestId, timestamp, request }) => {
    const { pathname, searchParams } = new URL(request.url);
    const verb = request.method;
    const search = verb === "GET" && /\/entries$/.test(pathname) && searchParams.has("q");
    if (!search && !(verb === "PUT" && /\/entries\/[^/]+$/.test(pathname))) return;
    if (!origin) origin = timestamp;
    const params = search ? { query: searchParams.get("q"), offset: Number(searchParams.get("windowOffset")) }
      : { id: pathname.split("/").at(-1) };
    requests.set(requestId, { verb, ...params, start: ms(timestamp) });
  });
  cdp.on("Network.responseReceived", ({ requestId, timestamp, response }) => {
    const item = requests.get(requestId);
    if (!item) return;
    item.status = response.status;
    item.notified = ms(timestamp);
    const { timing } = response;
    if (timing && timing.sendStart >= 0) item.sent = ms(timing.requestTime + timing.sendStart / 1000);
  });
  cdp.on("Network.loadingFinished", ({ requestId, timestamp }) => {
    const item = requests.get(requestId);
    if (item) item.end = ms(timestamp);
  });
  cdp.on("Network.loadingFailed", ({ requestId, timestamp, errorText }) => {
    const item = requests.get(requestId);
    if (item) Object.assign(item, { end: ms(timestamp), failure: errorText });
  });
  return {
    reset() { requests.clear(); origin = 0; },
    read() { return [...requests.values()]; },
    dispose() { return cdp.detach(); },
  };
}

async function position(page) {
  return page.locator("#entryList").evaluate(node => {
    const top = node.getBoundingClientRect().top;
    const card = [...node.querySelectorAll(".entry-card")].find(row => row.getBoundingClientRect().bottom > top + 1);
    return {
      top: node.scrollTop, page: window.scrollY, id: card?.dataset.entryId,
      offset: card ? Math.round(card.getBoundingClientRect().top - top) : null,
      selected: node.querySelector(".entry-card.active")?.dataset.entryId,
    };
  });
}

module.exports = async function writes({ page, app, go, settle, emit }) {
  await putSettings(app, { fullEditPageSwitchAction: "save" });
  await page.addInitScript(() => {
    window.intents = [];
    function record(event) {
      const first = window.intents[0];
      const time = performance.now();
      window.intents.push({ event, time, delta: Math.round(time - (first?.time ?? time)) });
    }
    document.addEventListener("keydown", event => {
      if (event.ctrlKey && event.key.toLowerCase() === "s") record("save");
    }, true);
    document.addEventListener("click", event => {
      if (event.target.closest('.tool-button[data-view="docs"]')) record("docs");
    }, true);
  });
  const net = await network(page);
  try {
    for (const busy of [false, true]) {
      for (const action of ["double", "leave"]) {
        await go();
        await settle(page);
        const row = page.locator("#entryList .entry-card").nth(5);
        const id = await row.getAttribute("data-entry-id");
        const stored = await getEntry(app, id);
        await row.click();
        await expect(page.locator("#displayLemma")).toHaveText(stored.lemma);
        await page.locator("#editEntryButton").click();
        const field = page.locator("#notesInput");
        const value = "Measured " + action + " " + (busy ? "during search" : "at rest") + " · ã";
        await field.fill(value);
        await page.locator("#entryList").evaluate(node => { node.scrollTop = 260; });
        await settle(page);
        const before = await position(page);
        assert.equal(before.selected, id);
        const target = await page.locator('.tool-button[data-view="docs"]').boundingBox();
        net.reset();
        if (busy) {
          const started = page.waitForRequest(item => {
            const url = new URL(item.url());
            return item.method() === "GET" && url.pathname.endsWith("/entries") && url.searchParams.get("q") === "a";
          });
          await page.locator("#searchInput").fill("a");
          await field.focus();
          await started;
        }
        await page.keyboard.press("Control+s");
        if (action === "double") await page.keyboard.press("Control+s");
        else await page.mouse.click(target.x + target.width / 2, target.y + target.height / 2);
        if (action === "leave") {
          await page.locator("#docsView").waitFor();
          await openView(page, "editor");
        }
        await expect(page.locator("#displayEntryNotes")).toHaveText(value, { timeout: 15000 });
        await expect(page.locator("#entryListUpdateFrame")).toHaveAttribute("aria-busy", "false", { timeout: 15000 });
        await settle(page);
        const intents = await page.evaluate(() => window.intents.map(({ event, delta }) => ({ event, delta })));
        const after = await position(page);
        const receipt = await getEntry(app, id);
        const requests = net.read();
        const updates = requests.filter(r => r.verb === "PUT");
        const put = updates[0];
        const query = requests.find(r => r.verb === "GET");
        // Use the send time of both requests when available. An interrupted
        // or already completed search is reported, not counted as coverage.
        const overlap = busy && query?.status === 200 && put?.status === 200 &&
          query.sent !== undefined && put.sent !== undefined &&
          query.sent <= put.sent && put.sent < query.end && query.sent < put.end;
        emit({
          action, busy, ms: put ? Math.round(put.end - put.start) : null,
          overlap, overlapMs: overlap ? Math.round(Math.min(query.end, put.end) - put.sent) : 0,
          requests, intents, before, after, written: updates.length, verified: receipt.notes === value,
          expectedId: id, selected: after.selected === id, newVersion: stored.updatedAt !== receipt.updatedAt,
        });
        assert.deepEqual(intents.map(item => item.event), ["save", action === "double" ? "save" : "docs"]);
        assert.equal(updates.length, 1);
        assert.equal(put.id, id);
        assert.equal(put.status, 200);
        for (const stale of requests.filter(item => item.status === 409)) {
          assert.ok(busy && stale.verb === "GET" && stale.offset > 0);
          assert.ok(requests.some(item => item.start > query.start && item.verb === "GET"
            && item.status === 200 && item.offset === 0 && item.query === query.query), "Missing fresh search after commit");
        }
        assert.notEqual(stored.updatedAt, receipt.updatedAt);
        assert.equal(receipt.notes, value);
        await expect(page.locator("#displayLemma")).toHaveText(stored.lemma);
        if (busy) {
          await page.locator("#searchInput").fill("");
          await page.locator("#entryListStatus").waitFor({ state: "hidden" });
          await settle(page);
        }
        await expect(page.locator("#entryList .entry-card.active")).toHaveAttribute("data-entry-id", id);
      }
    }
  } finally {
    await net.dispose();
  }
};
