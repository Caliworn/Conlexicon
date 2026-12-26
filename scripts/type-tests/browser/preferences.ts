import { request } from "../../../app/core/api.ts";

export async function preferenceBoundary() {
  const saved = await request("PUT /api/preferences", { params: {}, body: { uiDensity: "auto", uiLanguage: "zh" } });
  // @ts-expect-error CSS names cannot be saved as skin IDs.
  await request("PUT /api/preferences", { params: {}, body: { uiSkin: "classic.css" } });
  // @ts-expect-error Per-dictionary settings are independent of global preferences.
  await request("PUT /api/preferences", { params: {}, body: { settings: {} } });
  // @ts-expect-error The saved preference does not return the dictionary index.
  return saved.dictionaries;
}
