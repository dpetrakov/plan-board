

import type { PlanProjection, PlanWave } from "../model";

export function attentionWave(plan: Pick<PlanProjection, "waves">): PlanWave | undefined {
  for (const status of ["ждёт отсечки", "требует внимания", "заблокирована", "в работе"]) {
    const wave = plan.waves.find((item) => item.status === status);
    if (wave) return wave;
  }
  return undefined;
}
