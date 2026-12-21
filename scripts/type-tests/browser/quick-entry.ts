// Quick entry reads raw text, creates a new entry, and only hands a
// confirmed receipt to the recent list.
import { openQuickEntrySession } from "../../../app/workspace/quick-entry.ts";
import type { EntryDetail } from "../../../lib/api-contract.mts";

type Workspace = Parameters<typeof openQuickEntrySession>[0];

export async function checkQuickEntry(workspace: Workspace, saved: EntryDetail) {
  const fields = { lemma: "word", pronunciation: "", tags: "", definitions: [{ meaning: "", tags: "first" }] };
  const session = openQuickEntrySession(workspace, () => fields);
  const draftId: "" = session.draft().id;
  // @ts-expect-error Each definition needs its own tag input, even when hidden.
  openQuickEntrySession(workspace, () => ({ ...fields, definitions: [{ meaning: "text" }] }));
  // @ts-expect-error A saved detail cannot serve as raw quick entry inputs.
  openQuickEntrySession(workspace, () => saved);
  // @ts-expect-error A retry is a decision, never the ID of an existing entry to update.
  session.submit(saved.id);
  // @ts-expect-error Only the session settles a previous ambiguous creation.
  session.unconfirmed = false;

  const submission = session.submit();
  if (submission.kind === "invalid") return submission.missing[0].field;
  // @ts-expect-error Confirmation has to precede a second creation.
  if (submission.kind === "confirm") return submission.result;
  if (submission.kind !== "started") return draftId;
  const result = await submission.result;
  if (result.kind === "saved") return result.entry.id;
  // @ts-expect-error An ambiguous response cannot add a recent entry.
  if (result.kind === "unconfirmed") return result.entry.id;
  return draftId;
}
