// ARIA 1.3 description strings are read by the new-entry controls and source
// combobox. Vue 3.5's native HTML attributes do not yet include this key.
import "vue";

declare module "vue" {
  interface HTMLAttributes {
    "aria-description"?: string;
  }
}
