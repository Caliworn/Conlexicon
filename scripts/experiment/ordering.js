// Diagnostic for the boundary between local instance ownership and a
// server transaction. Never run against an installed dictionary. The paired
// driver supplies its own disposable app. A conflict is a reported risk,
// not an outcome that a future backend would be required to reproduce.
const assert = require("node:assert/strict");
const { expect } = require("@playwright/test");
const { openView, getEntry, holdRequests, api } = require("../../e2e/support/app");

module.exports = async function ordering({ app, page, go, settle, emit }) {
  for (const before of [true, false]) {
    const action = before ? "write-before-import" : "import-before-write";
    const original = "from the previous editor " + action;
    const replacement = "from the imported dictionary " + action;
    await go();
    await settle(page);
    const selected = page.locator("#entryList .entry-card.active");
    const id = await selected.getAttribute("data-entry-id");
    const data = await api(app, "GET", "/api/export?dictionaryId=" + app.dictionaryId);
    data.entries.find(entry => entry.id === id).notes = replacement;

    const imports = await holdRequests(page, "POST", /\/api\/import$/);
    const writes = await holdRequests(page, "PUT", /\/entries\/[^/]+$/);
    await openView(page, "manager");
    await page.locator("#importInput").setInputFiles({
      name: "replacement.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)),
    });
    await page.getByRole("button", { name: "导入并覆盖" }).click();
    await imports.reach(1);

    // In both cases the request was *sent* while the old workspace was
    // displayed. Only the order in which the two transactions run differs.
    await openView(page, "editor");
    await page.locator("#editEntryButton").click();
    await page.locator("#notesInput").fill(original);
    await page.keyboard.press("Control+s");
    await writes.reach(1);
    const write = writes.route(0);
    const early = before ? await write.fetch() : null;
    await imports.pass(0);
    const notes = page.locator("#displayEntryNotes");
    await expect(notes).toHaveText(replacement);
    assert.equal((await getEntry(app, id)).notes, replacement);

    const receipt = early || await write.fetch();
    const finished = page.waitForResponse(item => item.request() === write.request());
    await write.fulfill({ response: receipt });
    await (await finished).finished();
    await settle(page);
    const displayed = await notes.textContent();
    const stored = (await getEntry(app, id)).notes;
    assert.equal(writes.count(), 1);
    assert.equal(imports.count(), 1);
    await page.unrouteAll({ behavior: "wait" });
    await go();
    await expect(notes).toHaveText(stored);
    const conflict = stored !== replacement;
    emit({ action, writeStatus: receipt.status(), imported: replacement, displayed,
      stored, reopened: await notes.textContent(), conflict });
    if (conflict) console.warn("An older request changed the imported dictionary. Check transaction ordering.");
    if (before) assert.equal(stored, replacement, "A late response cannot resubmit the old entry");
  }
};
