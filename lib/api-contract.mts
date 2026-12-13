// Request and response bodies of the HTTP API (docs/API_CONTRACT.md), shared by the server that
// builds them and the pages that read them. Types only: both sides import them with import type,
// so stripping leaves nothing and the browser never loads this file. These are the shapes on the
// wire, kept apart from the domain objects and the SQLite rows even where the fields agree.

// Tag registry (docs/API_CONTRACT.md, tag registry).

export interface TagRegistryRow {
  tag: string;
  partOfSpeech: boolean;
  displayLabel: string;
  color: string;
  displayAmbiguous: boolean;
}

// A row with the number of entries that use the tag, as GET /tag-registry and the change
// endpoint return it.
export interface TagUsageRow extends TagRegistryRow {
  entryCount: number;
}

export interface TagAdd {
  op: "add";
  tag: string;
  partOfSpeech: boolean;
}

// before: the tag in the target zone to go in front of; null is the end of the zone.
export interface TagMove {
  op: "move";
  tag: string;
  partOfSpeech: boolean;
  before: string | null;
}

// Only the fields given change, and at least one is given.
export type TagUpdate =
  | { op: "update"; tag: string; displayLabel: string; color?: string }
  | { op: "update"; tag: string; displayLabel?: string; color: string };

export interface TagDelete {
  op: "delete";
  tag: string;
}

// The body of POST /api/dictionaries/:id/tag-registry/changes.
export type TagRegistryChange = TagAdd | TagMove | TagUpdate | TagDelete;

export interface TagRegistryChangeResponse {
  id: string;
  updatedAt: string;
  tagRegistry: TagUsageRow[];
}
