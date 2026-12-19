import type { SaleRecord, SalesPlan } from '../types/crm';
import { getBaselinePlanForRepKey } from './defaultPlans';
import { normalizeText } from './format';
import {
  computeForecastMetrics,
  type ForecastTone,
  getWorkdayCalendar,
  type WorkdayCalendar,
} from './workdays';

export type MainCategoryKey = 'aray' | 'cheese' | 'fish' | 'other' | 'russia';

export interface SubcategoryDef {
  key: string;
  label: string;
  keywords: ReadonlyArray<string>;
}

// Display order matches December baseline plans (+ Шашлыки kept distinct from Прочее/Шашлыки)
export const ARAY_SUBCATEGORIES: ReadonlyArray<SubcategoryDef> = [
  {
    key: 'varenka',
    label: 'Вареная колбаса',
    keywords: ['варен', 'докторск', 'молочн', 'любительск', 'столичн', 'русск'],
  },
  {
    key: 'vesovka',
    label: 'Весовая колбаса',
    keywords: ['весов'],
  },
  {
    key: 'delikatesy',
    label: 'Деликатесы',
    keywords: ['деликатес', 'карбонад', 'балык', 'буженин', 'окорок', 'грудинк', 'шейк', 'рулет', 'ветчин', 'копченост'],
  },
  {
    key: 'pk',
    label: 'ПК',
    keywords: ['п/к', 'в/к', 'полукопч', 'варено-копч', 'сервелат', 'салями', 'краковск'],
  },
  {
    key: 'sosiski_sardelki',
    label: 'Сосиски/сардельки',
    keywords: ['сосиск', 'сардельк', 'шпикачк'],
  },
  {
    key: 'shashlyki',
    label: 'Шашлыки',
    keywords: ['шашлык', 'купат', 'гриль', 'для жарки'],
  },
];

// Classification priority checks delikatesy -> pk (incl. word-bounded "пк") -> varenka -> vesovka -> sosiski_sardelki -> shashlyki
function matchAraySubcategory(text: string): SubcategoryDef | null {
  const delikatesy = ARAY_SUBCATEGORIES.find((s) => s.key === 'delikatesy')!;
  if (delikatesy.keywords.some((kw) => text.includes(kw))) return delikatesy;

  const pk = ARAY_SUBCATEGORIES.find((s) => s.key === 'pk')!;
  if (
    pk.keywords.some((kw) => text.includes(kw)) ||
    /(?:^|[^а-яёa-z])(пк|п\.к\.?|в\.к\.?)(?=$|[^а-яёa-z])/i.test(text)
  ) {
    return pk;
  }

  const varenka = ARAY_SUBCATEGORIES.find((s) => s.key === 'varenka')!;
  if (varenka.keywords.some((kw) => text.includes(kw))) return varenka;

  const vesovka = ARAY_SUBCATEGORIES.find((s) => s.key === 'vesovka')!;
  if (vesovka.keywords.some((kw) => text.includes(kw))) return vesovka;

  const sosiski = ARAY_SUBCATEGORIES.find((s) => s.key === 'sosiski_sardelki')!;
  if (sosiski.keywords.some((kw) => text.includes(kw))) return sosiski;

  const shashlyki = ARAY_SUBCATEGORIES.find((s) => s.key === 'shashlyki')!;
  if (shashlyki.keywords.some((kw) => text.includes(kw))) return shashlyki;

  return null;
}

export const OTHER_SUBCATEGORIES: ReadonlyArray<SubcategoryDef> = [
  {
    key: 'horeca',
    label: 'HORECA',
    keywords: ['horeca', 'хорека', 'ho.re.ca', 'общепит', 'фастфуд'],
  },
  {
    key: 'shashlyki',
    label: 'Шашлыки',
    keywords: ['шашлык', 'купат', 'гриль', 'для жарки'],
  },
  {
    key: 'maslo',
    label: 'Масло',
    keywords: ['масло', 'спред', 'маргарин'],
  },
  {
    key: 'indeyka',
    label: 'Индейка',
    keywords: ['индейк', 'индюш'],
  },
  {
    key: 'govyadina',
    label: 'Говядина',
    keywords: ['говядин', 'телятин'],
  },
];

export const MAIN_CATEGORY_META: Record<
  MainCategoryKey,
  { label: string; planUnit: 'kg' | 'money'; description: string }
> = {
  aray: {
    label: 'Арай',
    planUnit: 'kg',
    description:
      'Включая «Арай Акция» · план только в кг (продажи в тенге информационно, не входят в денежный план)',
  },
  cheese: {
    label: 'Сыр',
    planUnit: 'money',
    description: 'Входит в расчёт общего денежного плана (Сыр + Рыба + Прочее)',
  },
  fish: {
    label: 'Рыба',
    planUnit: 'money',
    description: 'Входит в расчёт общего денежного плана (Сыр + Рыба + Прочее)',
  },
  other: {
    label: 'Прочее',
    planUnit: 'money',
    description:
      'HORECA, Шашлыки, Масло, Индейка, Говядина · входит в общий денежный план',
  },
  russia: {
    label: 'Россия',
    planUnit: 'money',
    description:
      'Остальные продажи · учитываются только в общей выручке, не входят в денежный план (Сыр + Рыба + Прочее)',
  },
};

export const MAIN_CATEGORY_ORDER: ReadonlyArray<MainCategoryKey> = [
  'aray',
  'cheese',
  'fish',
  'other',
  'russia',
];

export function isArayFolder(raw: string): boolean {
  const norm = normalizeText(raw);
  return /(?:^|[^а-яёa-z])арай(?:$|[^а-яёa-z])/i.test(norm);
}

export function isArayPromoFolder(raw: string): boolean {
  const norm = normalizeText(raw);
  return isArayFolder(norm) && norm.includes('акци');
}

export function isTopCategoryFolder(raw: string): MainCategoryKey | null {
  const norm = normalizeText(raw);
  if (!norm) return null;
  if (isArayFolder(norm)) return 'aray';
  if (/(?:^|[^а-яёa-z])(сыр|сыры)(?:$|[^а-яёa-z])/i.test(norm)) return 'cheese';
  if (/(?:^|[^а-яёa-z])рыб[а-яё]*(?:$|[^а-яёa-z])/i.test(norm)) return 'fish';
  if (/(?:^|[^а-яёa-z])проч(ее|ие|ий|ая)(?:$|[^а-яёa-z])/i.test(norm)) return 'other';
  if (/(?:^|[^а-яёa-z])росси[яийюе]?(?:$|[^а-яёa-z])/i.test(norm)) return 'russia';
  return null;
}

export function classifySaleCategory(
  productGroup: string,
  clientName = ''
): { category: MainCategoryKey; subKey: string; subLabel: string; isArayPromo: boolean } {
  const rawPath = `${productGroup || ''} ${clientName || ''}`;
  const normGroup = normalizeText(productGroup || '');
  const segments = normGroup.split('/').map((s) => s.trim()).filter(Boolean);
  const firstSeg = segments[0] || normGroup;
  const subText = segments.length > 1 ? segments.slice(1).join(' ') : normGroup;

  // 1) Check explicit Арай / Арай Акция path or keyword
  if (isArayFolder(normGroup) || isArayFolder(firstSeg)) {
    const isPromo = isArayPromoFolder(normGroup);
    const matchedSub = matchAraySubcategory(subText) || matchAraySubcategory(normGroup);
    if (matchedSub) {
      return {
        category: 'aray',
        subKey: matchedSub.key,
        subLabel: matchedSub.label,
        isArayPromo: isPromo,
      };
    }
    // Check if an Aray row is uncategorized subfolder
    return {
      category: 'aray',
      subKey: 'other_aray',
      subLabel: 'Прочий Арай',
      isArayPromo: isPromo,
    };
  }

  // 2) Check explicit Сыр
  if (
    firstSeg.includes('сыр') ||
    /(?:^|[^а-яёa-z])(сыр|сыры|брынз|чечил|моцарелл|гауда|эдам|пармезан|маасдам|тильзитер|сулугуни)/i.test(
      normGroup
    )
  ) {
    return { category: 'cheese', subKey: 'cheese', subLabel: 'Сыр', isArayPromo: false };
  }

  // 3) Check explicit Рыба
  if (
    firstSeg.includes('рыб') ||
    /(?:^|[^а-яёa-z])(рыб|сельдь|селедк|скумбри|форель|семг|лосос|кета|горбуш|минтай|треск|камбал|мойв|кильк|ставрид|икра|креветк|кальмар|морепродукт|вобл|лещ|тарань)/i.test(
      normGroup
    )
  ) {
    return { category: 'fish', subKey: 'fish', subLabel: 'Рыба', isArayPromo: false };
  }

  // 4) Check explicit Прочее subfolders
  for (const sub of OTHER_SUBCATEGORIES) {
    if (sub.keywords.some((kw) => normGroup.includes(kw) || normalizeText(rawPath).includes(kw))) {
      return { category: 'other', subKey: sub.key, subLabel: sub.label, isArayPromo: false };
    }
  }

  // 5) Check if item matches Aray-specific sausage subfolder without folder prefix
  const unprefixedAraySub = matchAraySubcategory(normGroup);
  if (unprefixedAraySub && unprefixedAraySub.key !== 'shashlyki') {
    return {
      category: 'aray',
      subKey: unprefixedAraySub.key,
      subLabel: unprefixedAraySub.label,
      isArayPromo: false,
    };
  }

  // 6) Check explicit Россия folder
  if (firstSeg.includes('росси') || /(?:^|[^а-яёa-z])росси[яийюе]?(?:$|[^а-яёa-z])/i.test(normGroup)) {
    return { category: 'russia', subKey: 'russia', subLabel: 'Россия', isArayPromo: false };
  }

  // All remaining sales not matching any listed position go to Россия (measured in money)
  return { category: 'russia', subKey: 'russia', subLabel: 'Россия', isArayPromo: false };
}

// Structured plan IDs stored cleanly inside existing /users/{uid}/plans/{planId} collection
export function makeCategoryPlanRepKey(repId: string, category: MainCategoryKey): string {
  return `${repId}__cat_${category}`;
}

export function makeSubcategoryPlanRepKey(
  repId: string,
  category: MainCategoryKey,
  subKey: string
): string {
  return `${repId}__sub_${category}_${subKey}`;
}

export function makeDeptCategoryPlanRepKey(category: MainCategoryKey): string {
  return `dept__cat_${category}`;
}

export interface SubcategoryBreakdown {
  key: string;
  label: string;
  sales: number;
  kg: number;
  plan: number; // kg for Арай, money for Прочее
  planPct: number;
  deviation: number; // fact - plan (kg for Арай, money for Прочее)
  deviationPct: number; // planPct - 100
  shareInParentPct: number;
  planKey: string;
  forecast: number;
  forecastPct: number;
  dailyPlan: number;
  planDone: boolean;
  forecastTone: ForecastTone;
}

export interface CategoryBreakdown {
  key: MainCategoryKey;
  label: string;
  planUnit: 'kg' | 'money';
  sales: number;
  kg: number;
  plan: number; // kg for Арай, money for Сыр/Рыба/Прочее/Россия
  planPct: number;
  deviation: number; // fact - plan (kg for Арай, money for others)
  deviationPct: number; // planPct - 100
  shareInTotalPct: number;
  arayPromoSales: number;
  arayPromoKg: number;
  subcategories: SubcategoryBreakdown[];
  planKey: string;
  forecast: number;
  forecastPct: number;
  dailyPlan: number;
  planDone: boolean;
  forecastTone: ForecastTone;
}

export interface RepCategoryMatrix {
  repId: string;
  fullName: string;
  totalSales: number; // Общая выручка ТП (все группы, информационно)
  totalKg: number;
  totalPlan: number; // Денежный план (Сыр + Рыба + Прочее)
  moneyFact: number; // Денежный факт (Сыр + Рыба + Прочее, без Арай и Арай Акция)
  moneyPlanPct: number;
  moneyDeviation: number;
  moneyDeviationPct: number;
  moneyForecast: number;
  moneyForecastPct: number;
  moneyDailyPlan: number;
  moneyPlanDone: boolean;
  moneyForecastTone: ForecastTone;
  arayFactKg: number;
  arayPlanKg: number;
  arayPlanPct: number;
  arayDeviationKg: number;
  arayForecastKg: number;
  arayForecastPct: number;
  arayDailyPlanKg: number;
  arayPlanDone: boolean;
  arayForecastTone: ForecastTone;
  araySalesMoney: number; // Продажи Арай в тенге (информационно)
  categories: Record<MainCategoryKey, CategoryBreakdown>;
}

function getPlanValue(plans: SalesPlan[], repKey: string, period: string): number {
  const found = plans.find((p) => p.repId === repKey && p.period === period);
  if (found && found.amount > 0) return found.amount;
  return getBaselinePlanForRepKey(repKey);
}

export function buildCategoryBreakdownForSales(params: {
  sales: SaleRecord[];
  plans: SalesPlan[];
  period: string;
  scopeRepId?: string; // undefined = department total across all reps
  repIdsForDeptPlans?: string[];
  totalRefSales: number;
  workdays?: WorkdayCalendar;
}): Record<MainCategoryKey, CategoryBreakdown> {
  const { sales, plans, period, scopeRepId, repIdsForDeptPlans = [], totalRefSales } = params;
  const calendar = params.workdays ?? getWorkdayCalendar(period);

  const catSales: Record<MainCategoryKey, number> = {
    aray: 0,
    cheese: 0,
    fish: 0,
    other: 0,
    russia: 0,
  };
  const catKg: Record<MainCategoryKey, number> = {
    aray: 0,
    cheese: 0,
    fish: 0,
    other: 0,
    russia: 0,
  };
  let arayPromoSales = 0;
  let arayPromoKg = 0;

  const subBuckets: Record<MainCategoryKey, Map<string, { label: string; sales: number; kg: number }>> = {
    aray: new Map(),
    cheese: new Map(),
    fish: new Map(),
    other: new Map(),
    russia: new Map(),
  };

  // Pre-seed required subfolders so they are always visible even at 0
  ARAY_SUBCATEGORIES.forEach((s) =>
    subBuckets.aray.set(s.key, { label: s.label, sales: 0, kg: 0 })
  );
  OTHER_SUBCATEGORIES.forEach((s) =>
    subBuckets.other.set(s.key, { label: s.label, sales: 0, kg: 0 })
  );

  for (const s of sales) {
    const cls = classifySaleCategory(s.productGroup, s.clientName);
    catSales[cls.category] += s.amount;
    catKg[cls.category] += s.quantity;
    if (cls.category === 'aray' && cls.isArayPromo) {
      arayPromoSales += s.amount;
      arayPromoKg += s.quantity;
    }

    const bucket = subBuckets[cls.category];
    const prev = bucket.get(cls.subKey) || { label: cls.subLabel, sales: 0, kg: 0 };
    prev.sales += s.amount;
    prev.kg += s.quantity;
    bucket.set(cls.subKey, prev);
  }

  const resolvePlan = (cat: MainCategoryKey, subKey?: string): number => {
    if (scopeRepId) {
      if (subKey) {
        return getPlanValue(plans, makeSubcategoryPlanRepKey(scopeRepId, cat, subKey), period);
      }
      return getPlanValue(plans, makeCategoryPlanRepKey(scopeRepId, cat), period);
    }
    // Department level: sum across active reps (fallback to explicit dept plan key if no rep plans)
    let sum = 0;
    for (const rid of repIdsForDeptPlans) {
      const k = subKey
        ? makeSubcategoryPlanRepKey(rid, cat, subKey)
        : makeCategoryPlanRepKey(rid, cat);
      sum += getPlanValue(plans, k, period);
    }
    if (sum === 0 && !subKey) {
      sum = getPlanValue(plans, makeDeptCategoryPlanRepKey(cat), period);
    }
    return sum;
  };

  const buildCategory = (cat: MainCategoryKey): CategoryBreakdown => {
    const meta = MAIN_CATEGORY_META[cat];
    const salesVal = catSales[cat];
    const kgVal = catKg[cat];
    const parentRef = salesVal;

    const subDefsOrder: string[] =
      cat === 'aray'
        ? [...ARAY_SUBCATEGORIES.map((s) => s.key), 'other_aray']
        : cat === 'other'
        ? [...OTHER_SUBCATEGORIES.map((s) => s.key)]
        : [];

    const subcategories: SubcategoryBreakdown[] = [];
    const seen = new Set<string>();

    const pushSub = (key: string) => {
      const bucket = subBuckets[cat].get(key);
      if (!bucket) return;
      if (key === 'other_aray' && bucket.sales === 0 && bucket.kg === 0) {
        return;
      }
      seen.add(key);
      const subPlan = resolvePlan(cat, key);
      const factForPlan = cat === 'aray' ? bucket.kg : bucket.sales;
      const planPct = subPlan > 0 ? (factForPlan / subPlan) * 100 : 0;
      const subFc = computeForecastMetrics(factForPlan, subPlan, calendar);
      subcategories.push({
        key,
        label: bucket.label,
        sales: bucket.sales,
        kg: bucket.kg,
        plan: subPlan,
        planPct,
        deviation: subPlan > 0 ? factForPlan - subPlan : 0,
        deviationPct: subPlan > 0 ? planPct - 100 : 0,
        shareInParentPct: parentRef > 0 ? (bucket.sales / parentRef) * 100 : 0,
        planKey: scopeRepId ? makeSubcategoryPlanRepKey(scopeRepId, cat, key) : '',
        forecast: subFc.forecast,
        forecastPct: subFc.forecastPct,
        dailyPlan: subFc.dailyPlan,
        planDone: subFc.planDone,
        forecastTone: subFc.forecastTone,
      });
    };

    subDefsOrder.forEach(pushSub);
    subBuckets[cat].forEach((_, k) => {
      if (!seen.has(k)) pushSub(k);
    });

    const explicitCatPlan = resolvePlan(cat);
    const sumSubPlans = subcategories.reduce((acc, s) => acc + s.plan, 0);
    const effectivePlan = explicitCatPlan > 0 ? explicitCatPlan : sumSubPlans;
    const factForPlan = cat === 'aray' ? kgVal : salesVal;
    const catPlanPct = effectivePlan > 0 ? (factForPlan / effectivePlan) * 100 : 0;
    const catFc = computeForecastMetrics(factForPlan, effectivePlan, calendar);

    return {
      key: cat,
      label: meta.label,
      planUnit: meta.planUnit,
      sales: salesVal,
      kg: kgVal,
      plan: effectivePlan,
      planPct: catPlanPct,
      deviation: effectivePlan > 0 ? factForPlan - effectivePlan : 0,
      deviationPct: effectivePlan > 0 ? catPlanPct - 100 : 0,
      shareInTotalPct: totalRefSales > 0 ? (salesVal / totalRefSales) * 100 : 0,
      arayPromoSales: cat === 'aray' ? arayPromoSales : 0,
      arayPromoKg: cat === 'aray' ? arayPromoKg : 0,
      subcategories,
      planKey: scopeRepId
        ? makeCategoryPlanRepKey(scopeRepId, cat)
        : makeDeptCategoryPlanRepKey(cat),
      forecast: catFc.forecast,
      forecastPct: catFc.forecastPct,
      dailyPlan: catFc.dailyPlan,
      planDone: catFc.planDone,
      forecastTone: catFc.forecastTone,
    };
  };

  return {
    aray: buildCategory('aray'),
    cheese: buildCategory('cheese'),
    fish: buildCategory('fish'),
    other: buildCategory('other'),
    russia: buildCategory('russia'),
  };
}
