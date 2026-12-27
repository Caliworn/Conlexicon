import type { EntryMorphologyInput, Morphology } from "../../../lib/morphology-model.mts";
import {
  createEntryMorphologyValidator, normalizeMorphologyAssignmentInput, normalizeMorphologyInput,
  type EntryMorphologyValidator,
} from "../../../lib/morphology-validation.mts";
import { planMorphologyWrite } from "../../../lib/morphology-write-plan.mts";

export function checkMorphologyWrite(raw: unknown, previous: Morphology, entry: { morphologyTables?: unknown }) {
  const next = normalizeMorphologyInput(raw, { previous });
  const preview = normalizeMorphologyAssignmentInput(raw);
  // @ts-expect-error The assignment projection has no shape or cells to persist.
  planMorphologyWrite(previous, preview);
  const plan = planMorphologyWrite(previous, next);
  const coordinates = plan.rows.cells.upsert.map(cell => {
    // @ts-expect-error Coordinates of a reference are only available on a refer cell.
    cell.targetRowId;
    return cell.kind === "refer" ? cell.targetRowId : cell.rowId;
  });
  const validate: EntryMorphologyValidator = createEntryMorphologyValidator(next);
  // @ts-expect-error Raw overrides have not been checked against the active tables yet.
  entry satisfies EntryMorphologyInput;
  validate(entry);
  const checked: EntryMorphologyInput = entry;
  return { coordinates, checked };
}
