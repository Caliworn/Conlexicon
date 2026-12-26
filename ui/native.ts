import type { ObjectDirective } from "vue";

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
