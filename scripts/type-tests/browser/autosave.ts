import { request } from "../../../app/core/api.ts";
import { prepareAutosave, prepareCorpusSave, prepareDocsSave } from "../../../app/workspace/autosave-api.ts";
import type { CorpusItemDetail, LanguageDocs } from "../../../lib/api-contract.mts";

export async function checkAutosaves(id: string, itemId: string) {
  const params = { id };
  const docs = { markdown: "draft" };
  const item = { name: "", group: "", content: "sentence" };
  const created = await prepareCorpusSave(id, "", item, itemId).send(true);
  const updated = await prepareCorpusSave(id, created.item.id, item, "").send();
  const stored: LanguageDocs = (await prepareDocsSave(id, docs).send()).docs;
  const corpusItem = { id: updated.item.id, ...item };
  const save = prepareAutosave(id, [{ docs: stored }, { corpusItem }], "time");
  if (!save) return;
  const result = await save.send(true);
  const confirmed: CorpusItemDetail | undefined = result.corpusItem;
  const exit = "POST /api/dictionaries/:id/autosave";
  await request(exit, { params, body: { docs } });
  await request(exit, { params, body: { corpusItem } });
  // @ts-expect-error A timestamp alone cannot be saved.
  await request(exit, { params, body: { updatedAt: "time" } });
  // @ts-expect-error A new item has no server identity to update via /autosave.
  await request(exit, { params, body: { docs, corpusItem: item } });
  // @ts-expect-error Even the shell's partial payload needs an existing ID.
  prepareAutosave(id, [{ corpusItem: item }], "time");
  // @ts-expect-error Creation cannot reuse an existing ID.
  await request("POST /api/dictionaries/:id/corpus/items", { params, body: { item: corpusItem } });
  // @ts-expect-error An insertion anchor is only meaningful for creation.
  await request("PUT /api/dictionaries/:id/corpus/items/:itemId", { params: { id, itemId }, body: { item, afterItemId: id } });
  // @ts-expect-error The URL for a corpus update must name the existing item.
  await request("PUT /api/dictionaries/:id/corpus/items/:itemId", { params, body: { item } });
  // @ts-expect-error A combined save can contain just the document.
  const linkCount: number = result.corpusItem.linkCount;
  // @ts-expect-error The ordinary response uses item.
  updated.corpusItem;
  return { confirmed, linkCount };
}
