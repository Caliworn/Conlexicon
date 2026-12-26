// Supplement the real SQLite and Edge workflows with the failure sequences
// that must never authorize a second write on their own.
const assert = require("node:assert/strict");
const test = require("node:test");
const { normalizeMorphology } = require("../lib/morphology-model.mts");
const { openTemplateSave } = require("../app/workspace/template-save.ts");

function refusal(count, status = 409) {
  return Response.json({ error: {
    code: "morphology_references_in_use",
    details: {
      referenceCount: count, targets: [{ tableId: "t", rowId: "gone", label: "Row", entryCount: count }],
      references: [{ entryId: "e", lemma: "Sample" }],
    },
  } }, { status });
}

function setup(t, answer) {
  const saved = normalizeMorphology({
    functions: {}, slots: [{ id: "s", name: "Old", tables: [{
      id: "t", title: "Table", matchRules: [], rows: [{ id: "r", label: "Keep" }, { id: "gone", label: "Row" }],
      columns: [{ id: "c", label: "Column" }], cells: [],
    }] }],
  });
  const page = { saved, draft: structuredClone(saved), lineage: new Map() };
  page.draft.slots[0].tables[0].rows.pop();
  const ui = { page, owner: { id: "d" }, bodies: [], confirmations: [], failures: [], applied: [] };
  t.mock.method(globalThis, "fetch", async (path, { method, body }) => {
    assert.equal(path, "/api/dictionaries/d/morphology");
    assert.equal(method, "PUT");
    ui.bodies.push(JSON.parse(body));
    return answer(ui);
  });
  const queue = openTemplateSave({
    page, instance: () => ui.owner,
    moduleSaved(owner, receipt) {
      assert.equal(owner, ui.owner);
      return receipt;
    },
    validate: () => true,
    lock() {}, unlock() {}, saved() {},
    prompt: assert.fail, refreshFailed: assert.fail,
    apply: value => ui.applied.push(value),
    failed: (error, uncertain) => ui.failures.push(uncertain),
    async confirm(info) {
      ui.confirmations.push(info.referenceCount);
      return ui.confirm ? ui.confirm() : true;
    },
  });
  return { ui, queue };
}

test("a changed reference set needs new consent for the exact original payload", async t => {
  const { queue, ui } = setup(t, value => value.bodies.length <= 2
    ? refusal(value.bodies.length)
    : Response.json({ id: "d", updatedAt: "new", morphology: value.bodies[0].morphology }));
  ui.confirm = () => {
    ui.page.draft.slots[0].tables[0].rows[0].label = "Later";
    return true;
  };
  const submission = queue.submit();
  assert.equal(submission, queue.submit());
  assert.equal(await submission, true);
  assert.deepEqual(ui.confirmations, [1, 2]);
  assert.equal(ui.bodies.length, 3);
  assert.equal(ui.bodies[0].morphology.slots[0].tables[0].rows[0].label, "Keep");
  for (const n of [1, 2]) {
    assert.deepEqual(ui.bodies[n], {
      ...ui.bodies[0], confirmReferenceRemoval: true,
      confirmedReferences: { referenceCount: n, targets: [{ tableId: "t", rowId: "gone", entryCount: n }] },
    });
  }
  assert.equal(ui.applied.length, 1);
  assert.deepEqual(ui.failures, []);
});

for (const [status, count, uncertain] of [[503, 1, true], [409, -1, false]]) {
  test("invalid removal challenge " + status + " never opens a prompt or retries", async t => {
    const { queue, ui } = setup(t, () => refusal(count, status));
    assert.equal(await queue.submit(), false);
    assert.deepEqual(ui.confirmations, []);
    assert.deepEqual(ui.failures, [uncertain]);
    assert.equal(ui.bodies.length, 1);
    assert.equal(queue.unconfirmed, uncertain);
    assert.ok(queue.dirty());
  });
}

test("replacement during consent cannot issue a write for a new instance", async t => {
  const { queue, ui } = setup(t, () => refusal(1));
  const log = t.mock.method(console, "error", () => {});
  ui.confirm = () => {
    ui.owner = { id: ui.owner.id };
    return true;
  };
  assert.equal(await queue.submit(), false);
  assert.deepEqual(ui.confirmations, [1]);
  assert.equal(ui.bodies.length, 1);
  assert.deepEqual(ui.applied, []);
  assert.equal(log.mock.callCount(), 1);
  assert.match(log.mock.calls[0].arguments[0], /after changing dictionaries/);
});
