// Cover actual narrow navigation. Covering a form must never make it
// clean, even during beforeunload or a click on the already active tab.
import type { ApiResponse } from "../lib/api-contract.mts";
import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { boxOf, api, exitPrompt, holdRequests, openView } from "./support/app.ts";

type Workspace = ApiResponse<"GET /api/dictionaries/:id">;

const forms = [
  {
    page: "settings", field: "#searchHighlightInput", path: /\/settings$/,
    change: (field: Locator) => field.uncheck(), value: (field: Locator) => field.isChecked(), changed: false,
    read: (data: Workspace) => data.settings.searchHighlight, saved: false,
  },
  {
    page: "ipa", field: "#ipaDefaultStressInput", path: /\/settings\/ipa$/,
    change: (field: Locator) => field.fill("3"), value: (field: Locator) => field.inputValue(), changed: "3",
    read: (data: Workspace) => data.settings.ipa?.defaultStress, saved: 3,
  },
  {
    page: "morphology-functions", field: "#morphologyLeftVObjectsInput", path: /\/morphology$/,
    change: (field: Locator) => field.fill("a,e"), value: (field: Locator) => field.inputValue(), changed: "a,e",
    read: (data: Workspace) => data.morphology.functions.leftV, saved: ["a", "e"],
  },
];

async function drawer(page: Page) {
  const panel = page.locator("#appNav");
  if (!(await panel.isVisible())) await page.locator("#mobileNavButton").click();
  await expect(panel).toBeVisible();
}

for (const [view, selector, invalid, correction, width, language] of [
  ["ipa", "#ipaDefaultStressInput", "x", "2", 375, "zh"],
  ["manager", "#dictionaryNameInput", "", "Updated name", 320, "en"],
] as const) {
  test("invalid " + view + " draft regains focus on save from the drawer", async ({ page, app }) => {
    if (language === "en") {
      await page.locator("#languageToggleButton").click();
      await expect(page.locator("html")).toHaveAttribute("lang", language);
    }
    await openView(page, view);
    const field = page.locator(selector);
    await field.fill(invalid);
    await page.setViewportSize({ width, height: 610 });
    await drawer(page);
    const prompt = page.locator("#confirmDialog");
    await openView(page, "tags");
    await expect(prompt).toBeVisible();
    await page.keyboard.press("Control+s");
    await expect(prompt).toBeHidden();
    await expect(page.locator("#appNav")).toBeHidden();
    await expect(field).toBeFocused();
    await expect(field).toBeInViewport();
    const box = await boxOf(field);
    const notice = await boxOf(page.locator("#toast"));
    expect(box.y + box.height).toBeLessThanOrEqual(notice.y);
    await expect(field).toHaveValue(invalid);
    expect(await exitPrompt(page)).toBe(true);
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText(correction);
    await expect(field).toHaveValue(correction);
    await drawer(page);
    await openView(page, "tags");
    await prompt.locator("#confirmAcceptButton").click();
    await expect(page.locator("#tagsView")).toBeVisible();
    expect(await exitPrompt(page)).toBe(false);
    const saved = await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`);
    expect(view === "ipa" ? String(saved.settings.ipa?.defaultStress) : saved.name).toBe(correction);
  });
}

for (const form of forms) {
  test("the navigation drawer protects the " + form.page + " draft until the confirmed write", async ({ page, app }) => {
    await openView(page, form.page);
    const field = page.locator(form.field);
    const stored = async () => form.read(await api(app, "GET", `/api/dictionaries/${app.dictionaryId}`));
    const previous = await stored();
    expect(previous).not.toEqual(form.saved);
    const writes = await holdRequests(page, "PUT", form.path);
    await form.change(field);
    expect(await exitPrompt(page)).toBe(true);
    await page.setViewportSize({ width: 375, height: 610 });
    await drawer(page);
    expect.soft(await exitPrompt(page), "beforeunload still protects the covered field").toBe(true);
    const prompt = page.locator("#confirmDialog");
    await openView(page, "tags");
    await expect(prompt).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(prompt).toBeHidden();
    expect(await form.value(field)).toEqual(form.changed);
    expect(await stored()).toEqual(previous);
    expect(writes.count()).toBe(0);
    // Choosing the current tab must not refill the form from disk either.
    await drawer(page);
    await openView(page, form.page);
    await expect(page.locator("#appNav")).toBeHidden();
    expect(await form.value(field)).toEqual(form.changed);
    await drawer(page);
    await openView(page, "tags");
    await prompt.getByRole("button", { name: "保存", exact: true }).click();
    await writes.reach(1);
    expect(await exitPrompt(page)).toBe(true);
    expect(await stored()).toEqual(previous);
    await writes.pass(0);
    await expect(page.locator("#tagsView")).toBeVisible();
    await expect(page.locator("#appNav")).toBeHidden();
    expect(writes.count()).toBe(1);
    expect(await stored()).toEqual(form.saved);
    expect(await exitPrompt(page)).toBe(false);
  });
}
