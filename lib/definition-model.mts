// A saved example points at a corpus item; a new one has only its text.
export interface DefinitionExample {
  itemId?: string;
  content: string;
}

export interface Definition {
  id: string;
  meaning: string;
  note: string;
  tags: string[];
  examples: DefinitionExample[];
}

// Only examples or only tags are enough. Unlinking the last example can leave
// an empty row until the next entry save. It must not add a match context.
export function definitionHasContent(definition: Definition): boolean {
  return Boolean(definition.meaning.trim() || definition.note.trim() || definition.tags.length || definition.examples.length);
}
