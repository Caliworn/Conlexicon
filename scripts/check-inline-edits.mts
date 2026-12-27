#!/usr/bin/env node
import assert from "node:assert/strict";
import { createInlineEdits, type Edit } from "../app/workspace/inline-edits.ts";

async function checkInlineEdits() {
  const drafts = new Map<string, Edit<string | boolean>>();
  const model = createInlineEdits(drafts);
  const a = "loan", b = "review";
  const unexpected = () => assert.fail("unexpected write");
  const pending = Promise.withResolvers<boolean>();
  model.edit(a, "old ");
  await model.commit(a, "old", "old", unexpected);
  assert.equal(drafts.size, 0);
  const first = model.commit(a, "new", "old", () => pending.promise);
  await model.commit(a, "new", "old", unexpected);
  model.edit(a, "later");
  model.discard(a);
  assert.equal(model.read(a, "old"), "new");
  const receipt = Promise.withResolvers<boolean>();
  const back = model.commit(a, "old", "old", () => receipt.promise);
  pending.resolve(true);
  await first;
  assert.equal(model.read(a, "new"), "old");
  model.edit(b, "unrelated");
  receipt.resolve(true);
  await back;
  assert.equal(model.read(a, "old"), "old");
  assert.equal(drafts.has(a), false);
  assert.equal(model.read(b, ""), "unrelated");

  const failed = Promise.withResolvers<boolean>();
  const saving = model.commit(a, "will fail", "saved", () => failed.promise);
  model.edit(a, "later");
  failed.resolve(false);
  await saving;
  assert.equal(model.read(a, "saved"), "later");
  model.discard(a);
  assert.equal(model.read(a, "saved"), "saved");
  await model.commit(a, false, true, async () => false);
  assert.equal(model.read(a, true), true);

  const request = Promise.withResolvers<boolean>();
  const stale = model.commit(b, "after reset", "a", () => request.promise);
  model.reset();
  assert.equal(drafts.size, 0);
  const next = Promise.withResolvers<boolean>();
  const fresh = model.commit(b, "after reset", "b", () => next.promise);
  request.resolve(true);
  await stale;
  assert.equal(model.read(b, "b"), "after reset");
  await model.commit(b, "after reset", "b", unexpected);
  next.resolve(true);
  await fresh;
  assert.equal(drafts.size, 0);
}

checkInlineEdits().then(() => console.log("Inline edit ownership checks passed."));
