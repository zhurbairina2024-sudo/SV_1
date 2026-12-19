import type {
  ClientRecord,
  ReceivableRecord,
  SaleRecord,
  SalesPlan,
  SalesRep,
} from '../types/crm';
import {
  type CategoryBreakdown,
  type MainCategoryKey,
  MAIN_CATEGORY_ORDER,
  type RepCategoryMatrix,
  buildCategoryBreakdownForSales,
  classifySaleCategory,
} from './categories';
import { getRepBaselineTotalPlan } from './defaultPlans';
import { isExcludedRep, resolveCanonicalRep } from './excel';
import { getPreviousPeriod, normalizeText } from './format';
import {
  computeForecastMetrics,
  type ForecastTone,
  getWorkdayCalendar,
} from './workdays';

export const MONEY_PLAN_CATEGORIES: ReadonlyArray<MainCategoryKey> = ['cheese', 'fish', 'other'];

export interface RepSummary {
  repId: string;
  fullName: string;
  sales: number; // Общая выручка ТП (все группы, информационно)
  moneyFact: number; // Денежный факт (Сыр + Рыба + Прочее, без Арай и Арай Акция)
  plan: number; // Денежный план (Сыр + Рыба + Прочее)
  planPct: number; // Выполнение денежного плана (%)
  deviation: number; // moneyFact - plan
  deviationPct: number; // planPct - 100
  forecast: number;
  forecastPct: number;
  dailyPlan: number;
  planDone: boolean;
  forecastTone: ForecastTone;
  arayPlanKg: number; // План Арай (кг)
  arayFactKg: number; // Факт Арай (кг), вкл. Арай Акция
  arayPlanPct: number; // Выполнение плана Арай (кг, %)
  arayDeviationKg: number; // arayFactKg - arayPlanKg
  arayForecastKg: number;
  arayForecastPct: number;
  arayDailyPlanKg: number;
  arayPlanDone: boolean;
  arayForecastTone: ForecastTone;
  araySalesMoney: number; // Продажи Арай (тг, только информационно)
  debt: number;
  overdueDebt: number;
  activeClients: number;
  totalClients: number;
  clientsWithoutOrders: number;
  orderCount: number;
  quantity: number;
}

export interface GroupSummary {
  group: string;
  sales: number;
  quantity: number;
  sharePct: number;
  clientsCount: number;
}

export interface ClientSummary {
  clientName: string;
  repName: string;
  repId: string;
  sales: number;
  quantity: number;
  orderCount: number;
  lastDate: string;
  sharePct: number;
}

export interface MonthlyDynamicsPoint {
  period: string;
  sales: number; // Денежный факт (Сыр + Рыба + Прочее) для сравнения с планом
  totalRevenue: number; // Общая выручка отдела (информационно, все группы)
  plan: number; // Денежный план (Сыр + Рыба + Прочее)
  planPct: number;
  activeClients: number;
}

export interface ClientDeclineRow {
  clientName: string;
  repName: string;
  currentSales: number;
  previousSales: number;
  diffAmount: number;
  diffPct: number;
}

export interface LostClientRow {
  clientName: string;
  repName: string;
  previousSales: number;
  lastOrderDate: string;
}

export interface RepReceivableSummary {
  repId: string;
  fullName: string;
  totalDebt: number;
  clientsCount: number;
  invoicesCount: number;
  averageDebt: number;
  largestDebtorName: string;
  largestDebtorAmount: number;
  sharePct: number;
  topDebtors: Array<{ clientName: string; debtAmount: number; invoicesCount: number }>;
  rows: ReceivableRecord[];
}

export function buildRepReceivableSummaries(
  receivables: ReceivableRecord[],
  reps: SalesRep[]
): RepReceivableSummary[] {
  const cleanedReps = reps.filter((r) => !isExcludedRep(r.fullName));
  const excludedIds = new Set(reps.filter((r) => isExcludedRep(r.fullName)).map((r) => r.id));

  const validRows = receivables
    .filter((r) => !isExcludedRep(r.repName) && !excludedIds.has(r.repId))
    .map((r) => {
      const resolved = resolveCanonicalRep(r.repId, r.repName, cleanedReps);
      return resolved.repId === r.repId && resolved.repName === r.repName
        ? r
        : { ...r, repId: resolved.repId, repName: resolved.repName };
    })
    .filter((r) => !isExcludedRep(r.repName));

  const totalDeptDebt = validRows.reduce((acc, r) => acc + r.debtAmount, 0);
  const byRep = new Map<string, { fullName: string; rows: ReceivableRecord[] }>();

  cleanedReps.forEach((r) => {
    byRep.set(r.id, { fullName: r.fullName, rows: [] });
  });

  validRows.forEach((row) => {
    const entry = byRep.get(row.repId) || { fullName: row.repName || 'Не указан', rows: [] };
    entry.rows.push(row);
    byRep.set(row.repId, entry);
  });

  const summaries: RepReceivableSummary[] = [];
  byRep.forEach((entry, repId) => {
    const totalDebt = entry.rows.reduce((acc, r) => acc + r.debtAmount, 0);
    const clientTotals = new Map<string, { clientName: string; debtAmount: number; invoicesCount: number }>();
    entry.rows.forEach((r) => {
      const k = normalizeText(r.clientName);
      const prev = clientTotals.get(k);
      if (prev) {
        prev.debtAmount += r.debtAmount;
        prev.invoicesCount += 1;
      } else {
        clientTotals.set(k, {
          clientName: r.clientName,
          debtAmount: r.debtAmount,
          invoicesCount: 1,
        });
      }
    });
    const topDebtors = Array.from(clientTotals.values()).sort((a, b) => b.debtAmount - a.debtAmount);
    const clientsCount = topDebtors.length;
    const invoicesCount = entry.rows.length;
    const averageDebt = clientsCount > 0 ? totalDebt / clientsCount : 0;
    const largest = topDebtors[0];

    summaries.push({
      repId,
      fullName: entry.fullName,
      totalDebt,
      clientsCount,
      invoicesCount,
      averageDebt,
      largestDebtorName: largest?.clientName || '—',
      largestDebtorAmount: largest?.debtAmount || 0,
      sharePct: totalDeptDebt > 0 ? (totalDebt / totalDeptDebt) * 100 : 0,
      topDebtors: topDebtors.slice(0, 5),
      rows: entry.rows,
    });
  });

  return summaries.sort((a, b) => b.totalDebt - a.totalDebt || a.fullName.localeCompare(b.fullName, 'ru'));
}

export function getRepPlanForPeriod(
  rep: SalesRep,
  plans: SalesPlan[],
  period: string
): number {
  const exact = plans.find((p) => p.repId === rep.id && p.period === period);
  if (exact && exact.amount > 0) return exact.amount;
  if (rep.defaultPlan && rep.defaultPlan > 0) return rep.defaultPlan;
  return getRepBaselineTotalPlan(rep.id);
}

export function computePeriodMetrics(params: {
  period: string;
  reps: SalesRep[];
  plans: SalesPlan[];
  sales: SaleRecord[];
  receivables: ReceivableRecord[];
  clients: ClientRecord[];
  asOfDate?: string;
}) {
  const { period } = params;
  const workdays = getWorkdayCalendar(period, params.asOfDate);

  // Exclude removed reps (e.g., Ляпунова) completely from all calculations
  const excludedRepIds = new Set(
    params.reps.filter((r) => isExcludedRep(r.fullName)).map((r) => r.id)
  );
  const reps = params.reps.filter((r) => !isExcludedRep(r.fullName));
  const plans = params.plans.filter((p) => {
    if (isExcludedRep(p.repName)) return false;
    const baseRepId = p.repId.split('__')[0];
    if (excludedRepIds.has(p.repId) || excludedRepIds.has(baseRepId)) return false;
    return true;
  });

  // Apply route-transfer consolidation rules across ALL existing records retroactively
  const sales: SaleRecord[] = params.sales
    .filter((s) => !isExcludedRep(s.repName) && !excludedRepIds.has(s.repId))
    .map((s) => {
      const resolved = resolveCanonicalRep(s.repId, s.repName, reps);
      return resolved.repId === s.repId && resolved.repName === s.repName
        ? s
        : { ...s, repId: resolved.repId, repName: resolved.repName };
    })
    .filter((s) => !isExcludedRep(s.repName));

  const receivables: ReceivableRecord[] = params.receivables
    .filter((r) => !isExcludedRep(r.repName) && !excludedRepIds.has(r.repId))
    .map((r) => {
      const resolved = resolveCanonicalRep(r.repId, r.repName, reps);
      return resolved.repId === r.repId && resolved.repName === r.repName
        ? r
        : { ...r, repId: resolved.repId, repName: resolved.repName };
    })
    .filter((r) => !isExcludedRep(r.repName));

  const clients: ClientRecord[] = params.clients
    .filter((c) => !isExcludedRep(c.repName) && !excludedRepIds.has(c.repId))
    .map((c) => {
      const resolved = resolveCanonicalRep(c.repId, c.repName, reps);
      return resolved.repId === c.repId && resolved.repName === c.repName
        ? c
        : { ...c, repId: resolved.repId, repName: resolved.repName };
    })
    .filter((c) => !isExcludedRep(c.repName));

  const periodSales = sales.filter((s) => s.period === period);
  const periodReceivables = receivables.filter((r) => r.period === period);

  const totalSales = periodSales.reduce((acc, s) => acc + s.amount, 0);
  const totalDebt = periodReceivables.reduce((acc, r) => acc + r.debtAmount, 0);
  const totalOverdueDebt = periodReceivables
    .filter((r) => r.overdueDays > 0)
    .reduce((acc, r) => acc + r.debtAmount, 0);

  // Known clients by normalized name
  const knownClientKeys = new Set<string>();
  clients.forEach((c) => knownClientKeys.add(normalizeText(c.name)));

  const activeClientKeys = new Set<string>();
  periodSales.forEach((s) => {
    if (s.amount > 0) activeClientKeys.add(normalizeText(s.clientName));
  });

  // Clients without orders: clients in directory that had zero positive sales in selected period
  let clientsWithoutOrders = 0;
  knownClientKeys.forEach((k) => {
    if (!activeClientKeys.has(k)) clientsWithoutOrders++;
  });

  // Rep summaries (include all configured active reps)
  const repMap = new Map<string, RepSummary>();
  reps.forEach((r) => {
    const plan = getRepPlanForPeriod(r, plans, period);
    repMap.set(r.id, {
      repId: r.id,
      fullName: r.fullName,
      sales: 0,
      moneyFact: 0,
      plan,
      planPct: 0,
      deviation: 0,
      deviationPct: 0,
      forecast: 0,
      forecastPct: 0,
      dailyPlan: 0,
      planDone: false,
      forecastTone: 'none',
      arayPlanKg: 0,
      arayFactKg: 0,
      arayPlanPct: 0,
      arayDeviationKg: 0,
      arayForecastKg: 0,
      arayForecastPct: 0,
      arayDailyPlanKg: 0,
      arayPlanDone: false,
      arayForecastTone: 'none',
      araySalesMoney: 0,
      debt: 0,
      overdueDebt: 0,
      activeClients: 0,
      totalClients: 0,
      clientsWithoutOrders: 0,
      orderCount: 0,
      quantity: 0,
    });
  });

  const repActiveClients = new Map<string, Set<string>>();
  const repAllClients = new Map<string, Set<string>>();

  const ensureRepEntry = (repId: string, repName: string): RepSummary => {
    let entry = repMap.get(repId);
    if (!entry) {
      entry = {
        repId,
        fullName: repName || 'Не указан',
        sales: 0,
        moneyFact: 0,
        plan: 0,
        planPct: 0,
        deviation: 0,
        deviationPct: 0,
        forecast: 0,
        forecastPct: 0,
        dailyPlan: 0,
        planDone: false,
        forecastTone: 'none',
        arayPlanKg: 0,
        arayFactKg: 0,
        arayPlanPct: 0,
        arayDeviationKg: 0,
        arayForecastKg: 0,
        arayForecastPct: 0,
        arayDailyPlanKg: 0,
        arayPlanDone: false,
        arayForecastTone: 'none',
        araySalesMoney: 0,
        debt: 0,
        overdueDebt: 0,
        activeClients: 0,
        totalClients: 0,
        clientsWithoutOrders: 0,
        orderCount: 0,
        quantity: 0,
      };
      repMap.set(repId, entry);
    }
    return entry;
  };

  clients.forEach((c) => {
    const set = repAllClients.get(c.repId) || new Set<string>();
    set.add(normalizeText(c.name));
    repAllClients.set(c.repId, set);
  });

  periodSales.forEach((s) => {
    const entry = ensureRepEntry(s.repId, s.repName);
    entry.sales += s.amount;
    entry.quantity += s.quantity;
    entry.orderCount += 1;
    if (s.amount > 0) {
      const aSet = repActiveClients.get(s.repId) || new Set<string>();
      aSet.add(normalizeText(s.clientName));
      repActiveClients.set(s.repId, aSet);
    }
    const allSet = repAllClients.get(s.repId) || new Set<string>();
    allSet.add(normalizeText(s.clientName));
    repAllClients.set(s.repId, allSet);
  });

  periodReceivables.forEach((r) => {
    const entry = ensureRepEntry(r.repId, r.repName);
    entry.debt += r.debtAmount;
    if (r.overdueDays > 0) entry.overdueDebt += r.debtAmount;
  });

  // Per-representative structured category matrices (needed before computing money plan = Сыр + Рыба + Прочее)
  const repSalesBuckets = new Map<string, SaleRecord[]>();
  periodSales.forEach((s) => {
    const arr = repSalesBuckets.get(s.repId) || [];
    arr.push(s);
    repSalesBuckets.set(s.repId, arr);
  });

  const repCategoryMatrixMap = new Map<string, RepCategoryMatrix>();
  let totalPlan = 0;
  let totalMoneyFact = 0;
  let totalArayPlanKg = 0;
  let totalArayFactKg = 0;
  let totalAraySalesMoney = 0;
  const repSummaries: RepSummary[] = [];

  repMap.forEach((entry) => {
    const activeSet = repActiveClients.get(entry.repId) || new Set<string>();
    const totalSet = repAllClients.get(entry.repId) || new Set<string>();
    entry.activeClients = activeSet.size;
    entry.totalClients = totalSet.size;
    entry.clientsWithoutOrders = Math.max(0, totalSet.size - activeSet.size);

    const rSales = repSalesBuckets.get(entry.repId) || [];
    const categories = buildCategoryBreakdownForSales({
      sales: rSales,
      plans,
      period,
      scopeRepId: entry.repId,
      totalRefSales: entry.sales,
      workdays,
    });

    // General money plan strictly uses ONLY Сыр + Рыба + Прочее (excludes Арай, Арай Акция, Россия)
    const moneyFact =
      categories.cheese.sales + categories.fish.sales + categories.other.sales;
    const catMoneyPlan =
      categories.cheese.plan + categories.fish.plan + categories.other.plan;
    const moneyPlan = catMoneyPlan > 0 ? catMoneyPlan : entry.plan;

    const arayPlanKg = categories.aray.plan;
    const arayFactKg = categories.aray.kg;
    const araySalesMoney = categories.aray.sales;
    const arayPlanPct = arayPlanKg > 0 ? (arayFactKg / arayPlanKg) * 100 : 0;
    const arayDeviationKg = arayPlanKg > 0 ? arayFactKg - arayPlanKg : 0;

    const moneyFc = computeForecastMetrics(moneyFact, moneyPlan, workdays);
    const arayFc = computeForecastMetrics(arayFactKg, arayPlanKg, workdays);

    entry.moneyFact = moneyFact;
    entry.plan = moneyPlan;
    entry.planPct = moneyPlan > 0 ? (moneyFact / moneyPlan) * 100 : 0;
    entry.deviation = moneyPlan > 0 ? moneyFact - moneyPlan : 0;
    entry.deviationPct = moneyPlan > 0 ? entry.planPct - 100 : 0;
    entry.forecast = moneyFc.forecast;
    entry.forecastPct = moneyFc.forecastPct;
    entry.dailyPlan = moneyFc.dailyPlan;
    entry.planDone = moneyFc.planDone;
    entry.forecastTone = moneyFc.forecastTone;

    entry.arayPlanKg = arayPlanKg;
    entry.arayFactKg = arayFactKg;
    entry.arayPlanPct = arayPlanPct;
    entry.arayDeviationKg = arayDeviationKg;
    entry.arayForecastKg = arayFc.forecast;
    entry.arayForecastPct = arayFc.forecastPct;
    entry.arayDailyPlanKg = arayFc.dailyPlan;
    entry.arayPlanDone = arayFc.planDone;
    entry.arayForecastTone = arayFc.forecastTone;
    entry.araySalesMoney = araySalesMoney;

    totalPlan += moneyPlan;
    totalMoneyFact += moneyFact;
    totalArayPlanKg += arayPlanKg;
    totalArayFactKg += arayFactKg;
    totalAraySalesMoney += araySalesMoney;

    repCategoryMatrixMap.set(entry.repId, {
      repId: entry.repId,
      fullName: entry.fullName,
      totalSales: entry.sales,
      totalKg: entry.quantity,
      totalPlan: moneyPlan,
      moneyFact,
      moneyPlanPct: entry.planPct,
      moneyDeviation: entry.deviation,
      moneyDeviationPct: entry.deviationPct,
      moneyForecast: moneyFc.forecast,
      moneyForecastPct: moneyFc.forecastPct,
      moneyDailyPlan: moneyFc.dailyPlan,
      moneyPlanDone: moneyFc.planDone,
      moneyForecastTone: moneyFc.forecastTone,
      arayFactKg,
      arayPlanKg,
      arayPlanPct,
      arayDeviationKg,
      arayForecastKg: arayFc.forecast,
      arayForecastPct: arayFc.forecastPct,
      arayDailyPlanKg: arayFc.dailyPlan,
      arayPlanDone: arayFc.planDone,
      arayForecastTone: arayFc.forecastTone,
      araySalesMoney,
      categories,
    });
    repSummaries.push(entry);
  });

  // Department money plan execution (strictly Сыр + Рыба + Прочее; totalSales is informational only)
  const planCompletionPct = totalPlan > 0 ? (totalMoneyFact / totalPlan) * 100 : 0;
  const planDeviation = totalPlan > 0 ? totalMoneyFact - totalPlan : 0;
  const planDeviationPct = totalPlan > 0 ? planCompletionPct - 100 : 0;
  const moneyForecast = computeForecastMetrics(totalMoneyFact, totalPlan, workdays);

  const arayPlanPct = totalArayPlanKg > 0 ? (totalArayFactKg / totalArayPlanKg) * 100 : 0;
  const arayDeviationKg = totalArayPlanKg > 0 ? totalArayFactKg - totalArayPlanKg : 0;
  const arayForecast = computeForecastMetrics(totalArayFactKg, totalArayPlanKg, workdays);

  // Product groups
  const groupMap = new Map<string, { sales: number; quantity: number; clients: Set<string> }>();
  periodSales.forEach((s) => {
    const key = s.productGroup || 'Без группы';
    const curr = groupMap.get(key) || { sales: 0, quantity: 0, clients: new Set<string>() };
    curr.sales += s.amount;
    curr.quantity += s.quantity;
    curr.clients.add(normalizeText(s.clientName));
    groupMap.set(key, curr);
  });
  const groupSummaries: GroupSummary[] = Array.from(groupMap.entries())
    .map(([group, val]) => ({
      group,
      sales: val.sales,
      quantity: val.quantity,
      sharePct: totalSales > 0 ? (val.sales / totalSales) * 100 : 0,
      clientsCount: val.clients.size,
    }))
    .sort((a, b) => b.sales - a.sales);

  // Clients breakdown for the period
  const clientMap = new Map<
    string,
    { clientName: string; repName: string; repId: string; sales: number; quantity: number; orderCount: number; lastDate: string }
  >();
  periodSales.forEach((s) => {
    const key = normalizeText(s.clientName);
    const curr = clientMap.get(key);
    if (curr) {
      curr.sales += s.amount;
      curr.quantity += s.quantity;
      curr.orderCount += 1;
      if (s.date > curr.lastDate) curr.lastDate = s.date;
    } else {
      clientMap.set(key, {
        clientName: s.clientName,
        repName: s.repName,
        repId: s.repId,
        sales: s.amount,
        quantity: s.quantity,
        orderCount: 1,
        lastDate: s.date,
      });
    }
  });
  const clientSummaries: ClientSummary[] = Array.from(clientMap.values())
    .map((c) => ({
      ...c,
      sharePct: totalSales > 0 ? (c.sales / totalSales) * 100 : 0,
    }))
    .sort((a, b) => b.sales - a.sales);

  // Monthly dynamics across all periods with sales or plans
  const allPeriodsSet = new Set<string>();
  sales.forEach((s) => allPeriodsSet.add(s.period));
  plans.forEach((p) => {
    if (p.amount > 0) allPeriodsSet.add(p.period);
  });
  allPeriodsSet.add(period);
  const sortedPeriods = Array.from(allPeriodsSet).sort();

  const monthlyDynamics: MonthlyDynamicsPoint[] = sortedPeriods.map((p) => {
    const pSales = sales.filter((s) => s.period === p);
    const pRevenue = pSales.reduce((acc, s) => acc + s.amount, 0);
    // Money plan fact strictly includes Сыр + Рыба + Прочее (excludes Арай, Арай Акция, Россия)
    const pMoneyFact = pSales.reduce((acc, s) => {
      const cat = classifySaleCategory(s.productGroup, s.clientName).category;
      return MONEY_PLAN_CATEGORIES.includes(cat) ? acc + s.amount : acc;
    }, 0);
    const pPlan = reps.reduce((acc, r) => {
      const catCats = buildCategoryBreakdownForSales({
        sales: [],
        plans,
        period: p,
        scopeRepId: r.id,
        totalRefSales: 0,
      });
      const catSum = catCats.cheese.plan + catCats.fish.plan + catCats.other.plan;
      return acc + (catSum > 0 ? catSum : getRepPlanForPeriod(r, plans, p));
    }, 0);
    const pClients = new Set(pSales.filter((s) => s.amount > 0).map((s) => normalizeText(s.clientName))).size;
    return {
      period: p,
      sales: Math.round(pMoneyFact),
      totalRevenue: Math.round(pRevenue),
      plan: Math.round(pPlan),
      planPct: pPlan > 0 ? (pMoneyFact / pPlan) * 100 : 0,
      activeClients: pClients,
    };
  });

  // Comparison with previous period for Declining & Lost clients
  const prevPeriod = getPreviousPeriod(period);
  const prevSales = sales.filter((s) => s.period === prevPeriod);
  const prevByClient = new Map<string, { name: string; repName: string; sales: number; lastDate: string }>();
  prevSales.forEach((s) => {
    const k = normalizeText(s.clientName);
    const curr = prevByClient.get(k);
    if (curr) {
      curr.sales += s.amount;
      if (s.date > curr.lastDate) curr.lastDate = s.date;
    } else {
      prevByClient.set(k, {
        name: s.clientName,
        repName: s.repName,
        sales: s.amount,
        lastDate: s.date,
      });
    }
  });

  const decliningClients: ClientDeclineRow[] = [];
  const lostClients: LostClientRow[] = [];

  prevByClient.forEach((prevInfo, key) => {
    if (prevInfo.sales <= 0) return;
    const currInfo = clientMap.get(key);
    const currAmt = currInfo?.sales || 0;
    if (currAmt <= 0) {
      lostClients.push({
        clientName: prevInfo.name,
        repName: prevInfo.repName,
        previousSales: prevInfo.sales,
        lastOrderDate: prevInfo.lastDate,
      });
    } else if (currAmt < prevInfo.sales) {
      const diff = currAmt - prevInfo.sales;
      decliningClients.push({
        clientName: currInfo?.clientName || prevInfo.name,
        repName: currInfo?.repName || prevInfo.repName,
        currentSales: currAmt,
        previousSales: prevInfo.sales,
        diffAmount: diff,
        diffPct: (diff / prevInfo.sales) * 100,
      });
    }
  });

  // Also include clients in directory who never ordered in active period and have an older lastOrderDate
  clients.forEach((c) => {
    const key = normalizeText(c.name);
    if (activeClientKeys.has(key)) return;
    if (prevByClient.has(key)) return;
    if (c.lastOrderDate && c.lastOrderDate.slice(0, 7) < period) {
      lostClients.push({
        clientName: c.name,
        repName: c.repName,
        previousSales: 0,
        lastOrderDate: c.lastOrderDate,
      });
    }
  });

  decliningClients.sort((a, b) => a.diffAmount - b.diffAmount);
  lostClients.sort((a, b) => b.previousSales - a.previousSales);

  const repCategoryMatrices: RepCategoryMatrix[] = repSummaries
    .map((rep) => repCategoryMatrixMap.get(rep.repId))
    .filter((m): m is RepCategoryMatrix => Boolean(m));

  // Department-level category breakdown
  const deptCategories: Record<MainCategoryKey, CategoryBreakdown> =
    buildCategoryBreakdownForSales({
      sales: periodSales,
      plans,
      period,
      repIdsForDeptPlans: repSummaries.map((r) => r.repId),
      totalRefSales: totalSales,
      workdays,
    });

  // Ensure department category effective plan matches sum of individual rep effective plans
  for (const cat of MAIN_CATEGORY_ORDER) {
    const sumRepEffectivePlans = repCategoryMatrices.reduce(
      (acc, rm) => acc + rm.categories[cat].plan,
      0
    );
    if (sumRepEffectivePlans > 0) {
      const target = deptCategories[cat];
      const fact = target.planUnit === 'kg' ? target.kg : target.sales;
      const pct = (fact / sumRepEffectivePlans) * 100;
      const fc = computeForecastMetrics(fact, sumRepEffectivePlans, workdays);
      deptCategories[cat] = {
        ...target,
        plan: sumRepEffectivePlans,
        planPct: pct,
        deviation: fact - sumRepEffectivePlans,
        deviationPct: pct - 100,
        forecast: fc.forecast,
        forecastPct: fc.forecastPct,
        dailyPlan: fc.dailyPlan,
        planDone: fc.planDone,
        forecastTone: fc.forecastTone,
      };
    }
  }

  const repReceivableSummaries = buildRepReceivableSummaries(periodReceivables, reps);

  return {
    periodSales,
    periodReceivables,
    workdays,
    moneyForecast,
    arayForecast,
    totalSales, // Общая выручка отдела (информационно, включает все группы)
    totalMoneyFact, // Денежный факт отдела (Сыр + Рыба + Прочее)
    totalPlan, // Общий денежный план (Сыр + Рыба + Прочее)
    planCompletionPct, // Выполнение общего денежного плана (%)
    planDeviation,
    planDeviationPct,
    arayPlanKg: totalArayPlanKg,
    arayFactKg: totalArayFactKg,
    arayPlanPct,
    arayDeviationKg,
    araySalesMoney: totalAraySalesMoney, // Продажи Арай в тг (только информационно)
    totalDebt,
    totalOverdueDebt,
    activeClientsCount: activeClientKeys.size,
    clientsWithoutOrders,
    repSummaries,
    repReceivableSummaries,
    groupSummaries,
    clientSummaries,
    monthlyDynamics,
    decliningClients,
    lostClients,
    prevPeriod,
    deptCategories,
    repCategoryMatrices,
  };
}
