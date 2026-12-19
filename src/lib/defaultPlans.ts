export interface RepBaselinePlan {
  repId: string;
  fullName: string;
  arayTotalKg: number;
  araySubcategoriesKg: {
    varenka: number;
    vesovka: number;
    delikatesy: number;
    pk: number;
    sosiski_sardelki: number;
  };
  cheese: number;
  fish: number;
  other: number;
  totalPlan: number;
}

/**
 * Permanent December baseline sales plans (used across all reports, charts,
 * rankings, and analytics whenever no explicit user override is saved).
 * Note: Нестеренко Оксана already represents the merged route Нестеренко + Журба.
 */
export const DECEMBER_BASELINE_PLANS: ReadonlyArray<RepBaselinePlan> = [
  {
    repId: 'rep_gridunova_n',
    fullName: 'Гридунова Наталья Викторовна',
    arayTotalKg: 5080,
    araySubcategoriesKg: {
      varenka: 700,
      vesovka: 410,
      delikatesy: 220,
      pk: 2060,
      sosiski_sardelki: 1690,
    },
    cheese: 5236023,
    fish: 2750000,
    other: 900000,
    totalPlan: 8886023,
  },
  {
    repId: 'rep_lesechko_o',
    fullName: 'Лесечко Оксана',
    arayTotalKg: 3705,
    araySubcategoriesKg: {
      varenka: 455,
      vesovka: 490,
      delikatesy: 70,
      pk: 1575,
      sosiski_sardelki: 1115,
    },
    cheese: 3500000,
    fish: 2450000,
    other: 1100000,
    totalPlan: 7050000,
  },
  {
    repId: 'rep_koibagorova_g',
    fullName: 'Койбагорова Гульбану',
    arayTotalKg: 2530,
    araySubcategoriesKg: {
      varenka: 220,
      vesovka: 300,
      delikatesy: 150,
      pk: 1000,
      sosiski_sardelki: 860,
    },
    cheese: 3500000,
    fish: 2750000,
    other: 1366639,
    totalPlan: 7616639,
  },
  {
    repId: 'rep_makagonova_e',
    fullName: 'Макагонова Екатерина Сергеевна',
    arayTotalKg: 4132,
    araySubcategoriesKg: {
      varenka: 670,
      vesovka: 300,
      delikatesy: 140,
      pk: 1600,
      sosiski_sardelki: 1422,
    },
    cheese: 6200000,
    fish: 6390597,
    other: 1050000,
    totalPlan: 13640597,
  },
  {
    repId: 'rep_nesterenko_o',
    fullName: 'Нестеренко Оксана',
    arayTotalKg: 4318,
    araySubcategoriesKg: {
      varenka: 480,
      vesovka: 630,
      delikatesy: 240,
      pk: 1768,
      sosiski_sardelki: 1200,
    },
    cheese: 5500000,
    fish: 4750000,
    other: 1000000,
    totalPlan: 11250000,
  },
  {
    repId: 'rep_shomanova_z',
    fullName: 'Шоманова Жадыра Бердибеккызы',
    arayTotalKg: 4235,
    araySubcategoriesKg: {
      varenka: 390,
      vesovka: 600,
      delikatesy: 165,
      pk: 1700,
      sosiski_sardelki: 1380,
    },
    cheese: 4500000,
    fish: 2650000,
    other: 900000,
    totalPlan: 8050000,
  },
];

const BASELINE_PLAN_BY_KEY = new Map<string, number>();

for (const entry of DECEMBER_BASELINE_PLANS) {
  // Rep total plan (money)
  BASELINE_PLAN_BY_KEY.set(entry.repId, entry.totalPlan);

  // Category plans
  BASELINE_PLAN_BY_KEY.set(`${entry.repId}__cat_aray`, entry.arayTotalKg);
  BASELINE_PLAN_BY_KEY.set(`${entry.repId}__cat_cheese`, entry.cheese);
  BASELINE_PLAN_BY_KEY.set(`${entry.repId}__cat_fish`, entry.fish);
  BASELINE_PLAN_BY_KEY.set(`${entry.repId}__cat_other`, entry.other);

  // Aray subfolder plans (kg)
  BASELINE_PLAN_BY_KEY.set(
    `${entry.repId}__sub_aray_varenka`,
    entry.araySubcategoriesKg.varenka
  );
  BASELINE_PLAN_BY_KEY.set(
    `${entry.repId}__sub_aray_vesovka`,
    entry.araySubcategoriesKg.vesovka
  );
  BASELINE_PLAN_BY_KEY.set(
    `${entry.repId}__sub_aray_delikatesy`,
    entry.araySubcategoriesKg.delikatesy
  );
  BASELINE_PLAN_BY_KEY.set(`${entry.repId}__sub_aray_pk`, entry.araySubcategoriesKg.pk);
  BASELINE_PLAN_BY_KEY.set(
    `${entry.repId}__sub_aray_sosiski_sardelki`,
    entry.araySubcategoriesKg.sosiski_sardelki
  );
}

// Department totals (used as fallback when querying dept__cat_*)
BASELINE_PLAN_BY_KEY.set(
  'dept__cat_aray',
  DECEMBER_BASELINE_PLANS.reduce((acc, r) => acc + r.arayTotalKg, 0)
);
BASELINE_PLAN_BY_KEY.set(
  'dept__cat_cheese',
  DECEMBER_BASELINE_PLANS.reduce((acc, r) => acc + r.cheese, 0)
);
BASELINE_PLAN_BY_KEY.set(
  'dept__cat_fish',
  DECEMBER_BASELINE_PLANS.reduce((acc, r) => acc + r.fish, 0)
);
BASELINE_PLAN_BY_KEY.set(
  'dept__cat_other',
  DECEMBER_BASELINE_PLANS.reduce((acc, r) => acc + r.other, 0)
);

export function getBaselinePlanForRepKey(repKey: string): number {
  return BASELINE_PLAN_BY_KEY.get(repKey) ?? 0;
}

export function getRepBaselineTotalPlan(repId: string): number {
  return BASELINE_PLAN_BY_KEY.get(repId) ?? 0;
}
