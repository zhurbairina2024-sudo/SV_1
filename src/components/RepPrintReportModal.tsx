import { useMemo } from 'react';
import { FileDown, FileSpreadsheet, Printer, X } from 'lucide-react';
import type { RepCategoryMatrix } from '../lib/categories';
import { exportRowsToExcel } from '../lib/excel';
import {
  formatDateRu,
  formatMoney,
  formatNumber,
  formatPercent,
  getPeriodLabel,
  normalizeText,
} from '../lib/format';
import type { RepSummary } from '../lib/metrics';
import {
  getForecastTextClass,
  getTodayIsoLocal,
  type WorkdayCalendar,
} from '../lib/workdays';
import type { CurrencyCode, SaleRecord } from '../types/crm';

interface RepPrintReportModalProps {
  open: boolean;
  rep: RepSummary | null;
  matrix: RepCategoryMatrix | null;
  allReps: RepSummary[];
  period: string;
  currency: CurrencyCode;
  workdays: WorkdayCalendar;
  periodSales: SaleRecord[];
  onSelectRep: (repId: string) => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export const ARAY_DISPLAY_ORDER = [
  'varenka',
  'vesovka',
  'delikatesy',
  'pk',
  'sosiski_sardelki',
  'shashlyki',
] as const;

const ARAY_REPORT_ORDER = [
  'varenka',
  'vesovka',
  'delikatesy',
  'pk',
  'sosiski_sardelki',
] as const;

export const ARAY_SHORT_LABELS: Record<string, string> = {
  varenka: 'Варенка',
  vesovka: 'Весовка',
  delikatesy: 'Деликатесы',
  pk: 'ПК',
  sosiski_sardelki: 'Сосиски / Сардельки',
  shashlyki: 'Шашлыки',
  other_aray: 'Прочий Арай',
};

export const OTHER_DISPLAY_ORDER = [
  'horeca',
  'maslo',
  'indeyka',
  'govyadina',
  'shashlyki',
] as const;

export function getSosiskiSardelkiSplit(
  periodSales: SaleRecord[],
  repId: string
): { sosiskiKg: number; sosiskiSales: number; sardelkiKg: number; sardelkiSales: number } {
  let sosiskiKg = 0;
  let sosiskiSales = 0;
  let sardelkiKg = 0;
  let sardelkiSales = 0;

  for (const s of periodSales) {
    if (s.repId !== repId) continue;
    const norm = normalizeText(s.productGroup);
    if (!norm.includes('арай') && !norm.includes('сосиск') && !norm.includes('сардельк')) continue;
    if (norm.includes('сардельк')) {
      sardelkiKg += s.quantity;
      sardelkiSales += s.amount;
    } else if (norm.includes('сосиск')) {
      sosiskiKg += s.quantity;
      sosiskiSales += s.amount;
    }
  }
  return { sosiskiKg, sosiskiSales, sardelkiKg, sardelkiSales };
}

function getCompletionTextClass(pct: number, hasPlan: boolean): string {
  if (!hasPlan) return 'text-slate-400';
  if (pct >= 100) return 'text-emerald-700';
  if (pct >= 95) return 'text-amber-700';
  return 'text-red-700';
}

export function RepPrintReportModal({
  open,
  rep,
  matrix,
  allReps,
  period,
  currency,
  workdays,
  periodSales,
  onSelectRep,
  onClose,
  onNotify,
}: RepPrintReportModalProps) {
  const split = useMemo(
    () => (rep ? getSosiskiSardelkiSplit(periodSales, rep.repId) : null),
    [periodSales, rep]
  );

  if (!open || !rep || !matrix) return null;

  const cheese = matrix.categories.cheese;
  const fish = matrix.categories.fish;
  const other = matrix.categories.other;
  const aray = matrix.categories.aray;
  const todayIso = getTodayIsoLocal();

  const araySubsOrdered = ARAY_REPORT_ORDER.map((k) =>
    aray.subcategories.find((s) => s.key === k)
  ).filter((s): s is (typeof aray.subcategories)[number] => Boolean(s));

  const otherSubsOrdered = [
    ...OTHER_DISPLAY_ORDER.map((k) => other.subcategories.find((s) => s.key === k)).filter(Boolean),
    ...other.subcategories.filter(
      (s) => !OTHER_DISPLAY_ORDER.includes(s.key as (typeof OTHER_DISPLAY_ORDER)[number])
    ),
  ] as typeof other.subcategories;

  const mainRows = [
    {
      label: 'Общий денежный план (Сыр + Рыба + Прочее)',
      unit: 'money' as const,
      plan: rep.plan,
      fact: rep.moneyFact,
      pct: rep.planPct,
      remaining: Math.max(0, rep.plan - rep.moneyFact),
      dailyPlan: rep.dailyPlan,
      planDone: rep.planDone,
      forecast: rep.forecast,
      forecastPct: rep.forecastPct,
      tone: rep.forecastTone,
      bold: true,
    },
    {
      label: 'Арай (кг)',
      unit: 'kg' as const,
      plan: aray.plan,
      fact: aray.kg,
      pct: aray.planPct,
      remaining: Math.max(0, aray.plan - aray.kg),
      dailyPlan: aray.dailyPlan,
      planDone: aray.planDone,
      forecast: aray.forecast,
      forecastPct: aray.forecastPct,
      tone: aray.forecastTone,
      bold: false,
    },
    {
      label: 'Сыр',
      unit: 'money' as const,
      plan: cheese.plan,
      fact: cheese.sales,
      pct: cheese.planPct,
      remaining: Math.max(0, cheese.plan - cheese.sales),
      dailyPlan: cheese.dailyPlan,
      planDone: cheese.planDone,
      forecast: cheese.forecast,
      forecastPct: cheese.forecastPct,
      tone: cheese.forecastTone,
      bold: false,
    },
    {
      label: 'Рыба',
      unit: 'money' as const,
      plan: fish.plan,
      fact: fish.sales,
      pct: fish.planPct,
      remaining: Math.max(0, fish.plan - fish.sales),
      dailyPlan: fish.dailyPlan,
      planDone: fish.planDone,
      forecast: fish.forecast,
      forecastPct: fish.forecastPct,
      tone: fish.forecastTone,
      bold: false,
    },
    {
      label: 'Прочее',
      unit: 'money' as const,
      plan: other.plan,
      fact: other.sales,
      pct: other.planPct,
      remaining: Math.max(0, other.plan - other.sales),
      dailyPlan: other.dailyPlan,
      planDone: other.planDone,
      forecast: other.forecast,
      forecastPct: other.forecastPct,
      tone: other.forecastTone,
      bold: false,
    },
  ];

  const handlePrint = () => {
    window.print();
  };

  const handleSavePdf = () => {
    onNotify('В открывшемся окне печати выберите принтер «Сохранить как PDF» (альбомная A4).');
    window.setTimeout(() => window.print(), 120);
  };

  const handleExportExcel = () => {
    const rows: Array<Record<string, string | number>> = [];
    rows.push({
      Раздел: 'Общая информация',
      Группа: 'Общая выручка (информационно)',
      Ед: currency,
      План: 0,
      Факт: Math.round(rep.sales),
      'Выполнение (%)': 0,
      Осталось: 0,
      'План на день': 0,
      Прогноз: 0,
      'Прогноз (%)': 0,
    });
    rows.push({
      Раздел: 'Общая информация',
      Группа: 'Дебиторская задолженность',
      Ед: currency,
      План: 0,
      Факт: Math.round(rep.debt),
      'Выполнение (%)': 0,
      Осталось: Math.round(rep.overdueDebt),
      'План на день': 0,
      Прогноз: 0,
      'Прогноз (%)': 0,
    });
    for (const r of mainRows) {
      rows.push({
        Раздел: 'Сводная таблица',
        Группа: r.label,
        Ед: r.unit === 'kg' ? 'кг' : currency,
        План: r.unit === 'kg' ? Number(r.plan.toFixed(1)) : Math.round(r.plan),
        Факт: r.unit === 'kg' ? Number(r.fact.toFixed(1)) : Math.round(r.fact),
        'Выполнение (%)': Number(r.pct.toFixed(1)),
        Осталось: r.unit === 'kg' ? Number(r.remaining.toFixed(1)) : Math.round(r.remaining),
        'План на день': r.planDone
          ? 'План выполнен'
          : r.unit === 'kg'
          ? Number(r.dailyPlan.toFixed(1))
          : Math.round(r.dailyPlan),
        Прогноз: r.unit === 'kg' ? Number(r.forecast.toFixed(1)) : Math.round(r.forecast),
        'Прогноз (%)': Number(r.forecastPct.toFixed(1)),
      });
    }
    for (const sub of araySubsOrdered) {
      const remaining = Math.max(0, sub.plan - sub.kg);
      rows.push({
        Раздел: 'Детализация: Арай (кг)',
        Группа: ARAY_SHORT_LABELS[sub.key] || sub.label,
        Ед: 'кг',
        План: Number(sub.plan.toFixed(1)),
        Факт: Number(sub.kg.toFixed(1)),
        'Выполнение (%)': Number(sub.planPct.toFixed(1)),
        Осталось: Number(remaining.toFixed(1)),
        'План на день': sub.planDone ? 'План выполнен' : Number(sub.dailyPlan.toFixed(1)),
        Прогноз: Number(sub.forecast.toFixed(1)),
        'Прогноз (%)': Number(sub.forecastPct.toFixed(1)),
      });
    }
    if (split && (split.sosiskiKg > 0 || split.sardelkiKg > 0)) {
      rows.push({
        Раздел: 'Детализация: Арай (справочно)',
        Группа: 'в т.ч. Сосиски (факт)',
        Ед: 'кг',
        План: 0,
        Факт: Number(split.sosiskiKg.toFixed(1)),
        'Выполнение (%)': 0,
        Осталось: 0,
        'План на день': 0,
        Прогноз: 0,
        'Прогноз (%)': 0,
      });
      rows.push({
        Раздел: 'Детализация: Арай (справочно)',
        Группа: 'в т.ч. Сардельки (факт)',
        Ед: 'кг',
        План: 0,
        Факт: Number(split.sardelkiKg.toFixed(1)),
        'Выполнение (%)': 0,
        Осталось: 0,
        'План на день': 0,
        Прогноз: 0,
        'Прогноз (%)': 0,
      });
    }
    rows.push({
      Раздел: 'Детализация: Арай (кг)',
      Группа: 'Итого',
      Ед: 'кг',
      План: Number(aray.plan.toFixed(1)),
      Факт: Number(aray.kg.toFixed(1)),
      'Выполнение (%)': Number(aray.planPct.toFixed(1)),
      Осталось: Number(Math.max(0, aray.plan - aray.kg).toFixed(1)),
      'План на день': aray.planDone ? 'План выполнен' : Number(aray.dailyPlan.toFixed(1)),
      Прогноз: Number(aray.forecast.toFixed(1)),
      'Прогноз (%)': Number(aray.forecastPct.toFixed(1)),
    });
    for (const sub of otherSubsOrdered) {
      const remaining = Math.max(0, sub.plan - sub.sales);
      rows.push({
        Раздел: 'Детализация: Прочее',
        Группа: sub.label,
        Ед: currency,
        План: Math.round(sub.plan),
        Факт: Math.round(sub.sales),
        'Выполнение (%)': Number(sub.planPct.toFixed(1)),
        Осталось: Math.round(remaining),
        'План на день': sub.planDone ? 'План выполнен' : Math.round(sub.dailyPlan),
        Прогноз: Math.round(sub.forecast),
        'Прогноз (%)': Number(sub.forecastPct.toFixed(1)),
      });
    }
    const safeName = rep.fullName.replace(/\s+/g, '_').replace(/[^\wа-яёА-ЯЁ-]/g, '');
    exportRowsToExcel(`Отчет_ТП_${safeName}_${period}.xlsx`, 'Отчет ТП', rows);
    onNotify(`Отчёт «${rep.fullName}» экспортирован в Excel`);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[2px] flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={`Отчет торгового представителя: ${rep.fullName}`}
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-[1160px] max-h-[94vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Top Action Bar (hidden when printing) */}
        <div className="no-print px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-xs font-bold text-slate-900 whitespace-nowrap">
              Отчет торгового представителя (A4 альбомная)
            </span>
            <select
              value={rep.repId}
              onChange={(e) => onSelectRep(e.target.value)}
              className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900"
            >
              {allReps.map((r) => (
                <option key={r.repId} value={r.repId}>
                  {r.fullName}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Экспорт в Excel
            </button>
            <button
              type="button"
              onClick={handleSavePdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <FileDown className="w-3.5 h-3.5" />
              Сохранить в PDF
            </button>
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Печать
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg cursor-pointer"
              aria-label="Закрыть отчет"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable A4 Landscape Sheet */}
        <div className="flex-1 overflow-y-auto p-6 bg-white">
          <div id="rep-print-report" className="space-y-3.5 text-slate-900">
            {/* Print Sheet Header */}
            <div className="flex items-start justify-between gap-4 pb-2.5 border-b-2 border-blue-700">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-widest text-blue-700">
                  BIZON Sales Control · Отчет торгового представителя
                </div>
                <h2 className="font-display text-xl font-extrabold text-slate-900 leading-tight mt-0.5">
                  {rep.fullName}
                </h2>
                <div className="text-[11px] text-slate-600 mt-0.5">
                  Период: <strong>{getPeriodLabel(period)}</strong> · Сформирован:{' '}
                  <span className="font-mono">{formatDateRu(todayIso)}</span> · Рабочих дней:{' '}
                  <strong className="font-mono">
                    {workdays.totalWorkdays}
                  </strong>{' '}
                  (прошло <strong className="font-mono">{workdays.elapsedWorkdays}</strong>, осталось{' '}
                  <strong className="font-mono">{workdays.remainingWorkdays}</strong>)
                </div>
              </div>

              <div className="flex items-stretch gap-2.5 shrink-0 text-right">
                <div className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-md">
                  <div className="text-[9px] uppercase text-slate-500">Общая выручка (информ.)</div>
                  <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                    {formatMoney(rep.sales, currency)}
                  </div>
                </div>
                <div className="px-3 py-1.5 bg-blue-50/60 border border-blue-200 rounded-md">
                  <div className="text-[9px] uppercase text-blue-700">Арай в тг (информ.)</div>
                  <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                    {formatMoney(rep.araySalesMoney, currency)}
                  </div>
                </div>
                <div className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-md">
                  <div className="text-[9px] uppercase text-slate-500">Дебиторская задолж.</div>
                  <div className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                    {formatMoney(rep.debt, currency)}
                  </div>
                  {rep.overdueDebt > 0 && (
                    <div className="font-mono text-[9px] font-semibold text-red-700 tabular-nums">
                      проср.: {formatMoney(rep.overdueDebt, currency)}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Main Summary Table */}
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                Сводное выполнение планов
              </div>
              <table className="w-full text-[11px] border-collapse border border-slate-300">
                <thead>
                  <tr className="bg-slate-100 text-slate-700">
                    <th className="border border-slate-300 px-2.5 py-1.5 text-left font-bold">
                      Группа
                    </th>
                    <th className="border border-slate-300 px-2.5 py-1.5 text-right font-bold">
                      План
                    </th>
                    <th className="border border-slate-300 px-2.5 py-1.5 text-right font-bold">
                      Факт
                    </th>
                    <th className="border border-slate-300 px-2.5 py-1.5 text-right font-bold">
                      Выполнение
                    </th>
                    <th className="border border-slate-300 px-2.5 py-1.5 text-right font-bold">
                      Осталось
                    </th>
                    <th className="border border-slate-300 px-2.5 py-1.5 text-right font-bold">
                      План на день
                    </th>
                    <th className="border border-slate-300 px-2.5 py-1.5 text-right font-bold">
                      Прогноз
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {mainRows.map((row) => (
                    <tr
                      key={row.label}
                      className={row.bold ? 'bg-blue-50/50 font-semibold' : 'bg-white'}
                    >
                      <td className="border border-slate-300 px-2.5 py-1.5 text-slate-900">
                        {row.label}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {row.plan > 0
                          ? row.unit === 'kg'
                            ? `${formatNumber(row.plan)} кг`
                            : formatMoney(row.plan, currency)
                          : '—'}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {row.unit === 'kg'
                          ? `${formatNumber(row.fact)} кг`
                          : formatMoney(row.fact, currency)}
                      </td>
                      <td
                        className={`border border-slate-300 px-2.5 py-1.5 text-right font-mono font-bold tabular-nums whitespace-nowrap ${getCompletionTextClass(
                          row.pct,
                          row.plan > 0
                        )}`}
                      >
                        {row.plan > 0 ? formatPercent(row.pct) : '—'}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {row.plan === 0
                          ? '—'
                          : row.planDone
                          ? '0'
                          : row.unit === 'kg'
                          ? `${formatNumber(row.remaining)} кг`
                          : formatMoney(row.remaining, currency)}
                      </td>
                      <td className="border border-slate-300 px-2.5 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {row.plan === 0 ? (
                          '—'
                        ) : row.planDone ? (
                          <span className="text-emerald-700 font-sans font-bold text-[10px]">
                            План выполнен
                          </span>
                        ) : row.unit === 'kg' ? (
                          `${formatNumber(row.dailyPlan)} кг`
                        ) : (
                          formatMoney(row.dailyPlan, currency)
                        )}
                      </td>
                      <td
                        className={`border border-slate-300 px-2.5 py-1.5 text-right font-mono font-bold tabular-nums whitespace-nowrap ${getForecastTextClass(
                          row.tone
                        )}`}
                      >
                        {row.plan > 0
                          ? `${
                              row.unit === 'kg'
                                ? `${formatNumber(row.forecast)} кг`
                                : formatMoney(row.forecast, currency)
                            } (${formatPercent(row.forecastPct, 0)})`
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Side-by-side Detail Tables: Арай + Прочее (fits cleanly on 1 A4 landscape page) */}
            <div className="grid grid-cols-2 gap-4 items-start">
              {/* Арай detail */}
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-blue-800 mb-1">
                  Арай — детализация по подпапкам (кг)
                </div>
                <table className="w-full text-[10px] border-collapse border border-slate-300">
                  <thead>
                    <tr className="bg-blue-50 text-slate-700">
                      <th className="border border-slate-300 px-2 py-1 text-left font-bold">
                        Подпапка
                      </th>
                      <th className="border border-slate-300 px-2 py-1 text-right font-bold">
                        План (кг)
                      </th>
                      <th className="border border-slate-300 px-2 py-1 text-right font-bold">
                        Факт (кг)
                      </th>
                      <th className="border border-slate-300 px-2 py-1 text-right font-bold">
                        Вып. %
                      </th>
                      <th className="border border-slate-300 px-2 py-1 text-right font-bold">
                        Осталось
                      </th>
                      <th className="border border-slate-300 px-2 py-1 text-right font-bold">
                        Прогноз
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {araySubsOrdered.map((sub) => {
                      const rem = Math.max(0, sub.plan - sub.kg);
                      return (
                        <tr key={sub.key} className="bg-white">
                          <td className="border border-slate-300 px-2 py-1 font-medium text-slate-900">
                            {ARAY_SHORT_LABELS[sub.key] || sub.label}
                            {sub.key === 'sosiski_sardelki' &&
                              split &&
                              (split.sosiskiKg > 0 || split.sardelkiKg > 0) && (
                                <span className="block text-[9px] font-normal text-slate-500">
                                  Сосиски: {formatNumber(split.sosiskiKg)} кг · Сардельки:{' '}
                                  {formatNumber(split.sardelkiKg)} кг
                                </span>
                              )}
                          </td>
                          <td className="border border-slate-300 px-2 py-1 text-right font-mono tabular-nums whitespace-nowrap">
                            {sub.plan > 0 ? formatNumber(sub.plan) : '—'}
                          </td>
                          <td className="border border-slate-300 px-2 py-1 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatNumber(sub.kg)}
                          </td>
                          <td
                            className={`border border-slate-300 px-2 py-1 text-right font-mono font-bold tabular-nums whitespace-nowrap ${getCompletionTextClass(
                              sub.planPct,
                              sub.plan > 0
                            )}`}
                          >
                            {sub.plan > 0 ? formatPercent(sub.planPct) : '—'}
                          </td>
                          <td className="border border-slate-300 px-2 py-1 text-right font-mono tabular-nums whitespace-nowrap">
                            {sub.plan === 0 ? '—' : sub.planDone ? '0' : formatNumber(rem)}
                          </td>
                          <td
                            className={`border border-slate-300 px-2 py-1 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${getForecastTextClass(
                              sub.forecastTone
                            )}`}
                          >
                            {sub.plan > 0
                              ? `${formatNumber(sub.forecast)} (${formatPercent(sub.forecastPct, 0)})`
                              : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-blue-50/70 font-bold text-slate-900">
                      <td className="border border-slate-300 px-2 py-1.5">Итого</td>
                      <td className="border border-slate-300 px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {aray.plan > 0 ? formatNumber(aray.plan) : '—'}
                      </td>
                      <td className="border border-slate-300 px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatNumber(aray.kg)}
                      </td>
                      <td
                        className={`border border-slate-300 px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap ${getCompletionTextClass(
                          aray.planPct,
                          aray.plan > 0
                        )}`}
                      >
                        {aray.plan > 0 ? formatPercent(aray.planPct) : '—'}
                      </td>
                      <td className="border border-slate-300 px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {aray.plan === 0
                          ? '—'
                          : aray.planDone
                          ? '0'
                          : formatNumber(Math.max(0, aray.plan - aray.kg))}
                      </td>
                      <td
                        className={`border border-slate-300 px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap ${getForecastTextClass(
                          aray.forecastTone
                        )}`}
                      >
                        {aray.plan > 0
                          ? `${formatNumber(aray.forecast)} (${formatPercent(aray.forecastPct, 0)})`
                          : '—'}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Прочее detail */}
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1">
                  Прочее — детализация по подпапкам ({currency})
                </div>
                <table className="w-full text-[10px] border-collapse border border-slate-300">
                  <thead>
                    <tr className="bg-slate-100 text-slate-700">
                      <th className="border border-slate-300 px-2 py-1 text-left font-bold">
                        Подпапка
                      </th>
                      <th className="border border-slate-300 px-2 py-1 text-right font-bold">
                        План
                      </th>
                      <th className="border border-slate-300 px-2 py-1 text-right font-bold">
                        Факт
                      </th>
                      <th className="border border-slate-300 px-2 py-1 text-right font-bold">
                        Вып. %
                      </th>
                      <th className="border border-slate-300 px-2 py-1 text-right font-bold">
                        Осталось
                      </th>
                      <th className="border border-slate-300 px-2 py-1 text-right font-bold">
                        Прогноз
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {otherSubsOrdered.map((sub) => {
                      const rem = Math.max(0, sub.plan - sub.sales);
                      return (
                        <tr key={sub.key} className="bg-white">
                          <td className="border border-slate-300 px-2 py-1 font-medium text-slate-900">
                            {sub.label}
                          </td>
                          <td className="border border-slate-300 px-2 py-1 text-right font-mono tabular-nums whitespace-nowrap">
                            {sub.plan > 0 ? formatMoney(sub.plan, currency) : '—'}
                          </td>
                          <td className="border border-slate-300 px-2 py-1 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatMoney(sub.sales, currency)}
                          </td>
                          <td
                            className={`border border-slate-300 px-2 py-1 text-right font-mono font-bold tabular-nums whitespace-nowrap ${getCompletionTextClass(
                              sub.planPct,
                              sub.plan > 0
                            )}`}
                          >
                            {sub.plan > 0 ? formatPercent(sub.planPct) : '—'}
                          </td>
                          <td className="border border-slate-300 px-2 py-1 text-right font-mono tabular-nums whitespace-nowrap">
                            {sub.plan === 0
                              ? '—'
                              : sub.planDone
                              ? '0'
                              : formatMoney(rem, currency, true)}
                          </td>
                          <td
                            className={`border border-slate-300 px-2 py-1 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${getForecastTextClass(
                              sub.forecastTone
                            )}`}
                          >
                            {sub.plan > 0
                              ? `${formatMoney(sub.forecast, currency, true)} (${formatPercent(
                                  sub.forecastPct,
                                  0
                                )})`
                              : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Print Footer Signatures */}
            <div className="pt-4 mt-2 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-500">
              <span>
                Прогноз рассчитан по рабочим дням без выходных и праздников РК · Общая выручка и
                продажи Арай в тенге указаны информационно.
              </span>
              <div className="flex items-center gap-8 shrink-0">
                <span>Супервайзер: ___________________</span>
                <span>ТП ({rep.fullName.split(' ')[0]}): ___________________</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
