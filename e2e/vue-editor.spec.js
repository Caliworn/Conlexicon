const { test, expect } = require("./support/fixtures");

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
