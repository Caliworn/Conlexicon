import type { Experiment } from "./context.mts";
// Distinguish a working helper from a clean diagnostics report. Retain the
// actual checks and contrast readings even when both builds show warnings.
import { expect } from "@playwright/test";

export default async function gallery({ page, app, emit }: Experiment) {
  await page.goto(new URL("control-gallery.html", app.url).href);
  await expect(page.locator("#cgStatus")).toContainText(/已复制 [1-9]\d* 条/);
  await page.locator("#cgRunCheck").click();
  const report = page.locator("#cgReport");
  await expect(report).toContainText("已检查 6 种皮肤与主题组合", { timeout: 30000 });
  await expect(page.locator("#cgError")).toBeHidden();
  const checks = await report.evaluate(node => ({
    summary: node.querySelector(".cg-summary")!.textContent,
    failures: node.querySelectorAll('[data-level="fail"]').length,
    warnings: node.querySelectorAll('[data-level="warn"]').length,
    rows: [...node.querySelectorAll<HTMLTableRowElement>("tbody tr")].map(row => [...row.cells].map(cell => cell.textContent)),
  }));
  expect(checks.failures + checks.warnings).toBe(checks.rows.length);
  emit({ action: "diagnostics", ...checks });
}
