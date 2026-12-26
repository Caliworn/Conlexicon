// Prompt ownership and controller disposal do not require a browser.
const assert = require("node:assert/strict");
const dialogs = require("../app/core/dialogs.ts");
const menus = require("../app/core/context-menu.ts");
const { appOverlays } = require("../app/core/overlays.ts");

async function main() {
  let view, focus;
  const host = {
    confirmElement: {}, prompt(value) { view = value; }, focus(target) { focus = target; },
  };
  const dispose = dialogs.initDialogs(host);
  const old = dialogs.appEditSwitchPrompt("leaving");
  let count = 20;
  const confirm = dialogs.appConfirm(() => String(count), { danger: true });
  assert.equal(await old, "cancel", "replacing save/discard returns a cancellation");
  assert.equal(view.message, "20");
  count++;
  dialogs.refreshConfirmMessage();
  assert.equal(view.message, "21");
  const above = appOverlays.open({ element: {} });
  dialogs.answerPrompt("accept");
  assert.equal(view.message, "21", "a covered prompt cannot take a click");
  above.close();
  dialogs.answerPrompt("accept");
  assert.equal(await confirm, true);

  const submissions = [];
  function rename() {
    return dialogs.appTextPrompt({
      title: "title", value: "before", label: "name",
      describe: value => ({ confirmText: "go", disabled: !value }),
      confirm(value) {
        const gate = Promise.withResolvers();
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
  assert.equal(view.busy, true);
  assert.equal(await dialogs.appConfirm("crossing"), false);
  assert.equal(submissions.length, 1);
  assert.equal(submissions[0].value, "after");
  submissions[0].resolve(false);
  await submissions[0].promise;
  assert.equal(focus, "retry");
  assert.equal(view.busy, false);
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
  assert.equal(view.message, "new");
  dialogs.answerPrompt("cancel");
  assert.equal(await later, false);
  next();
  assert.equal(view, null);

  let menu, runs = 0, closes = 0;
  const action = { key: "one", label: "One", handler() { runs++; } };
  const blocked = { ...action, key: "two", disabledReason: "No" };
  const detach = menus.initContextMenu(value => { menu = value; });
  const open = () => menus.showContextMenu({ clientX: 2, clientY: 3 }, "test", [action, blocked], { onClose() { closes++; } });
  open();
  const previous = menu;
  open();
  await menus.activateMenuItem(previous, action);
  await menus.activateMenuItem(menu, blocked);
  assert.equal(runs, 0);
  assert.equal(closes, 1);
  await menus.activateMenuItem(menu, action);
  assert.equal(runs, 1);
  assert.equal(closes, 2);
  assert.equal(menu, null);
  open();
  detach();
  assert.equal(closes, 3);
  assert.equal(appOverlays.top(), null);
  console.log("Prompt outcomes, busy ownership, menu disposal and late completions passed.");
}
main().catch(error => { console.error(error); process.exitCode = 1; });
