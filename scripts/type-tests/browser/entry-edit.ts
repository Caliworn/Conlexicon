// Exercise the real session entry point, including which controls can open
// without a saved detail and which outcomes can supply an entry.
import { openEntryEdit } from "../../../app/workspace/entry-edit.ts";
import { createEntryDraft } from "../../../lib/entry-edit-model.mts";
import type { EntryDetail, SourceBinding } from "../../../lib/api-contract.mts";

type EditArguments = Parameters<typeof openEntryEdit>;

export async function checkManualEdit(
  workspace: EditArguments[0], entry: EntryDetail, form: EditArguments[2], sourceBinding: SourceBinding,
) {
  const full = { section: "full", read: () => createEntryDraft({ lemma: "word" }) } as const;
  const notes = { section: "notes", read: () => ({ notes: "changed" }) } as const;
  const edit = openEntryEdit(workspace, { ...notes, entry }, form);
  const draft = createEntryDraft({ lemma: "source" });
  openEntryEdit(workspace, { ...full, draft, sourceBinding }, form);
  openEntryEdit(workspace, { ...full, entry }, form);
  // @ts-expect-error New entries require the full editor.
  openEntryEdit(workspace, { ...notes, draft }, form);
  // @ts-expect-error Creating an entry cannot accept an existing ID.
  openEntryEdit(workspace, { ...full, draft: entry }, form);
  // @ts-expect-error Editing an existing entry requires its saved version and complete links.
  openEntryEdit(workspace, { ...notes, entry: draft }, form);
  // @ts-expect-error Only new entries can bind a pending source.
  openEntryEdit(workspace, { ...full, entry, sourceBinding }, form);
  // @ts-expect-error Basic details cannot be read from just the notes controls.
  openEntryEdit(workspace, { section: "basic", read: notes.read, entry }, form);
  const { unlock, ...incomplete } = form;
  // @ts-expect-error A form must be able to release its lock after a rejected write.
  openEntryEdit(workspace, { ...notes, entry }, incomplete);
  // @ts-expect-error A cache refresh must not replace the opening version.
  edit.baseUpdatedAt = entry.updatedAt;
  const result = await edit.submit();
  if (result.kind === "saved") return result.entry.id;
  // @ts-expect-error An unconfirmed write is not a saved entry.
  if (result.kind === "unconfirmed") return result.entry.id;
  // @ts-expect-error Callers cannot substitute a discard decision for a leave check.
  await edit.leave("discard");
  return "";
}
