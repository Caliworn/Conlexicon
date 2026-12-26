// A failed DELETE can follow COMMIT. Check existence by the original ID,
// never by list position, spelling, or a difference in the total count.
import { writeRefused } from "../core/api.ts";
import { readDictionaryWorkspace } from "./dictionary-api.ts";
import { deleteEntry, readEntry, ENTRY_SAVE_TIMEOUT_MS } from "./entry-api.ts";
import type { DictionaryInstance } from "./entry-writes.ts";

type Metadata = Awaited<ReturnType<typeof deleteEntry>>;
type Removal =
  | { kind: "deleted" | "absent"; change: Metadata }
  | { kind: "refused"; error: unknown }
  | { kind: "unconfirmed" }
  | { kind: "retired" };

export async function removeEntry(
  owner: DictionaryInstance, entryId: string, loaded: (instance: DictionaryInstance) => boolean,
): Promise<Removal> {
  const { id } = owner;
  try {
    const change = await deleteEntry(id, entryId, AbortSignal.timeout(ENTRY_SAVE_TIMEOUT_MS));
    return { kind: "deleted", change };
  } catch (error) {
    if (writeRefused(error)) return { kind: "refused", error };
    console.error(error);
  }
  if (!loaded(owner)) return { kind: "retired" };

  // Give verification its own read deadline, including after a timeout.
  const signal = AbortSignal.timeout(ENTRY_SAVE_TIMEOUT_MS);
  try {
    await readEntry(id, entryId, signal);
  } catch (error) {
    if (!loaded(owner)) return { kind: "retired" };
    if (error instanceof Error && "code" in error && error.code === "entry_not_found") {
      try {
        const { summary, updatedAt } = await readDictionaryWorkspace(id, signal);
        return { kind: "absent", change: { summary, updatedAt } };
      } catch (readError) {
        console.error("Could not verify counts after deletion", readError);
      }
    } else {
      console.error("Could not verify entry after deletion", error);
    }
  }
  return { kind: "unconfirmed" };
}
