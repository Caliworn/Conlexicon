import { isCompositionKey } from "./dom.ts";

// Arrow keys move focus. A radio changes on movement; a tab waits for
// native activation. Ignore composition and shortcuts handled by a child.
function isElement(target: EventTarget | null): target is Element {
  return !!target && "closest" in target && typeof target.closest === "function";
}

export function handleSelectionKeydown(event: KeyboardEvent) {
  if (isCompositionKey(event) || event.defaultPrevented || !isElement(event.target)) return;
  const item = event.target.closest<HTMLButtonElement>('[role="tab"], [role="radio"]');
  const group = item?.closest('[role="tablist"], [role="radiogroup"]');
  const radio = item?.getAttribute("role") === "radio";
  const key = radio && event.key === "ArrowDown" ? "ArrowRight"
    : radio && event.key === "ArrowUp" ? "ArrowLeft" : event.key;
  if (!item || !group || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(key)) return;
  const items = [...group.querySelectorAll<HTMLButtonElement>('[role="tab"], [role="radio"]')]
    .filter((node) => !node.disabled && node.getAttribute("aria-disabled") !== "true");
  const index = items.indexOf(item);
  if (index < 0) return;
  event.preventDefault();
  const next = key === "Home" ? 0 : key === "End" ? items.length - 1
    : (index + (key === "ArrowRight" ? 1 : -1) + items.length) % items.length;
  items.forEach((node, i) => { node.tabIndex = i === next ? 0 : -1; });
  items[next].focus();
  if (item.getAttribute("role") === "radio") items[next].click();
}
