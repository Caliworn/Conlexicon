import { createConfigSave } from "../../../app/workspace/config-save.ts";
import { prepareFunctionsSave, prepareSettingsSave } from "../../../app/workspace/config-api.ts";
import type { SettingsSaveResponse } from "../../../lib/api-contract.mts";
import type { Morphology } from "../../../lib/morphology-model.mts";

type SettingsForm = Parameters<typeof createConfigSave<SettingsSaveResponse>>[0];

export async function checkConfigForm(form: SettingsForm, saved: SettingsSaveResponse, morphology: Morphology) {
  const session = createConfigSave<SettingsSaveResponse>({
    ...form, prepare: (signal) => prepareSettingsSave(saved.id, saved.settings, signal),
  });
  const result: boolean = await session.submit({ quiet: true });
  const { unlock, ...incomplete } = form;
  // @ts-expect-error A failed save must be able to unlock the form.
  createConfigSave(incomplete);
  // @ts-expect-error A morphology write cannot be applied as a settings receipt.
  form.prepare = (signal) => prepareFunctionsSave(saved.id, morphology, signal);
  // @ts-expect-error A snapshot must be ready before locking can trigger blur.
  form.prepare = async (signal) => prepareSettingsSave(saved.id, saved.settings, signal);
  // @ts-expect-error The caller cannot declare a pending save confirmed.
  session.unconfirmed = false;
  // @ts-expect-error A leave attempt cannot bypass the pending operation with a discard.
  await session.leave("discard");
  return result;
}
