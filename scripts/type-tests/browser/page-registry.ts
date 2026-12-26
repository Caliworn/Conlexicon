import type { DictionaryIndexRow, DictionaryWorkspace } from "../../../lib/api-contract.mts";
import type { PageDescriptor, createPageRegistry } from "../../../app/core/page-registry.ts";

export function checkRegistry(registry: ReturnType<typeof createPageRegistry>, index: DictionaryIndexRow, saved: DictionaryWorkspace) {
  const page = registry.get("editor");
  page.render(saved, { preserveEditorSurface: true });
  page.render(null, {});
  // @ts-expect-error A view must be in the navigation list.
  registry.get("page-not-registered");
  // @ts-expect-error A dictionary card has no loaded modules.
  page.render(index, {});
  // @ts-expect-error A page must also handle an empty workspace.
  page.render = (model: DictionaryWorkspace) => model.name;
  // @ts-expect-error Leaving always has a yes/no outcome.
  page.confirmLeave = () => Promise.resolve();
  // @ts-expect-error The common dispatch interface does not expose page-specific commands.
  page.commands.open();
  const hooks: PageDescriptor = page;
  hooks.dispose?.();
}
