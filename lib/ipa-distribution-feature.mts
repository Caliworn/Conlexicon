import type { FeatureSummaries } from "./api-contract.mts";
import {
  type IpaSettingsInput,
  cleanIpaText,
  normalizeIpaSettings,
  phonemeUnits,
  tokenizePreparedUnits,
} from "./ipa-model.mts";

type Facet = Map<string, { occurrenceCount: number; entryCount: number }>;
type DistributionSettings = ReturnType<typeof normalizeIpaDistributionSettings>;
export type DistributionRecord = ReturnType<typeof analyzeIpaDistributionRecord>;
type DistributionOptions = {
  yieldControl?: () => void | Promise<void>;
  yieldEvery?: number;
  dictionaryEntryCount?: number;
};

function escapeRegExp(value: string) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeIpaDistributionSettings(ipaSettings: IpaSettingsInput = {}) {
  const ipa = normalizeIpaSettings(ipaSettings);
  return {
    complexPhonemes: phonemeUnits(ipa.syllable),
    separator: ipa.syllable.separator,
  };
}

function distributionSeparatorPattern(settings: DistributionSettings) {
  const separators = [...new Set([".", settings.separator].filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  const literals = separators.map(escapeRegExp);
  return new RegExp(`(?:\\s+|${literals.join("|")})+`, "u");
}

function analyzeIpaDistributionRecord(pronunciation: string, separatorPattern: RegExp, complexPhonemes: readonly string[]) {
  const syllables = cleanIpaText(pronunciation).split(separatorPattern).filter(Boolean);
  const unitCounts = new Map<string, number>();
  let initial = "";
  let final = "";
  for (const syllable of syllables) {
    for (const { value } of tokenizePreparedUnits(syllable, complexPhonemes)) {
      initial ||= value;
      final = value;
      unitCounts.set(value, (unitCounts.get(value) || 0) + 1);
    }
  }
  return {
    unitCounts, initial, final,
    syllableCount: syllables.length,
  };
}

function incrementFacet(map: Facet, value: string | number, occurrenceCount = 1) {
  if (value === "" || occurrenceCount <= 0) {
    return;
  }
  const key = String(value);
  const current = map.get(key) || { occurrenceCount: 0, entryCount: 0 };
  current.occurrenceCount += occurrenceCount;
  current.entryCount += 1;
  map.set(key, current);
}

function frequencyRows(map: Facet) {
  return [...map.entries()]
    .sort((a, b) => (
      b[1].occurrenceCount - a[1].occurrenceCount
      || String(a[0]).localeCompare(String(b[0]), "zh-CN")
    ))
    .map(([value, counts]) => ({ value, ...counts }));
}

function numericRows(map: Facet) {
  return [...map.entries()]
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([value, counts]) => ({ value, ...counts }));
}

async function buildIpaDistributionResult(
  records: readonly { id: string; pronunciation: string }[],
  ipaSettings: IpaSettingsInput = {},
  options: DistributionOptions = {},
): Promise<{ recordsById: Map<string, DistributionRecord>; summary: FeatureSummaries["ipaDistribution"] }> {
  const settings = normalizeIpaDistributionSettings(ipaSettings);
  const separatorPattern = distributionSeparatorPattern(settings);
  const yieldControl = typeof options.yieldControl === "function"
    ? options.yieldControl
    : null;
  const yieldEvery = Math.max(1, Number(options.yieldEvery) || 128);
  const requestedDictionaryEntryCount = Number(options.dictionaryEntryCount);
  const dictionaryEntryCount = Number.isSafeInteger(requestedDictionaryEntryCount)
    && requestedDictionaryEntryCount >= records.length
    ? requestedDictionaryEntryCount
    : records.length;
  const recordsById = new Map<string, DistributionRecord>();
  const facets: Record<"units" | "initials" | "finals" | "syllableCounts", Facet> = {
    units: new Map(),
    initials: new Map(),
    finals: new Map(),
    syllableCounts: new Map(),
  };
  let unitOccurrenceCount = 0;
  let syllableOccurrenceCount = 0;
  let syllableEntryCount = 0;

  for (let index = 0; index < records.length; index += 1) {
    const entry = records[index];
    const record = analyzeIpaDistributionRecord(entry.pronunciation, separatorPattern, settings.complexPhonemes);
    recordsById.set(entry.id, record);
    record.unitCounts.forEach((occurrenceCount, unit) => {
      incrementFacet(facets.units, unit, occurrenceCount);
      unitOccurrenceCount += occurrenceCount;
    });
    incrementFacet(facets.initials, record.initial);
    incrementFacet(facets.finals, record.final);
    if (record.syllableCount > 0) {
      incrementFacet(facets.syllableCounts, record.syllableCount);
      syllableOccurrenceCount += record.syllableCount;
      syllableEntryCount += 1;
    }
    if (yieldControl && index > 0 && index % yieldEvery === 0) {
      await yieldControl();
    }
  }

  return {
    recordsById,
    summary: {
      dictionaryEntryCount,
      ipaEntryCount: records.length,
      unitOccurrenceCount,
      syllableEntryCount,
      syllableOccurrenceCount,
      averageSyllablesPerIpaEntry: syllableEntryCount
        ? Number((syllableOccurrenceCount / syllableEntryCount).toFixed(2))
        : 0,
      distributions: {
        units: frequencyRows(facets.units),
        initials: frequencyRows(facets.initials),
        finals: frequencyRows(facets.finals),
        syllableCounts: numericRows(facets.syllableCounts),
      },
    },
  };
}

function ipaDistributionRecordMatches(record: DistributionRecord | undefined, category: string, value: string) {
  if (!record) {
    return false;
  }
  if (category === "unit") {
    return record.unitCounts.has(value);
  }
  if (category === "initial") {
    return record.initial === value;
  }
  if (category === "final") {
    return record.final === value;
  }
  if (category === "syllableCount") {
    return String(record.syllableCount) === value;
  }
  return false;
}

function ipaDistributionItemFeature(record: DistributionRecord | undefined, category: string, value: string) {
  const occurrenceCount = category === "unit"
    ? record?.unitCounts.get(value) || 0
    : ipaDistributionRecordMatches(record, category, value) ? 1 : 0;
  return {
    category,
    value,
    occurrenceCount,
  };
}

export {
  buildIpaDistributionResult,
  ipaDistributionItemFeature,
  ipaDistributionRecordMatches,
  normalizeIpaDistributionSettings,
};
