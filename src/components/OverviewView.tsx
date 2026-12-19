import { useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowUpRight, CalendarDays, ChevronDown, ChevronUp, FileSpreadsheet, X } from 'lucide-react';
import {
  type CategoryBreakdown,
  MAIN_CATEGORY_META,
  MAIN_CATEGORY_ORDER,
  type MainCategoryKey,
  type RepCategoryMatrix,
} from '../lib/categories';
import {
  formatMoney,
  formatNumber,
  formatPercent,
  formatSignedKg,
  formatSignedMoney,
  formatSignedPercent,
  getPeriodLabel,
} from '../lib/format';
import type { RepReceivableSummary, RepSummary } from '../lib/metrics';
import {
  type ForecastMetrics,
  getForecastBadgeClass,
  getForecastBarClass,
  getForecastTextClass,
  type WorkdayCalendar,
} from '../lib/workdays';
import type { CurrencyCode, NavSection } from '../types/crm';

interface OverviewViewProps {
  period: string;
  currency: CurrencyCode;
  workdays: WorkdayCalendar;
  moneyForecast: ForecastMetrics;
  arayForecast: ForecastMetrics;
  totalSales: number; // Общая выручка отдела (информационно, все группы)
  totalMoneyFact: number; // Денежный факт (Сыр + Рыба + Прочее)
  totalPlan: number; // Денежный план (Сыр + Рыба + Прочее)
  planCompletionPct: number; // Выполнение денежного плана (%)
  arayPlanKg: number;
  arayFactKg: number;
  arayPlanPct: number;
  arayDeviationKg: number;
  araySalesMoney: number; // Продажи Арай в тенге (только информационно)
  totalDebt: number;
  totalOverdueDebt: number;
  activeClientsCount: number;
  clientsWithoutOrders: number;
  repSummaries: RepSummary[];
  repReceivableSummaries: RepReceivableSummary[];
  deptCategories: Record<MainCategoryKey, CategoryBreakdown>;
  repCategoryMatrices: RepCategoryMatrix[];
  onOpenImport: (type: 'sales' | 'receivables' | 'plans') => void;
  onNavigate: (section: NavSection) => void;
}

function getCompletionColor(pct: number, hasPlan: boolean): string {
  if (!hasPlan) return 'text-slate-400';
  if (pct >= 100) return 'text-emerald-700';
  if (pct >= 75) return 'text-blue-700';
  return 'text-amber-700';
}

function getBarColor(pct: number, hasPlan: boolean): string {
  if (!hasPlan) return 'bg-slate-200';
  if (pct >= 100) return 'bg-emerald-600';
  if (pct >= 75) return 'bg-blue-700';
  return 'bg-amber-500';
}

export function OverviewView({
  period,
  currency,
  workdays,
  moneyForecast,
  arayForecast,
  totalSales,
  totalMoneyFact,
  totalPlan,
  planCompletionPct,
  arayPlanKg,
  arayFactKg,
  arayPlanPct,
  arayDeviationKg,
  araySalesMoney,
  totalDebt,
  totalOverdueDebt,
  activeClientsCount,
  clientsWithoutOrders,
  repSummaries,
  repReceivableSummaries,
  deptCategories,
  repCategoryMatrices,
  onOpenImport,
  onNavigate,
}: OverviewViewProps) {
  const [selectedCategory, setSelectedCategory] = useState<MainCategoryKey | null>(null);

  const topReps = [...repSummaries]
    .sort((a, b) => b.planPct - a.planPct || b.moneyFact - a.moneyFact)
    .slice(0, 6);

  const planGap = totalPlan - totalMoneyFact;
  const activeCat = selectedCategory ? deptCategories[selectedCategory] : null;
  const activeCatMeta = selectedCategory ? MAIN_CATEGORY_META[selectedCategory] : null;

  const repBreakdownForActiveCat = selectedCategory
    ? repCategoryMatrices
        .map((rm) => {
          const cat = rm.categories[selectedCategory];
          return {
            repId: rm.repId,
            fullName: rm.fullName,
            shortName: rm.fullName.split(' ').slice(0, 2).join(' '),
            sales: cat.sales,
            kg: cat.kg,
            plan: cat.plan,
            planPct: cat.planPct,
            sharePct:
              activeCat && activeCat.sales > 0 ? (cat.sales / activeCat.sales) * 100 : 0,
            chartValue: cat.planUnit === 'kg' ? Math.round(cat.kg * 10) / 10 : Math.round(cat.sales),
          };
        })
        .sort((a, b) =>
          selectedCategory === 'aray' ? b.kg - a.kg || b.sales - a.sales : b.sales - a.sales
        )
    : [];

  return (
    <div className="space-y-6">
      {/* Working days banner */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-3 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-6 text-xs">
          <span className="inline-flex items-center gap-2 font-semibold text-slate-800">
            <CalendarDays className="w-4 h-4 text-blue-700" />
            Рабочий календарь ({getPeriodLabel(period)})
          </span>
          <span className="text-slate-600">
            Рабочих дней в месяце:{' '}
            <strong className="font-mono text-slate-900 tabular-nums">
              {workdays.totalWorkdays}
            </strong>
          </span>
          <span className="text-slate-600">
            Прошло рабочих дней:{' '}
            <strong className="font-mono text-blue-700 tabular-nums">
              {workdays.elapsedWorkdays}
            </strong>
          </span>
          <span className="text-slate-600">
            Осталось рабочих дней:{' '}
            <strong className="font-mono text-slate-900 tabular-nums">
              {workdays.remainingWorkdays}
            </strong>
          </span>
        </div>
        <span className="text-[11px] text-slate-400">
          Без выходных и праздничных дней РК · прогноз: &lt;95% красн. · 95–99,9% жёлт. · ≥100% зел.
        </span>
      </div>

      {/* Row 1: 4 Primary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Общая выручка отдела</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(totalSales, currency)}
          </div>
          <div className="mt-1.5 text-[11px] text-slate-500">
            Информационно · все группы товаров · не участвует в плане
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">
            Денежный план (Сыр + Рыба + Прочее)
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(totalPlan, currency)}
          </div>
          <div className="mt-1.5 flex items-center justify-between text-xs text-slate-500 gap-2">
            <span className="truncate font-mono tabular-nums">
              Факт: {formatMoney(totalMoneyFact, currency)}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('reps')}
              className="text-blue-700 hover:text-blue-800 font-medium cursor-pointer whitespace-nowrap shrink-0"
            >
              Планы
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Выполнение денежного плана</div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span
              className={`font-mono text-2xl font-semibold tabular-nums ${
                totalPlan > 0 ? getCompletionColor(planCompletionPct, true) : 'text-blue-700'
              }`}
            >
              {totalPlan > 0 ? formatPercent(planCompletionPct) : '0,0%'}
            </span>
            <span
              className={`text-[11px] font-mono font-medium tabular-nums truncate ${
                totalPlan === 0
                  ? 'text-slate-500'
                  : planGap <= 0
                  ? 'text-emerald-700'
                  : 'text-red-700'
              }`}
            >
              {totalPlan === 0 ? 'План не задан' : formatSignedPercent(planCompletionPct - 100)}
            </span>
          </div>
          <div className="mt-2.5 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${getBarColor(
                planCompletionPct,
                totalPlan > 0
              )}`}
              style={{ width: `${Math.min(100, Math.max(0, planCompletionPct))}%` }}
            />
          </div>
          <div
            className={`mt-1.5 text-[11px] font-mono tabular-nums ${
              totalPlan === 0
                ? 'text-slate-400'
                : planGap <= 0
                ? 'text-emerald-700'
                : 'text-slate-500'
            }`}
          >
            {totalPlan > 0
              ? `Откл.: ${formatSignedMoney(totalMoneyFact - totalPlan, currency)} · без Арай`
              : `Активных клиентов: ${formatNumber(activeClientsCount)}`}
          </div>
          {totalPlan > 0 && (
            <div className="mt-2.5 pt-2.5 border-t border-slate-100 space-y-1 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Прогноз</span>
                <span
                  className={`font-mono font-semibold tabular-nums ${getForecastTextClass(
                    moneyForecast.forecastTone
                  )}`}
                >
                  {formatMoney(moneyForecast.forecast, currency, true)} (
                  {formatPercent(moneyForecast.forecastPct, 0)})
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">План на день</span>
                {moneyForecast.planDone ? (
                  <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                    План выполнен
                  </span>
                ) : (
                  <span className="font-mono font-medium text-slate-800 tabular-nums">
                    {formatMoney(moneyForecast.dailyPlan, currency, true)}/дн.
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Общая дебиторская задолженность</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(totalDebt, currency)}
          </div>
          <div className="mt-1.5 flex items-center justify-between text-xs gap-2">
            <span
              className={`truncate ${
                totalOverdueDebt > 0 ? 'text-red-700 font-medium' : 'text-slate-500'
              }`}
            >
              Просрочено: {formatMoney(totalOverdueDebt, currency)}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('receivables')}
              className="text-blue-700 hover:text-blue-800 font-medium cursor-pointer whitespace-nowrap shrink-0"
            >
              К долгам
            </button>
          </div>
        </div>
      </div>

      {/* Row 2: 4 Interactive Product Category Cards */}
      <section className="space-y-4">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h2 className="font-display text-sm font-bold text-slate-900">
              Ключевые товарные группы
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Нажмите на карточку, чтобы раскрыть структуру по подпапкам и торговым представителям
            </p>
          </div>
          {clientsWithoutOrders > 0 && (
            <span className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap shrink-0">
              Клиентов без заказов: {formatNumber(clientsWithoutOrders)}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
          {MAIN_CATEGORY_ORDER.map((key) => {
            const cat = deptCategories[key];
            const isSelected = selectedCategory === key;
            const hasPlan = cat.plan > 0;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setSelectedCategory((prev) => (prev === key ? null : key))}
                aria-expanded={isSelected}
                className={`text-left rounded-xl p-5 border transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-blue-50/40 border-blue-600 ring-1 ring-blue-600/20'
                    : 'bg-white border-slate-200 hover:border-blue-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-sm font-bold text-slate-900">{cat.label}</span>
                  <span className="inline-flex items-center gap-1 text-xs font-mono font-medium text-blue-700 tabular-nums">
                    {formatPercent(cat.shareInTotalPct)}
                    {isSelected ? (
                      <ChevronUp className="w-3.5 h-3.5 text-blue-700" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                    )}
                  </span>
                </div>

                <div className="mt-2 font-mono text-xl font-semibold text-slate-900 tabular-nums">
                  {formatMoney(cat.sales, currency)}
                </div>

                {key === 'aray' ? (
                  <div className="mt-1 text-[11px] font-mono text-slate-500 tabular-nums">
                    Факт: {formatNumber(cat.kg)} кг
                    {hasPlan ? ` / план ${formatNumber(cat.plan)} кг` : ''}
                    {cat.arayPromoSales > 0 ? ' · вкл. Акцию' : ''}
                  </div>
                ) : (
                  <div className="mt-1 text-[11px] text-slate-500">
                    Доля в продажах отдела: {formatPercent(cat.shareInTotalPct)}
                  </div>
                )}

                <div className="mt-3 pt-3 border-t border-slate-100 space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-500">Выполнение плана</span>
                    <span
                      className={`font-mono font-semibold tabular-nums ${getCompletionColor(
                        cat.planPct,
                        hasPlan
                      )}`}
                    >
                      {hasPlan ? formatPercent(cat.planPct) : '—'}
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${getBarColor(
                        cat.planPct,
                        hasPlan
                      )}`}
                      style={{
                        width: `${hasPlan ? Math.min(100, Math.max(0, cat.planPct)) : 0}%`,
                      }}
                    />
                  </div>
                  {hasPlan && (
                    <div className="space-y-1 pt-0.5">
                      <div
                        className={`text-[11px] font-mono tabular-nums flex items-center justify-between ${
                          cat.deviation >= 0 ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        <span>
                          {cat.planUnit === 'kg'
                            ? formatSignedKg(cat.deviation)
                            : formatSignedMoney(cat.deviation, currency)}
                        </span>
                        <span>{formatSignedPercent(cat.deviationPct)}</span>
                      </div>
                      <div className="text-[11px] flex items-center justify-between gap-1 pt-1 border-t border-slate-100">
                        <span className="text-slate-500">Прогноз</span>
                        <span
                          className={`font-mono font-semibold tabular-nums ${getForecastTextClass(
                            cat.forecastTone
                          )}`}
                        >
                          {cat.planUnit === 'kg'
                            ? `${formatNumber(cat.forecast)} кг`
                            : formatMoney(cat.forecast, currency, true)}{' '}
                          ({formatPercent(cat.forecastPct, 0)})
                        </span>
                      </div>
                      <div className="text-[11px] flex items-center justify-between gap-1">
                        <span className="text-slate-500">План/день</span>
                        {cat.planDone ? (
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                            План выполнен
                          </span>
                        ) : (
                          <span className="font-mono text-slate-800 tabular-nums">
                            {cat.planUnit === 'kg'
                              ? `${formatNumber(cat.dailyPlan)} кг`
                              : formatMoney(cat.dailyPlan, currency, true)}
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Inline Expanded Category Detail Panel */}
        {selectedCategory && activeCat && activeCatMeta && (
          <div className="bg-white border border-blue-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 bg-slate-50/70 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  Детализация: {activeCat.label}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{activeCatMeta.description}</p>
              </div>
              <div className="flex items-center gap-6">
                <div className="text-right">
                  <div className="text-[11px] text-slate-500">Сумма продаж</div>
                  <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                    {formatMoney(activeCat.sales, currency)}
                  </div>
                </div>
                {activeCat.planUnit === 'kg' && (
                  <div className="text-right">
                    <div className="text-[11px] text-slate-500">Факт / План (кг)</div>
                    <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                      {formatNumber(activeCat.kg)} / {formatNumber(activeCat.plan)} кг
                    </div>
                  </div>
                )}
                {activeCat.arayPromoSales > 0 && (
                  <div className="text-right">
                    <div className="text-[11px] text-slate-500">В т.ч. Арай Акция</div>
                    <div className="font-mono text-sm font-semibold text-blue-700 tabular-nums">
                      {formatMoney(activeCat.arayPromoSales, currency)}
                    </div>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedCategory(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer"
                  aria-label="Свернуть детализацию"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-6 grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              {/* Subfolders table (when Арай or Прочее) */}
              {activeCat.subcategories.length > 0 && (
                <div className="xl:col-span-6 overflow-x-auto">
                  <div className="text-xs font-semibold text-slate-700 mb-3">
                    Структура по подпапкам
                  </div>
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 border-y border-slate-200 text-xs text-slate-500">
                      <tr>
                        <th className="px-3 py-2.5 text-left font-medium">Подпапка</th>
                        <th className="px-3 py-2.5 text-right font-medium">Продажи</th>
                        {activeCat.key === 'aray' ? (
                          <>
                            <th className="px-3 py-2.5 text-right font-medium">План / Факт (кг)</th>
                            <th className="px-3 py-2.5 text-right font-medium">Прогноз (кг)</th>
                            <th className="px-3 py-2.5 text-right font-medium">План/день</th>
                            <th className="px-3 py-2.5 text-right font-medium">Выполнение</th>
                          </>
                        ) : (
                          <>
                            <th className="px-3 py-2.5 text-right font-medium">Прогноз</th>
                            <th className="px-3 py-2.5 text-right font-medium">План/день</th>
                            <th className="px-3 py-2.5 text-right font-medium">Выполнение</th>
                            <th className="px-3 py-2.5 text-right font-medium">Доля</th>
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeCat.subcategories.map((sub) => (
                        <tr key={sub.key} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5 font-medium text-slate-900">{sub.label}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                            {formatMoney(sub.sales, currency)}
                          </td>
                          {activeCat.key === 'aray' ? (
                            <>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                {formatNumber(sub.kg)} / {sub.plan > 0 ? formatNumber(sub.plan) : '—'}
                              </td>
                              <td
                                className={`px-3 py-2.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                                  sub.plan > 0
                                    ? getForecastTextClass(sub.forecastTone)
                                    : 'text-slate-400'
                                }`}
                              >
                                {sub.plan > 0
                                  ? `${formatNumber(sub.forecast)} (${formatPercent(sub.forecastPct, 0)})`
                                  : '—'}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                                {sub.plan === 0 ? (
                                  <span className="text-slate-400">—</span>
                                ) : sub.planDone ? (
                                  <span className="px-1.5 py-0.5 text-[10px] font-sans font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                                    План выполнен
                                  </span>
                                ) : (
                                  `${formatNumber(sub.dailyPlan)} кг`
                                )}
                              </td>
                              <td
                                className={`px-3 py-2.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${getCompletionColor(
                                  sub.planPct,
                                  sub.plan > 0
                                )}`}
                              >
                                {sub.plan > 0 ? formatPercent(sub.planPct) : '—'}
                              </td>
                            </>
                          ) : (
                            <>
                              <td
                                className={`px-3 py-2.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                                  sub.plan > 0
                                    ? getForecastTextClass(sub.forecastTone)
                                    : 'text-slate-400'
                                }`}
                              >
                                {sub.plan > 0
                                  ? `${formatMoney(sub.forecast, currency, true)} (${formatPercent(
                                      sub.forecastPct,
                                      0
                                    )})`
                                  : '—'}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                                {sub.plan === 0 ? (
                                  <span className="text-slate-400">—</span>
                                ) : sub.planDone ? (
                                  <span className="px-1.5 py-0.5 text-[10px] font-sans font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                                    План выполнен
                                  </span>
                                ) : (
                                  formatMoney(sub.dailyPlan, currency, true)
                                )}
                              </td>
                              <td
                                className={`px-3 py-2.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${getCompletionColor(
                                  sub.planPct,
                                  sub.plan > 0
                                )}`}
                              >
                                {sub.plan > 0 ? formatPercent(sub.planPct) : '—'}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums text-blue-700 whitespace-nowrap">
                                {formatPercent(sub.shareInParentPct)}
                              </td>
                            </>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Rep breakdown & bar chart */}
              <div
                className={
                  activeCat.subcategories.length > 0 ? 'xl:col-span-6 space-y-5' : 'xl:col-span-12 grid grid-cols-1 xl:grid-cols-12 gap-6 items-start'
                }
              >
                <div className={activeCat.subcategories.length > 0 ? '' : 'xl:col-span-6'}>
                  <div className="text-xs font-semibold text-slate-700 mb-3">
                    По торговым представителям ({activeCat.planUnit === 'kg' ? 'кг' : currency})
                  </div>
                  <div className="h-[220px] w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={repBreakdownForActiveCat}
                        margin={{ top: 6, right: 12, left: 4, bottom: 0 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                        <XAxis
                          dataKey="shortName"
                          tick={{ fill: '#475569', fontSize: 11 }}
                          axisLine={{ stroke: '#CBD5E1' }}
                          tickLine={false}
                        />
                        <YAxis
                          tick={{ fill: '#64748B', fontSize: 11 }}
                          axisLine={false}
                          tickLine={false}
                          width={64}
                          tickFormatter={(v) =>
                            v >= 1_000_000
                              ? `${(v / 1_000_000).toFixed(1)}M`
                              : v >= 1_000
                              ? `${Math.round(v / 1_000)}k`
                              : `${v}`
                          }
                        />
                        <Tooltip
                          cursor={{ fill: '#EFF6FF' }}
                          contentStyle={{
                            backgroundColor: '#FFFFFF',
                            borderColor: '#CBD5E1',
                            borderRadius: '8px',
                            fontSize: '12px',
                          }}
                          formatter={(value: unknown) =>
                            activeCat.planUnit === 'kg'
                              ? [`${formatNumber(Number(value))} кг`, 'Факт (кг)']
                              : [formatMoney(Number(value), currency), 'Продажи']
                          }
                        />
                        <Bar
                          dataKey="chartValue"
                          fill="#1D4ED8"
                          radius={[5, 5, 0, 0]}
                          maxBarSize={42}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className={activeCat.subcategories.length > 0 ? 'overflow-x-auto' : 'xl:col-span-6 overflow-x-auto'}>
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-y border-slate-200 text-slate-500">
                      <tr>
                        <th className="px-3 py-2 text-left font-medium">Представитель</th>
                        <th className="px-3 py-2 text-right font-medium">Продажи</th>
                        {activeCat.planUnit === 'kg' && (
                          <th className="px-3 py-2 text-right font-medium">Кг</th>
                        )}
                        <th className="px-3 py-2 text-right font-medium">Выполнение</th>
                        <th className="px-3 py-2 text-right font-medium">Доля</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {repBreakdownForActiveCat.map((r) => (
                        <tr key={r.repId} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2 font-medium text-slate-900">{r.fullName}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                            {formatMoney(r.sales, currency)}
                          </td>
                          {activeCat.planUnit === 'kg' && (
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {formatNumber(r.kg)}
                            </td>
                          )}
                          <td
                            className={`px-3 py-2 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${getCompletionColor(
                              r.planPct,
                              r.plan > 0
                            )}`}
                          >
                            {r.plan > 0 ? formatPercent(r.planPct) : '—'}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                            {formatPercent(r.sharePct)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Row 3: Dedicated План Арай (кг) Card + TOP Sales Reps */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        <section className="xl:col-span-5 bg-white border border-blue-200 rounded-xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-100">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  План Арай (кг)
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Включая «Арай Акция» · отдельный план только в килограммах
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCategory('aray')}
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Подпапки
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-4 py-5">
              <div className="bg-slate-50/70 rounded-lg p-3.5 border border-slate-100">
                <div className="text-[11px] text-slate-500">План (кг)</div>
                <div className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
                  {formatNumber(arayPlanKg)} кг
                </div>
              </div>
              <div className="bg-slate-50/70 rounded-lg p-3.5 border border-slate-100">
                <div className="text-[11px] text-slate-500">Факт (кг)</div>
                <div className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
                  {formatNumber(arayFactKg)} кг
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-medium text-slate-600">Выполнение (%)</span>
                <span
                  className={`font-mono text-2xl font-bold tabular-nums ${getCompletionColor(
                    arayPlanPct,
                    arayPlanKg > 0
                  )}`}
                >
                  {arayPlanKg > 0 ? formatPercent(arayPlanPct) : '—'}
                </span>
              </div>
              <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${getBarColor(
                    arayPlanPct,
                    arayPlanKg > 0
                  )}`}
                  style={{
                    width: `${arayPlanKg > 0 ? Math.min(100, Math.max(0, arayPlanPct)) : 0}%`,
                  }}
                />
              </div>
              {arayPlanKg > 0 && (
                <div className="space-y-2.5">
                  <div
                    className={`text-xs font-mono tabular-nums flex items-center justify-between ${
                      arayDeviationKg >= 0 ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    <span>Откл.: {formatSignedKg(arayDeviationKg)}</span>
                    <span>{formatSignedPercent(arayPlanPct - 100)}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                    <div
                      className={`rounded-lg p-2.5 border ${getForecastBadgeClass(
                        arayForecast.forecastTone
                      )}`}
                    >
                      <div className="text-[10px] opacity-80">Прогноз на конец мес.</div>
                      <div className="font-mono text-sm font-bold tabular-nums mt-0.5">
                        {formatNumber(arayForecast.forecast)} кг
                      </div>
                      <div className="font-mono text-[10px] font-semibold tabular-nums">
                        {formatPercent(arayForecast.forecastPct)} плана
                      </div>
                    </div>
                    <div className="rounded-lg p-2.5 border border-slate-200 bg-slate-50/70">
                      <div className="text-[10px] text-slate-500">План на день (кг)</div>
                      {arayForecast.planDone ? (
                        <div className="mt-1 inline-flex px-2 py-0.5 text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                          План выполнен
                        </div>
                      ) : (
                        <>
                          <div className="font-mono text-sm font-bold text-slate-900 tabular-nums mt-0.5">
                            {formatNumber(arayForecast.dailyPlan)} кг/дн.
                          </div>
                          <div className="text-[10px] text-slate-500">
                            ост. {workdays.remainingWorkdays} раб. дн.
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${getForecastBarClass(
                        arayForecast.forecastTone
                      )}`}
                      style={{
                        width: `${Math.min(100, Math.max(0, arayForecast.forecastPct))}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
            <div>
              <div className="text-[11px] text-slate-500">Продажи в тенге (только информационно)</div>
              <div className="text-[10px] text-slate-400">
                Не участвуют в выполнении общего денежного плана
              </div>
            </div>
            <div className="font-mono text-lg font-semibold text-slate-900 tabular-nums whitespace-nowrap shrink-0">
              {formatMoney(araySalesMoney, currency)}
            </div>
          </div>
        </section>

        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-6 flex flex-col">
          <div className="flex items-start justify-between gap-4 mb-5">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                Торговые представители: денежный план и Арай
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Денежный план: Сыр + Рыба + Прочее · {getPeriodLabel(period)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('reps')}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:text-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Все ТП
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="overflow-x-auto flex-1">
            <table className="w-full text-sm">
              <thead className="border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="pb-2.5 text-left font-medium w-8">№</th>
                  <th className="pb-2.5 text-left font-medium">Представитель</th>
                  <th className="pb-2.5 text-right font-medium">Общая выручка</th>
                  <th className="pb-2.5 text-right font-medium">Денежный факт / план</th>
                  <th className="pb-2.5 text-right font-medium w-20">План %</th>
                  <th className="pb-2.5 text-right font-medium w-24">Арай (кг)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {topReps.map((rep, idx) => (
                  <tr key={rep.repId} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 font-mono text-xs text-slate-400 tabular-nums">
                      {idx + 1}
                    </td>
                    <td className="py-3 pr-2">
                      <div className="text-sm font-medium text-slate-900 truncate max-w-[190px]">
                        {rep.fullName}
                      </div>
                      <div className="text-xs text-slate-500 font-mono tabular-nums">
                        Клиентов: {rep.activeClients}
                      </div>
                    </td>
                    <td className="py-3 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {formatMoney(rep.sales, currency)}
                    </td>
                    <td className="py-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                      <div className="font-semibold text-slate-900">
                        {formatMoney(rep.moneyFact, currency)}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        из {formatMoney(rep.plan, currency)}
                      </div>
                    </td>
                    <td className="py-3 text-right font-mono text-xs font-semibold tabular-nums whitespace-nowrap">
                      <span className={getCompletionColor(rep.planPct, rep.plan > 0)}>
                        {rep.plan > 0 ? formatPercent(rep.planPct) : '—'}
                      </span>
                    </td>
                    <td className="py-3 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                      <div className="text-slate-800">{formatNumber(rep.arayFactKg)} кг</div>
                      <div
                        className={`text-[11px] font-semibold ${getCompletionColor(
                          rep.arayPlanPct,
                          rep.arayPlanKg > 0
                        )}`}
                      >
                        {rep.arayPlanKg > 0 ? formatPercent(rep.arayPlanPct) : '—'}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Row 4: Accounts Receivable Distribution Card */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-slate-100">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">
              Дебиторская задолженность
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Общая сумма по отделу и распределение между торговыми представителями · {getPeriodLabel(period)}
            </p>
          </div>
          <div className="flex items-center gap-6">
            <div className="text-right">
              <div className="text-[11px] text-slate-500">Общий долг отдела</div>
              <div className="font-mono text-xl font-bold text-slate-900 tabular-nums">
                {formatMoney(totalDebt, currency)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('receivables')}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 border border-blue-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Открыть раздел
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {totalDebt > 0 ? (
          <div className="pt-5 grid grid-cols-1 xl:grid-cols-12 gap-6 items-center">
            <div className="xl:col-span-5 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="pb-2.5 text-left font-medium">Торговый представитель</th>
                    <th className="pb-2.5 text-right font-medium">Сумма долга</th>
                    <th className="pb-2.5 text-right font-medium w-16">Доля</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {repReceivableSummaries.map((rep) => (
                    <tr key={rep.repId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-2">
                        <div className="text-sm font-medium text-slate-900 truncate max-w-[200px]">
                          {rep.fullName}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                          Клиентов: {rep.clientsCount} · Накладных: {rep.invoicesCount}
                        </div>
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatMoney(rep.totalDebt, currency)}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-xs text-blue-700 whitespace-nowrap">
                        {formatPercent(rep.sharePct)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="xl:col-span-7 h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={repReceivableSummaries.map((r) => ({
                    name: r.fullName.split(' ').slice(0, 2).join(' '),
                    debt: Math.round(r.totalDebt),
                  }))}
                  layout="vertical"
                  margin={{ top: 4, right: 20, left: 12, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                  <XAxis
                    type="number"
                    tick={{ fill: '#64748B', fontSize: 11 }}
                    axisLine={{ stroke: '#CBD5E1' }}
                    tickLine={false}
                    tickFormatter={(v) =>
                      v >= 1_000_000
                        ? `${(v / 1_000_000).toFixed(1)}M`
                        : v >= 1_000
                        ? `${Math.round(v / 1_000)}k`
                        : `${v}`
                    }
                  />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={140}
                    tick={{ fill: '#334155', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: '#EFF6FF' }}
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#CBD5E1',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                    formatter={(value: unknown) => [
                      formatMoney(Number(value), currency),
                      'Задолженность',
                    ]}
                  />
                  <Bar dataKey="debt" fill="#1D4ED8" radius={[0, 6, 6, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        ) : (
          <div className="mt-5 py-10 text-center border border-dashed border-slate-200 rounded-lg bg-slate-50/50">
            <div className="text-sm font-semibold text-slate-800 mb-1">
              Данные по дебиторской задолженности ещё не загружены
            </div>
            <p className="text-xs text-slate-500 max-w-md mx-auto mb-4">
              Загрузите отчёт Excel в разделе «Дебиторская задолженность» для автоматического
              распределения по торговым представителям.
            </p>
            <button
              type="button"
              onClick={() => onOpenImport('receivables')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Загрузить Excel
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
