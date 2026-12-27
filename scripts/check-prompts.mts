import { element } from "./app-test-fixtures.mts";
import { required } from "./test-assertions.mts";
// Prompt ownership and controller disposal do not require a browser.
import assert from "node:assert/strict";
import * as dialogs from "../app/core/dialogs.ts";
import * as menus from "../app/core/context-menu.ts";
import { appOverlays } from "../app/core/overlays.ts";

async function main() {
  let view: dialogs.Prompt | null = null;
  let focus: string | undefined;
  const shown = () => required(view);
  const host: Parameters<typeof dialogs.initDialogs>[0] = {
    confirmElement: element(new EventTarget()), infoElement: element(new EventTarget()),
    info() {}, drawer() {}, toast() {},
    prompt(value) { view = value; }, focus(target) { focus = target; },
  };
  const dispose = dialogs.initDialogs(host);
  const old = dialogs.appEditSwitchPrompt("leaving");
  let count = 20;
  const confirm = dialogs.appConfirm(() => String(count), { danger: true });
  assert.equal(await old, "cancel", "replacing save/discard returns a cancellation");
  assert.equal(shown().message, "20");
  count++;
  dialogs.refreshConfirmMessage();
  assert.equal(shown().message, "21");
  const above = appOverlays.open({ element: element(new EventTarget()) });
  dialogs.answerPrompt("accept");
  assert.equal(shown().message, "21", "a covered prompt cannot take a click");
  above.close();
  dialogs.answerPrompt("accept");
  assert.equal(await confirm, true);

  const submissions: (PromiseWithResolvers<boolean> & { value: string })[] = [];
  function rename() {
    return dialogs.appTextPrompt({
      title: "title", value: "before", label: "name",
      describe: value => ({ confirmText: "go", disabled: !value }),
      confirm(value) {
        const gate = Promise.withResolvers<boolean>();
        submissions.push({ value, ...gate });
        return gate.promise;
      },
    });
  }
  const editing = rename();
  assert.equal(focus, "field");
  dialogs.editPrompt("");
  dialogs.answerPrompt("accept");
  assert.equal(submissions.length, 0);
  dialogs.editPrompt("after");
  dialogs.answerPrompt("accept");
  dialogs.answerPrompt("accept");
  dialogs.answerPrompt("cancel");
  dialogs.editPrompt("ignored");
  assert.equal(shown().busy, true);
  assert.equal(await dialogs.appConfirm("crossing"), false);
  assert.equal(submissions.length, 1);
  assert.equal(submissions[0].value, "after");
  submissions[0].resolve(false);
  await submissions[0].promise;
  assert.equal(focus, "retry");
  assert.equal(shown().busy, false);
  dialogs.answerPrompt("accept");
  submissions[1].resolve(true);
  assert.equal(await editing, "after", "the edited name is returned after confirmation");
  assert.equal(appOverlays.top(), null);
  const retiring = rename();
  dialogs.answerPrompt("accept");
  dispose();
  assert.equal(await retiring, null);
  const next = dialogs.initDialogs(host);
  const later = dialogs.appConfirm("new");
  submissions[2].resolve(true);
  await submissions[2].promise;
  assert.equal(shown().message, "new");
  dialogs.answerPrompt("cancel");
  assert.equal(await later, false);
  next();
  assert.equal(view, null);

  let menu: menus.ContextMenu | null = null;
  const currentMenu = () => required(menu);
  let runs = 0, closes = 0;
  const action = { key: "one", label: "One", handler() { runs++; } };
  const blocked = { ...action, key: "two", disabledReason: "No" };
  const detach = menus.initContextMenu(value => { menu = value; });
  const open = () => menus.showContextMenu({ clientX: 2, clientY: 3 }, "test", [action, blocked], { onClose() { closes++; } });
  open();
  const previous = currentMenu();
  open();
  await menus.activateMenuItem(previous, action);
  await menus.activateMenuItem(currentMenu(), blocked);
  assert.equal(runs, 0);
  assert.equal(closes, 1);
  await menus.activateMenuItem(currentMenu(), action);
  assert.equal(runs, 1);
  assert.equal(closes, 2);
  assert.equal(menu, null);
  open();
  detach();
  assert.equal(closes, 3);
  assert.equal(appOverlays.top(), null);
  console.log("Prompt outcomes, busy ownership, menu disposal and late completions passed.");
}
main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
