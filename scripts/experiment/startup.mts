import type { Experiment } from "./context.mts";
// Cold = fresh browser context, warm = second navigation in the same one.
// Each pair has a fresh Node process. OS pages and Node's compile cache may
// already be warm. The ready mark is made on the page, not by runner polling.
export default async function startup({ app, page, go, settle, emit }: Experiment) {
  await page.addInitScript(() => {
    performance.setResourceTimingBufferSize(2000);
    const ready = () => {
      const row = document.querySelector("#entryList .entry-card");
      const button = document.querySelector<HTMLButtonElement>("#editEntryButton");
      if (button && !button.disabled && row?.getClientRects().length) {
        const { x, y, width, height } = button.getBoundingClientRect();
        const target = document.elementFromPoint(x + width / 2, y + height / 2);
        if (width && height && button.contains(target) && !button.closest("[inert]")) {
          performance.mark("first-entry-editable");
          return;
        }
      }
      requestAnimationFrame(ready);
    };
    requestAnimationFrame(ready);
  });

  for (const action of ["cold", "warm"]) {
    await go();
    await page.waitForFunction(() => performance.getEntriesByName("first-entry-editable").length);
    await page.locator("#editEntryButton").click({ trial: true });
    await settle(page);
    const timings = await page.evaluate(() => {
      const ready = performance.getEntriesByName("first-entry-editable")[0].startTime;
      const resources = [...performance.getEntriesByType("navigation"), ...performance.getEntriesByType("resource")]
        .filter((entry): entry is PerformanceResourceTiming => entry instanceof PerformanceResourceTiming);
      const categories: Record<string, { count: number; body: number; transfer: number }> = {};
      const api = [];
      for (const { name, startTime, responseEnd, encodedBodySize, transferSize } of resources) {
        const path = new URL(name).pathname;
        const key = path.includes("/api/") ? "api" : path === "/" ? "html"
          : /\.(?:js|m?ts)$/.test(path) ? "scripts" : path.endsWith(".css") ? "css"
          : /\.(?:ttf|woff2?)$/.test(path) ? "fonts" : /\.(?:jpe?g|png|svg)$/.test(path) ? "images" : "other";
        if (key === "api") api.push({
          path: path.replace(/\/dictionaries\/[^/]+/, "/dictionaries/:id").replace(/\/(entries|entry-relations)\/[^/]+$/, "/$1/:entry"),
          start: Math.round(startTime), end: Math.round(responseEnd),
        });
        const group = categories[key] ??= { count: 0, body: 0, transfer: 0 };
        group.count++;
        group.body += encodedBodySize;
        group.transfer += transferSize;
      }
      return {
        ms: Math.round(ready), requests: resources.length,
        byReady: resources.filter(r => r.startTime <= ready).length,
        onWire: resources.filter(r => r.transferSize > 0).length,
        chunks: resources.filter(r => new URL(r.name).pathname.startsWith("/client/"))
          .map(({ name, encodedBodySize, transferSize }) => ({
            path: new URL(name).pathname, body: encodedBodySize, transfer: transferSize,
          })),
        totalBody: resources.reduce((sum, r) => sum + r.encodedBodySize, 0),
        transfer: resources.reduce((sum, r) => sum + r.transferSize, 0),
        categories, api, cards: document.querySelectorAll("#entryList .entry-card").length,
        nodes: document.querySelectorAll("*").length, fonts: document.fonts.status,
      };
    });
    emit({ action, ...timings, ...(action === "cold" && {
      nodeMs: Math.round(app.timings.listen), generateMs: Math.round(app.timings.generate), cacheWarning: app.cacheWarning,
    }) });
  }
}
