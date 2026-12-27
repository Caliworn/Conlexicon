const { test, expect } = require("./support/fixtures");
const { openView } = require("./support/app");

async function basicFields(page, mode) {
  const full = mode === "full";
  if (full) await page.locator("#editEntryButton").click();
  else await page.locator('#entryDisplay [data-edit-section="basic"]').click({ button: "right" });
  const form = page.locator(full ? "#entryForm" : ".inline-partial-edit-form");
  await expect(form).toBeVisible();
  return {
    lemma: form.locator(full ? "#lemmaInput" : '[data-field="lemma"]'),
    input: form.locator(full ? "#pronunciationInput" : '[data-field="pronunciation"]'),
    key: form.locator(".ipa-key").first(),
    generate: form.locator(full ? "#autoIpaButton" : '[data-action="partial-auto-ipa"]'),
  };
}

for (const mode of ["full", "partial", "quick", "ipa"]) {
  test(mode + " single-line fields undo a multiline replacement and preserve the caret", async ({ page }) => {
    let field;
    if (mode === "quick") {
      await page.keyboard.press("Control+Enter");
      field = page.locator("#quickEntryFields textarea").first();
    } else if (mode === "ipa") {
      await openView(page, "ipa");
      field = page.locator("#ipaSandboxInput");
    } else {
      field = (await basicFields(page, mode)).lemma;
    }
    await field.fill("LEFT right");
    await field.evaluate(node => node.setSelectionRange(2, 7, "backward"));
    await page.keyboard.insertText("ə\r\n\nɲ");
    await expect(field).toHaveValue("LEə ɲght");
    await expect(field).toBeFocused();
    expect(await field.evaluate(node => [node.selectionStart, node.selectionEnd])).toEqual([5, 5]);
    await field.press("Control+z");
    await expect(field).toHaveValue("LEFT right");
    await field.press("Control+y");
    await expect(field).toHaveValue("LEə ɲght");
  });
}

test("single-line paste honors maxlength without moving the caret past the suffix", async ({ page }) => {
  const { lemma } = await basicFields(page, "full");
  const prefix = "a".repeat(await lemma.evaluate(node => node.maxLength) - 3);
  await lemma.fill(prefix + "zz");
  await lemma.evaluate(node => {
    const start = node.value.length - 2;
    node.setSelectionRange(start, start);
    // Exercise the paste input path without reading or writing the clipboard.
    node.dispatchEvent(new InputEvent("beforeinput", {
      inputType: "insertFromPaste", bubbles: true, cancelable: true, data: "x\r\ny",
    }));
  });
  await expect(lemma).toHaveValue(prefix + "xzz");
  expect(await lemma.evaluate(node => node.selectionStart)).toBe(prefix.length + 1);
  await lemma.press("Control+z");
  await expect(lemma).toHaveValue(prefix + "zz");
});

for (const mode of ["full", "partial"]) {
  test(mode + " IPA button replaces the selection as one undoable edit", async ({ page }) => {
    const { input, key } = await basicFields(page, mode);
    const value = "ə̆abcɲ";
    await input.fill(value);
    await input.evaluate(node => node.setSelectionRange(2, 5, "backward"));
    const symbol = await key.textContent();
    await key.click();
    const next = "ə̆" + symbol + "ɲ";
    await expect(input).toHaveValue(next);
    await expect(input).toBeFocused();
    expect(await input.evaluate(node => [node.selectionStart, node.selectionEnd])).toEqual([2 + symbol.length, 2 + symbol.length]);
    await input.press("Control+z");
    await expect(input).toHaveValue(value);
    await input.press("Control+y");
    await expect(input).toHaveValue(next);
  });

  test(mode + " automatic pronunciation can be undone without losing the previous transcription", async ({ page }) => {
    const { lemma, input, generate } = await basicFields(page, mode);
    await lemma.fill("šaq");
    await input.fill("ə̆ː");
    await generate.click();
    await expect(input).toHaveValue(/ʃaʔ/);
    await input.press("Control+z");
    await expect(input).toHaveValue("ə̆ː");
    await expect(lemma).toHaveValue("šaq");
  });
}
