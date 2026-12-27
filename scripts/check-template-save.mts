import { workspace } from "./app-test-fixtures.mts";
import { required } from "./test-assertions.mts";
import type { DictionaryWorkspace, TemplateSubmission } from "../lib/api-contract.mts";
// Supplement the real SQLite and Edge workflows with the failure sequences
// that must never authorize a second write on their own.
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { normalizeMorphology } from "../lib/morphology-model.mts";
import { openTemplateSave } from "../app/workspace/template-save.ts";

function refusal(count: number, status = 409) {
  return Response.json({ error: {
    code: "morphology_references_in_use",
    details: {
      referenceCount: count, targets: [{ tableId: "t", rowId: "gone", label: "Row", entryCount: count }],
      references: [{ entryId: "e", lemma: "Sample" }],
    },
  } }, { status });
}

interface State {
  page: Parameters<typeof openTemplateSave>[0]["page"];
  owner: { id: string };
  bodies: TemplateSubmission[];
  confirmations: number[];
  failures: boolean[];
  applied: DictionaryWorkspace[];
  confirm?: () => boolean;
}

function setup(t: TestContext, answer: (ui: State) => Response) {
  const saved = normalizeMorphology({
    functions: {}, slots: [{ id: "s", name: "Old", tables: [{
      id: "t", title: "Table", matchRules: [], rows: [{ id: "r", label: "Keep" }, { id: "gone", label: "Row" }],
      columns: [{ id: "c", label: "Column" }], cells: [],
    }] }],
  });
  const page: State["page"] = { saved, draft: structuredClone(saved), lineage: new Map() };
  required(page.draft.slots[0].tables[0].rows).pop();
  const ui: State = { page, owner: { id: "d" }, bodies: [], confirmations: [], failures: [], applied: [] };
  t.mock.method(globalThis, "fetch", async (path: string, { method, body }: RequestInit) => {
    assert.equal(path, "/api/dictionaries/d/morphology");
    assert.equal(method, "PUT");
    assert.ok(typeof body === "string");
    ui.bodies.push(JSON.parse(body));
    return answer(ui);
  });
  const queue = openTemplateSave({
    page, instance: () => ui.owner,
    moduleSaved(owner, receipt) {
      assert.equal(owner, ui.owner);
      assert.ok("morphology" in receipt);
      return workspace(receipt);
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
    required(ui.page.draft.slots[0].tables[0].rows)[0].label = "Later";
    return true;
  };
  const submission = queue.submit();
  assert.equal(submission, queue.submit());
  assert.equal(await submission, true);
  assert.deepEqual(ui.confirmations, [1, 2]);
  assert.equal(ui.bodies.length, 3);
  assert.equal(required(ui.bodies[0].morphology.slots[0].tables[0].rows)[0].label, "Keep");
  for (const n of [1, 2]) {
    assert.deepEqual(ui.bodies[n], {
      ...ui.bodies[0], confirmReferenceRemoval: true,
      confirmedReferences: { referenceCount: n, targets: [{ tableId: "t", rowId: "gone", entryCount: n }] },
    });
  }
  assert.equal(ui.applied.length, 1);
  assert.deepEqual(ui.failures, []);
});

for (const [status, count, uncertain] of [[503, 1, true], [409, -1, false]] as const) {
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
