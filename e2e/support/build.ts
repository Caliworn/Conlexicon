import { requireCurrentBuild } from "../../scripts/build-inputs.mts";

// Direct Playwright runs must also use this checkout's current product.
// Hash inputs once per suite boundary, never rebuild for individual cases.
export default async function checkBuild() {
  const source = await requireCurrentBuild();
  return async () => {
    if (await requireCurrentBuild() !== source) throw new Error("Build changed during browser checks.");
  };
}
