// An inline field has a saved value, possibly a submitted value and
// possibly even newer text. A blur after Enter belongs to the same write.
// Returning to the saved value while a write is in flight is a new intent.
// The caller supplies the map (plain or shallow reactive) and the queue.
export interface Edit<T> { readonly value: T }

export function createInlineEdits<K, T>(drafts: Map<K, Edit<T>>) {
  const submitted = new Map<K, Edit<T>>();

  function read(key: K, saved: T) {
    return drafts.get(key)?.value ?? saved;
  }
  function edit(key: K, value: T) {
    drafts.set(key, { value });
  }
  function discard(key: K) {
    const pending = submitted.get(key);
    if (pending) drafts.set(key, pending);
    else drafts.delete(key);
  }

  async function commit(key: K, value: T, saved: T, save: () => Promise<boolean>) {
    const pending = submitted.get(key);
    if (pending ? pending.value === value : saved === value) {
      discard(key);
      return;
    }
    const ticket = { value };
    drafts.set(key, ticket);
    submitted.set(key, ticket);
    try {
      // The confirmed model is updated by the queue on success. A failure
      // exposes the last confirmed value only for this exact submission.
      await save();
    } finally {
      if (submitted.get(key) === ticket) submitted.delete(key);
      if (drafts.get(key) === ticket) drafts.delete(key);
    }
  }

  return { read, edit, discard, commit, reset() { drafts.clear(); submitted.clear(); } };
}
