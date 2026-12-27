import { QuerySessionCache } from "../../../lib/query-session-cache.mts";
import { FeatureResultSessionCache } from "../../../lib/feature-result-session-cache.mts";
import { encodeResultWindowCursor, resultWindowOffset } from "../../../lib/result-window-cursor.mts";

export async function checkSessions() {
  const dictionaryId = "d";
  const lists = new QuerySessionCache();
  const result = await lists.getOrCreate({
    kind: "entries", dictionaryId,
    build: () => ({ orderedIds: ["a"], entryIndexById: new Map([["a", 0]]), searchSummary: null }),
  });
  const position: number | undefined = result.entryIndexById.get("a");
  // @ts-expect-error Entry search does not supply a root group index.
  result.groupIndexByRootId;
  // @ts-expect-error A root group session also needs its lookup index.
  await lists.getOrCreate({ kind: "rootGroups", dictionaryId, build: () => ({ groups: [], searchSummary: null }) });

  const reports = new FeatureResultSessionCache<{ counts: Map<string, number> }, string[]>();
  const { session } = await reports.getOrCreate({
    descriptor: { dictionaryId, generation: 1 }, build: () => ({ counts: new Map([["a", 1]]) }),
  });
  reports.setView(session, "ordered", ["a"]);
  // @ts-expect-error This view stores ordered IDs, not issue counts.
  reports.setView(session, "ordered", [1]);
  // @ts-expect-error The list and the feature use separate session data.
  reports.getView(result, "ordered");
  const context = { generation: session.generation, processEpoch: "process", descriptorDigest: "view" };
  const cursor = encodeResultWindowCursor(context, 10);
  const offset: number = resultWindowOffset({ cursor, windowOffset: null }, context);
  // @ts-expect-error A cursor cannot be issued without a generation.
  encodeResultWindowCursor({ processEpoch: "process", descriptorDigest: "view" }, 10);
  return { position, offset, counts: session.counts };
}
