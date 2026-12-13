import { isPlainRecord } from "./plain-record.mts";

export type OrthographyFilterCategory = "length" | "initial" | "character" | "bigram";

export interface OrthographyFilter {
  category: OrthographyFilterCategory;
  value: string;
}

export interface OrthographyAnalysis {
  length: number;
  initial: string;
  characterCounts: Map<string, number>;
  bigramCounts: Map<string, number>;
}

interface DistributionCounts {
  occurrenceCount: number;
  entryCount: number;
}

export interface OrthographyFrequencyRow extends DistributionCounts {
  value: string;
}

export interface OrthographyDistribution {
  lemmaEntryCount: number;
  wordLengths: { value: string; entryCount: number }[];
  initials: { value: string; entryCount: number }[];
  characters: OrthographyFrequencyRow[];
  bigrams: OrthographyFrequencyRow[];
}

const ORTHOGRAPHY_FILTER_CATEGORIES: ReadonlySet<string> = new Set<OrthographyFilterCategory>([
  "length",
  "initial",
  "character",
  "bigram",
]);

function codePoints(value: unknown): string[] {
  return Array.from(String(value ?? ""));
}

function orthographyRuns(value: unknown): string[][] {
  return String(value ?? "")
    .split(/\s+/u)
    .filter(Boolean)
    .map(codePoints);
}

function increment(map: Map<string, number>, value: unknown, amount = 1): void {
  const key = String(value);
  map.set(key, (map.get(key) || 0) + amount);
}

function analyzeOrthography(value: unknown): OrthographyAnalysis {
  const lemma = String(value ?? "");
  const runs = orthographyRuns(lemma);
  const characterCounts = new Map<string, number>();
  const bigramCounts = new Map<string, number>();
  runs.forEach((run) => {
    run.forEach((character, index) => {
      increment(characterCounts, character);
      if (index < run.length - 1) {
        increment(bigramCounts, `${character}${run[index + 1]}`);
      }
    });
  });
  return {
    length: codePoints(lemma).length,
    initial: codePoints(lemma.trim())[0] || "",
    characterCounts,
    bigramCounts,
  };
}

function normalizedOrthographyFilter(value: unknown): OrthographyFilter | null {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  if (!isPlainRecord(value)) {
    throw new TypeError("Invalid orthography filter");
  }
  const category = String(value.category || "").trim();
  if (!isOrthographyFilterCategory(category)) {
    throw new TypeError("Unsupported orthography filter category");
  }
  if (category === "length") {
    const length = Number(value.value);
    if (!Number.isSafeInteger(length) || length < 1) {
      throw new TypeError("Invalid orthography length filter value");
    }
    return { category, value: String(length) };
  }
  const filterValue = String(value.value ?? "");
  const points = codePoints(filterValue);
  const expectedLength = category === "bigram" ? 2 : 1;
  const emptyInitial = category === "initial" && filterValue === "";
  if (!emptyInitial && (
    points.length !== expectedLength
    || points.some((point) => /\s/u.test(point))
  )) {
    throw new TypeError("Invalid orthography filter value");
  }
  return { category, value: filterValue };
}

function isOrthographyFilterCategory(value: string): value is OrthographyFilterCategory {
  return ORTHOGRAPHY_FILTER_CATEGORIES.has(value);
}

// The caller must validate the filter once at the query boundary.
function normalizedOrthographyMatches(value: unknown, normalized: OrthographyFilter | null): boolean {
  if (!normalized) {
    return true;
  }
  const lemma = String(value ?? "");
  if (normalized.category === "length") {
    return String(codePoints(lemma).length) === normalized.value;
  }
  if (normalized.category === "initial") {
    return (codePoints(lemma.trim())[0] || "") === normalized.value;
  }
  const runs = orthographyRuns(lemma);
  if (normalized.category === "character") {
    return runs.some((run) => run.includes(normalized.value));
  }
  return runs.some((run) => run.some((character, index) => (
    index < run.length - 1
    && `${character}${run[index + 1]}` === normalized.value
  )));
}

function incrementDistributionFacet(map: Map<string, DistributionCounts>, value: unknown, occurrenceCount = 1): void {
  const key = String(value);
  const current = map.get(key) || { occurrenceCount: 0, entryCount: 0 };
  current.occurrenceCount += occurrenceCount;
  current.entryCount += 1;
  map.set(key, current);
}

function frequencyRows(map: Map<string, DistributionCounts>): OrthographyFrequencyRow[] {
  return [...map.entries()]
    .sort((left, right) => (
      right[1].occurrenceCount - left[1].occurrenceCount
      || String(left[0]).localeCompare(String(right[0]), "zh-CN")
    ))
    .map(([value, counts]) => ({ value, ...counts }));
}

function numericRows(map: Map<string, DistributionCounts>): { value: string; entryCount: number }[] {
  return [...map.entries()]
    .sort((left, right) => Number(left[0]) - Number(right[0]))
    .map(([value, counts]) => ({ value, entryCount: counts.entryCount }));
}

function buildOrthographyDistribution(records: readonly ({ lemma?: unknown } | null | undefined)[] = []): OrthographyDistribution {
  const facets = {
    lengths: new Map<string, DistributionCounts>(),
    initials: new Map<string, DistributionCounts>(),
    characters: new Map<string, DistributionCounts>(),
    bigrams: new Map<string, DistributionCounts>(),
  };
  let lemmaEntryCount = 0;
  records.forEach((record) => {
    const lemma = String(record?.lemma ?? "");
    if (!lemma) {
      return;
    }
    lemmaEntryCount += 1;
    const analyzed = analyzeOrthography(lemma);
    incrementDistributionFacet(facets.lengths, analyzed.length);
    incrementDistributionFacet(facets.initials, analyzed.initial);
    analyzed.characterCounts.forEach((count, character) => {
      incrementDistributionFacet(facets.characters, character, count);
    });
    analyzed.bigramCounts.forEach((count, bigram) => {
      incrementDistributionFacet(facets.bigrams, bigram, count);
    });
  });
  return {
    lemmaEntryCount,
    wordLengths: numericRows(facets.lengths),
    initials: frequencyRows(facets.initials).map(({ value, entryCount }) => ({ value, entryCount })),
    characters: frequencyRows(facets.characters),
    bigrams: frequencyRows(facets.bigrams),
  };
}

export {
  ORTHOGRAPHY_FILTER_CATEGORIES,
  analyzeOrthography,
  buildOrthographyDistribution,
  normalizedOrthographyFilter,
  normalizedOrthographyMatches,
  orthographyRuns,
};
