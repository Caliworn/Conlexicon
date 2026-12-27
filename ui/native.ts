import { nextTick, onBeforeUnmount, ref, type ObjectDirective } from "vue";

// The browser owns text, IME composition, selection and the undo stack. A
// session reads the live input at submit (also covers native replacement and
// programmatic insertion). Before the first patch, read the opening value.
export interface TextField {
  initial: string;
  input?: HTMLInputElement | HTMLTextAreaElement;
}
export function field(initial = ""): TextField { return { initial }; }
export const vField: ObjectDirective<NonNullable<TextField["input"]>, TextField> = {
  mounted(input, { value }) {
    input.value = value.initial;
    value.input = input;
  },
  beforeUnmount(input, { value }) {
    if (value.input === input) delete value.input;
  },
};

// Textareas normalize CRLF on assignment. Retain the source text, including
// outer whitespace, when the visible value has not actually changed.
export function submittedText(initial: string, value: string): string {
  return value === initial || value === initial.replace(/\r\n?/g, "\n") ? initial : value.trim();
}

// Used for model-owned drafts. Updates originating in this input already have
// the right value. Only a genuine external edit (undo, discard, autofill) may
// replace the text, so an unrelated patch never cancels composition or undo.
export const vDraft: ObjectDirective<NonNullable<TextField["input"]>, string> = {
  mounted(input, { value }) { input.value = value; },
  updated(input, { value, oldValue }) {
    if (value !== oldValue && input.value !== value) input.value = value;
  },
};

// Hiding a dock or closing a native dialog blurs its field and accepts
// unfinished IME text. Apply the latest width after the final input event.
export function usePanelComposition(resume: () => void) {
  const composing = ref(false);
  let frame = 0;
  function start() {
    cancelAnimationFrame(frame);
    frame = 0;
    composing.value = true;
  }
  function finish() {
    if (!composing.value || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      composing.value = false;
      void nextTick(resume);
    });
  }
  onBeforeUnmount(() => cancelAnimationFrame(frame));
  return { composing, events: { compositionstart: start, compositionend: finish, focusout: finish } };
}

// V-model postpones its update while an IME candidate is visible. Native
// autosave editors keep the pre-composition text for their save queue too.
export function createDraftComposition() {
  let pending: { field: HTMLInputElement | HTMLTextAreaElement; initial: string } | undefined;
  function start({ target }: CompositionEvent) {
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
      pending = { field: target, initial: target.value };
    }
  }
  function reset() { pending = undefined; }
  function changed() {
    return !!pending && pending.field.isConnected && pending.field.value !== pending.initial;
  }
  function finish(event: Event) {
    if (!pending || event.target !== pending.field) return false;
    const edited = changed();
    reset();
    return edited;
  }
  function committed(input: HTMLTextAreaElement | HTMLInputElement) {
    return input === pending?.field ? pending.initial : input.value;
  }
  function edits(onEdit: () => void) {
    // Edge can deliver its last input before compositionend. Cancellation
    // must not restart the auto-save timer after a previous refusal.
    function end(event: Event) {
      if (finish(event)) onEdit();
    }
    return {
      compositionstart: start, compositionend: end, focusout: end,
      input(event: Event) {
        if (event.target !== pending?.field) onEdit();
      },
    };
  }
  return {
    events: { compositionstart: start, compositionend: finish, focusout: finish },
    changed, committed, edits, reset,
  };
}

// Read the input while dispatch is synchronous. Keep event targets and
// native text ownership out of the model's draft operations.
export function inputValue(event: Event) {
  const field = event.currentTarget;
  if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement) return field.value;
  throw new TypeError("Expected a text control");
}
