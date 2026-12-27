export const SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS dictionary_meta (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  language TEXT,
  description TEXT,
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS module_blobs (
  module TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL DEFAULT 0,
  lemma TEXT NOT NULL,
  pronunciation TEXT,
  notes TEXT,
  etymology_description TEXT,
  morphology_mode TEXT NOT NULL DEFAULT 'auto' CHECK(morphology_mode IN ('auto', 'manual')),
  created_at TEXT,
  updated_at TEXT,
  sort_key TEXT
);

CREATE TABLE IF NOT EXISTS definitions (
  id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  meaning TEXT,
  notes TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS tag_registry (
  tag TEXT PRIMARY KEY,
  part_of_speech INTEGER NOT NULL,
  position INTEGER NOT NULL,
  display_label TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '',
  UNIQUE(part_of_speech, position)
);

CREATE TABLE IF NOT EXISTS entry_tags (
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  tag TEXT NOT NULL REFERENCES tag_registry(tag),
  PRIMARY KEY(entry_id, tag)
);

CREATE TABLE IF NOT EXISTS definition_tags (
  definition_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  tag TEXT NOT NULL REFERENCES tag_registry(tag),
  PRIMARY KEY(definition_id, tag),
  FOREIGN KEY(definition_id, entry_id) REFERENCES definitions(id, entry_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS corpus_items (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL DEFAULT '',
  group_name TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL,
  normalized_text TEXT NOT NULL DEFAULT '',
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS definition_examples (
  definition_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  item_id TEXT NOT NULL REFERENCES corpus_items(id) ON DELETE RESTRICT,
  PRIMARY KEY(definition_id, item_id),
  FOREIGN KEY(definition_id, entry_id) REFERENCES definitions(id, entry_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS entry_sources (
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  source_text TEXT NOT NULL,
  target_entry_id TEXT REFERENCES entries(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  PRIMARY KEY(entry_id, position)
);

CREATE TABLE IF NOT EXISTS entry_search_values (
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  field TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL DEFAULT '',
  source_position INTEGER NOT NULL,
  value_type TEXT NOT NULL,
  raw_value TEXT NOT NULL,
  normalized_value TEXT NOT NULL,
  PRIMARY KEY(entry_id, field, source_type, source_id, source_position, value_type)
);

CREATE TABLE IF NOT EXISTS entry_morphology_search_values (
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  template_table_id TEXT NOT NULL,
  row_id TEXT NOT NULL,
  column_id TEXT NOT NULL,
  raw_value TEXT NOT NULL,
  normalized_value TEXT NOT NULL,
  PRIMARY KEY(entry_id, template_table_id, row_id, column_id)
);

CREATE TABLE IF NOT EXISTS morphology_slots (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS morphology_template_tables (
  id TEXT PRIMARY KEY,
  slot_id TEXT NOT NULL REFERENCES morphology_slots(id),
  position INTEGER NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  match_rules_json TEXT NOT NULL,
  inherits_from TEXT REFERENCES morphology_template_tables(id),
  created_at TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS morphology_template_rows (
  id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL REFERENCES morphology_template_tables(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS morphology_template_columns (
  id TEXT PRIMARY KEY,
  table_id TEXT NOT NULL REFERENCES morphology_template_tables(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS morphology_template_cells (
  table_id TEXT NOT NULL REFERENCES morphology_template_tables(id) ON DELETE CASCADE,
  row_id TEXT NOT NULL REFERENCES morphology_template_rows(id) ON DELETE CASCADE,
  column_id TEXT NOT NULL REFERENCES morphology_template_columns(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('rule', 'absent', 'refer')),
  source_text TEXT,
  target_row_id TEXT REFERENCES morphology_template_rows(id),
  target_column_id TEXT REFERENCES morphology_template_columns(id),
  PRIMARY KEY(table_id, row_id, column_id),
  CHECK (
    (kind = 'rule' AND source_text IS NOT NULL AND source_text <> '' AND target_row_id IS NULL AND target_column_id IS NULL)
    OR (kind = 'absent' AND source_text IS NULL AND target_row_id IS NULL AND target_column_id IS NULL)
    OR (kind = 'refer' AND source_text IS NULL AND target_row_id IS NOT NULL AND target_column_id IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS entry_morphology_tables (
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  template_table_id TEXT NOT NULL REFERENCES morphology_template_tables(id),
  position INTEGER NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT,
  updated_at TEXT,
  PRIMARY KEY(entry_id, template_table_id)
);

CREATE TABLE IF NOT EXISTS entry_morphology_cell_overrides (
  entry_id TEXT NOT NULL,
  template_table_id TEXT NOT NULL,
  row_id TEXT NOT NULL REFERENCES morphology_template_rows(id) ON DELETE CASCADE,
  column_id TEXT NOT NULL REFERENCES morphology_template_columns(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('form', 'absent')),
  value TEXT,
  PRIMARY KEY(entry_id, template_table_id, row_id, column_id),
  FOREIGN KEY(entry_id, template_table_id)
    REFERENCES entry_morphology_tables(entry_id, template_table_id) ON DELETE CASCADE,
  CHECK ((kind = 'form' AND value IS NOT NULL AND value <> '') OR (kind = 'absent' AND value IS NULL))
);

CREATE INDEX IF NOT EXISTS idx_entries_lemma ON entries(lemma);
CREATE INDEX IF NOT EXISTS idx_entries_created_at ON entries(created_at);
CREATE INDEX IF NOT EXISTS idx_entries_updated_at ON entries(updated_at);
CREATE INDEX IF NOT EXISTS idx_entry_tags_tag_entry ON entry_tags(tag, entry_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_definitions_id_entry ON definitions(id, entry_id);
CREATE INDEX IF NOT EXISTS idx_definition_tags_tag_entry ON definition_tags(tag, entry_id);
CREATE INDEX IF NOT EXISTS idx_definition_tags_entry_tag ON definition_tags(entry_id, tag);
CREATE INDEX IF NOT EXISTS idx_entry_sources_target_entry_id ON entry_sources(target_entry_id);
CREATE INDEX IF NOT EXISTS idx_entry_search_values_field ON entry_search_values(field, entry_id);
CREATE INDEX IF NOT EXISTS idx_definitions_entry_id ON definitions(entry_id);
CREATE INDEX IF NOT EXISTS idx_definition_examples_item ON definition_examples(item_id);
CREATE INDEX IF NOT EXISTS idx_definition_examples_entry ON definition_examples(entry_id);
CREATE INDEX IF NOT EXISTS idx_corpus_items_group ON corpus_items(group_name, position);
CREATE INDEX IF NOT EXISTS idx_morphology_template_tables_slot ON morphology_template_tables(slot_id, position);
CREATE INDEX IF NOT EXISTS idx_morphology_template_tables_parent ON morphology_template_tables(inherits_from);
CREATE INDEX IF NOT EXISTS idx_morphology_template_rows_table ON morphology_template_rows(table_id, position);
CREATE INDEX IF NOT EXISTS idx_morphology_template_columns_table ON morphology_template_columns(table_id, position);
CREATE INDEX IF NOT EXISTS idx_entry_morphology_tables_template ON entry_morphology_tables(template_table_id, entry_id);
CREATE INDEX IF NOT EXISTS idx_entry_morphology_overrides_table ON entry_morphology_cell_overrides(template_table_id);
CREATE INDEX IF NOT EXISTS idx_entry_morphology_overrides_row ON entry_morphology_cell_overrides(row_id);
CREATE INDEX IF NOT EXISTS idx_entry_morphology_overrides_column ON entry_morphology_cell_overrides(column_id);
`;
