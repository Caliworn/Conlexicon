// Tick positions use estimated root weights. The tip counts real groups
// and the landing point is a group index, never a pixel or a card number.
import { aText, currentLanguage } from "../core/i18n.ts";
import type { ListOverview } from "../workspace/list-overview.ts";
import type { EntryOverview } from "../../lib/api-contract.mts";
import type { NavigatorOverview, OverviewBucket } from "../../lib/list-navigator.mts";
import { segmentStarts, type RootExpansionState, type ToggledRootGroup } from "../../lib/root-group-layout.mts";

export interface Segment extends OverviewBucket { items: number; target: number }

const OVERVIEW_MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// `full` is the bubble's label, `short` the tick's.
function segmentLabels(key: string, grain: EntryOverview["grain"]) {
  if (!grain) {
    return { full: key || "—", short: key || "—" };
  }
  if (key === "none") {
    return { full: aText("无日期", "No date"), short: "—" };
  }
  const [year, month, day] = key.split("-").map(Number);
  const monthName = OVERVIEW_MONTHS_EN[month - 1];
  if (grain === "year") {
    return { full: aText(`${year} 年`, `${year}`), short: `${year}` };
  }
  if (grain === "month") {
    return {
      full: aText(`${year} 年 ${month} 月`, `${monthName} ${year}`),
      short: month === 1 ? `${year}` : aText(`${month}月`, monthName),
    };
  }
  return {
    full: aText(`${year} 年 ${month} 月 ${day} 日`, `${monthName} ${day}, ${year}`),
    short: day === 1 ? aText(`${month}月`, monthName) : `${day}`,
  };
}

function create() {
  let previous: ListOverview | null = null;
  let signature = "";
  let labeled: NavigatorOverview<Segment> | null = null;
  return function project(
    result: ListOverview | null, height: number, expansion: RootExpansionState, toggled: ToggledRootGroup[],
  ) {
    if (!result) {
      previous = labeled = null;
      return null;
    }
    const next = result.root
      ? [currentLanguage, height, expansion.expandAll, expansion.search,
        ...toggled.map(row => `${row.groupIndex}:${row.derivedCount}:${row.matchedDerivedCount}`)].join("|")
      : currentLanguage;
    if (previous !== result || next !== signature) {
      const starts = result.root ? segmentStarts(height, result.data.buckets, expansion, toggled) : null;
      labeled = {
        size: result.data.total,
        buckets: result.data.buckets.map(({ key, start, count }, index) => ({
          start: starts ? starts[index] : start,
          count: starts ? starts[index + 1] - starts[index] : count,
          items: count, target: start,
          ...segmentLabels(key, result.data.grain),
        })),
      };
      previous = result;
      signature = next;
    }
    return labeled;
  };
}

export const ListSegments = { create };
