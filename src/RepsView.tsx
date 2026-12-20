
import { useState } from 'react';
import {
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  Pencil,
  Plus,
  Printer,
  Upload,
  X,
} from 'lucide-react';
import {
  type CategoryBreakdown,
  makeCategoryPlanRepKey,
  type RepCategoryMatrix,
} from '../lib/categories';
import { deleteSalesRep, upsertMonthlyPlan, upsertSalesRep } from '../lib/db';
import {
  formatMoney,
  formatNumber,
  formatPercent,
  formatSignedKg,
  formatSignedMoney,
  getPeriodLabel,
} from '../lib/format';
import type { RepSummary } from '../lib/metrics';
import {
  getForecastTextClass,
  type WorkdayCalendar,
} from '../lib/workdays';
import type { CurrencyCode, SaleRecord, SalesRep } from '../types/crm';
import {
  ARAY_DISPLAY_ORDER,
  ARAY_SHORT_LABELS,
  getSosiskiSardelkiSplit,
  OTHER_DISPLAY_ORDER,
  RepPrintReportModal,
} from './RepPrintReportModal';

interface RepsViewProps {
  uid: string;
  period: string;
  currency: CurrencyCode;
  workdays: WorkdayCalendar;
  periodSales: SaleRecord[];
  reps: SalesRep[];
  repSummaries: RepSummary[];
  repCategoryMatrices: RepCategoryMatrix[];
  onOpenImport: (type: 'plans' | 'clients') => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

function getPctTextColor(pct: number, hasPlan: boolean): string {
  if (!hasPlan) return 'text-slate-400';
  if (pct >= 100) return 'text-emerald-700';
  if (pct >= 75) return 'text-blue-700';
  return 'text-amber-700';
}

function getPctBarColor(pct: number, hasPlan: boolean): string {
  if (!hasPlan) return 'bg-slate-200';
  if (pct >= 100) return 'bg-emerald-600';
  if (pct >= 75) return 'bg-blue-700';
  return 'bg-amber-500';
}

interface EditPlanState {
  repId: string;
  fullName: string;
  cheese: string;
  fish: string;
  other: string;
  arayKg: string;
}

export function RepsView({
  uid,
  period,
  currency,
  workdays,
  periodSales,
  reps,
  repSummaries,
  repCategoryMatrices,
  onOpenImport,
  onRefresh,
  onNotify,
}: RepsViewProps) {
  const [editPlan, setEditPlan] = useState<EditPlanState | null>(null);
  const [savingPlan, setSavingPlan] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPlan, setNewPlan] = useState('0');
  const [addingRep, setAddingRep] = useState(false);

  // Expandable state for subfolder tables: key = `${repId}:aray` or `${repId}:other`
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const [reportRepId, setReportRepId] = useState<string | null>(null);

  const toggleExpand = (repId: string, cat: 'aray' | 'other') => {
    const key = `${repId}:${cat}`;
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const startEditPlan = (rep: RepSummary) => {
    const matrix = repCategoryMatrices.find((m) => m.repId === rep.repId);
    setEditPlan({
      repId: rep.repId,
      fullName: rep.fullName,
      cheese: String(matrix?.categories.cheese.plan ?? 0),
      fish: String(matrix?.categories.fish.plan ?? 0),
      other: String(matrix?.categories.other.plan ?? 0),
      arayKg: String(matrix?.categories.aray.plan ?? rep.arayPlanKg ?? 0),
    });
  };

  const commitPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editPlan) return;
    setSavingPlan(true);
    try {
      const cheeseVal = Math.max(0, Number(editPlan.cheese) || 0);
      const fishVal = Math.max(0, Number(editPlan.fish) || 0);
      const otherVal = Math.max(0, Number(editPlan.other) || 0);
      const arayKgVal = Math.max(0, Number(editPlan.arayKg) || 0);
      const totalMoneyPlan = cheeseVal + fishVal + otherVal;

      await Promise.all([
        upsertMonthlyPlan(
          uid,
          makeCategoryPlanRepKey(editPlan.repId, 'cheese'),
          `${editPlan.fullName} — Сыр`,
          period,
          cheeseVal
        ),
        upsertMonthlyPlan(
          uid,
          makeCategoryPlanRepKey(editPlan.repId, 'fish'),
          `${editPlan.fullName} — Рыба`,
          period,
          fishVal
        ),
        upsertMonthlyPlan(
          uid,
          makeCategoryPlanRepKey(editPlan.repId, 'other'),
          `${editPlan.fullName} — Прочее`,
          period,
          otherVal
        ),
        upsertMonthlyPlan(
          uid,
          makeCategoryPlanRepKey(editPlan.repId, 'aray'),
          `${editPlan.fullName} — Арай (кг)`,
          period,
          arayKgVal
        ),
        upsertMonthlyPlan(uid, editPlan.repId, editPlan.fullName, period, totalMoneyPlan),
      ]);
      await onRefresh();
      setEditPlan(null);
      onNotify(`Планы для «${editPlan.fullName}» обновлены`);
    } finally {
      setSavingPlan(false);
    }
  };
const handleDeleteRep = async (rep: RepSummary) => {
  const ok = window.confirm(`Удалить торгового представителя «${rep.fullName}»?`);
  if (!ok) return;

  try {
    await deleteSalesRep(uid, rep.repId);
    await onRefresh();
    onNotify(`ТП «${rep.fullName}» удалён`);
  } catch (error) {
    console.error(error);
    onNotify('Не удалось удалить торгового представителя');
  }
};
  const handleAddRep = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newName.trim().length < 2) return;
    setAddingRep(true);
    try {
      await upsertSalesRep(uid, {
        fullName: newName.trim(),
        defaultPlan: Math.max(0, Number(newPlan) || 0),
        sortOrder: reps.length + 1,
        active: true,
      });
      await onRefresh();
      setNewName('');
      setNewPlan('0');
      setAddOpen(false);
      onNotify('Торговый представитель добавлен');
    } finally {
      setAddingRep(false);
    }
  };
  const handleDeleteRep = async (rep: RepSummary) => {
  const confirmDelete = window.confirm(
    `Удалить торгового представителя «${rep.fullName}»?`
  );

  if (!confirmDelete) return;

  try {
    await deleteSalesRep(uid, rep.repId);
    await onRefresh();
    onNotify(`Торговый «${rep.fullName}» удалён`);
  } catch (error) {
    console.error(error);
    onNotify('Ошибка при удалении торгового');
  }
};

  const orderedSummaries = [
    ...reps
      .map((r) => repSummaries.find((s) => s.repId === r.id))
      .filter((s): s is RepSummary => Boolean(s)),
    ...repSummaries.filter((s) => !reps.some((r) => r.id === s.repId)),
  ];

  const totals = orderedSummaries.reduce(
    (acc, r) => ({
      sales: acc.sales + r.sales,
      moneyFact: acc.moneyFact + r.moneyFact,
      plan: acc.plan + r.plan,
      arayPlanKg: acc.arayPlanKg + r.arayPlanKg,
      arayFactKg: acc.arayFactKg + r.arayFactKg,
      araySalesMoney: acc.araySalesMoney + r.araySalesMoney,
      debt: acc.debt + r.debt,
    }),
    {
      sales: 0,
      moneyFact: 0,
      plan: 0,
      arayPlanKg: 0,
      arayFactKg: 0,
      araySalesMoney: 0,
      debt: 0,
    }
  );

  const totalMoneyPct = totals.plan > 0 ? (totals.moneyFact / totals.plan) * 100 : 0;
  const totalArayPct = totals.arayPlanKg > 0 ? (totals.arayFactKg / totals.arayPlanKg) * 100 : 0;

  const activeReportRep = reportRepId
    ? orderedSummaries.find((r) => r.repId === reportRepId) || null
    : null;
  const activeReportMatrix = activeReportRep
    ? repCategoryMatrices.find((m) => m.repId === activeReportRep.repId) || null
    : null;

  return (
    <div className="space-y-6">
      {/* Working days strip */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-3 flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="flex flex-wrap items-center gap-6">
          <span className="inline-flex items-center gap-2 font-semibold text-slate-800">
            <CalendarDays className="w-4 h-4 text-blue-700" />
            Рабочих дней в месяце:{' '}
            <strong className="font-mono text-slate-900 tabular-nums">{workdays.totalWorkdays}</strong>
          </span>
          <span className="text-slate-600">
            Прошло:{' '}
            <strong className="font-mono text-blue-700 tabular-nums">{workdays.elapsedWorkdays}</strong>
          </span>
          <span className="text-slate-600">
            Осталось:{' '}
            <strong className="font-mono text-slate-900 tabular-nums">{workdays.remainingWorkdays}</strong>
          </span>
        </div>
        <span className="text-[11px] text-slate-400">
          Все группы обновляются автоматически после загрузки продаж, дебиторки и планов
        </span>
      </div>

      {/* Header Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-base font-bold text-slate-900">
            Команда торговых представителей ({reps.length})
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            {getPeriodLabel(period)} · Полная структура плана, факта, прогноза и плана на день по
            каждой товарной группе
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {orderedSummaries.length > 0 && (
            <button
              type="button"
              onClick={() => setReportRepId(orderedSummaries[0].repId)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200/80 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-4 h-4 text-blue-700" />
              Отчет торгового представителя
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenImport('clients')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            Загрузить клиентов
          </button>
          <button
            type="button"
            onClick={() => onOpenImport('plans')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            Загрузить планы
          </button>
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Добавить ТП
          </button>
        </div>
      </div>

      {/* Department Summary Totals Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Общая выручка отдела</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(totals.sales, currency)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            Информационно · включает все группы товаров · не участвует в плане
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">
              Денежный план (Сыр + Рыба + Прочее)
            </span>
            <span
              className={`font-mono text-xs font-semibold tabular-nums ${getPctTextColor(
                totalMoneyPct,
                totals.plan > 0
              )}`}
            >
              {totals.plan > 0 ? formatPercent(totalMoneyPct) : '—'}
            </span>
          </div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {formatMoney(totals.moneyFact, currency)}
            <span className="text-sm font-normal text-slate-400">
              {' / '}
              {formatMoney(totals.plan, currency)}
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full ${getPctBarColor(totalMoneyPct, totals.plan > 0)}`}
              style={{ width: `${totals.plan > 0 ? Math.min(100, Math.max(0, totalMoneyPct)) : 0}%` }}
            />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">План Арай (кг)</span>
            <span
              className={`font-mono text-xs font-semibold tabular-nums ${getPctTextColor(
                totalArayPct,
                totals.arayPlanKg > 0
              )}`}
            >
              {totals.arayPlanKg > 0 ? formatPercent(totalArayPct) : '—'}
            </span>
          </div>
          <div className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums">
            {formatNumber(totals.arayFactKg)} кг
            <span className="text-sm font-normal text-slate-400">
              {' / '}
              {formatNumber(totals.arayPlanKg)} кг
            </span>
          </div>
          <div className="mt-1 text-[11px] font-mono text-slate-500 tabular-nums">
            В тенге (информационно): {formatMoney(totals.araySalesMoney, currency)}
          </div>
        </div>
      </div>

      {/* Full-Width Per-Representative Cards with Complete Product-Group Structure */}
      <div className="space-y-6">
        {orderedSummaries.map((rep) => {
          const isConfiguredRep = reps.some((r) => r.id === rep.repId);
          const matrix = repCategoryMatrices.find((m) => m.repId === rep.repId);
          const aray = matrix?.categories.aray;
          const cheese = matrix?.categories.cheese;
          const fish = matrix?.categories.fish;
          const other = matrix?.categories.other;

          const arayExpanded = expandedKeys.has(`${rep.repId}:aray`);
          const otherExpanded = expandedKeys.has(`${rep.repId}:other`);
          const split = getSosiskiSardelkiSplit(periodSales, rep.repId);

          const araySubsOrdered = aray
            ? ([
                ...ARAY_DISPLAY_ORDER.map((k) => aray.subcategories.find((s) => s.key === k)).filter(
                  Boolean
                ),
                ...aray.subcategories.filter(
                  (s) => !ARAY_DISPLAY_ORDER.includes(s.key as (typeof ARAY_DISPLAY_ORDER)[number])
                ),
              ] as typeof aray.subcategories)
            : [];

          const otherSubsOrdered = other
            ? ([
                ...OTHER_DISPLAY_ORDER.map((k) =>
                  other.subcategories.find((s) => s.key === k)
                ).filter(Boolean),
                ...other.subcategories.filter(
                  (s) =>
                    !OTHER_DISPLAY_ORDER.includes(s.key as (typeof OTHER_DISPLAY_ORDER)[number])
                ),
              ] as typeof other.subcategories)
            : [];

          return (
            <section
              key={rep.repId}
              className="bg-white border border-slate-200 rounded-xl overflow-hidden"
            >
              {/* Rep Header */}
              <div className="px-6 py-4 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="font-display text-base font-bold text-slate-900 truncate">
                      {rep.fullName}
                    </h3>
                    {isConfiguredRep && (
                      <button
                        type="button"
                        onClick={() => startEditPlan(rep)}
                        className="p-1 text-slate-400 hover:text-blue-700 hover:bg-blue-50 rounded cursor-pointer shrink-0"
                        title="Изменить планы по категориям"
                        aria-label={`Изменить планы: ${rep.fullName}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                    Клиенты: {rep.activeClients} / {rep.totalClients} · Заказов: {rep.orderCount}
                    {rep.debt > 0 && ` · Дебиторка: ${formatMoney(rep.debt, currency)}`}
                    {rep.overdueDebt > 0 && (
                      <span className="text-red-700 font-semibold">
                        {' '}
                        (проср. {formatMoney(rep.overdueDebt, currency)})
                      </span>
                    )}
                  </div>
                </div>

           <div className="flex items-center gap-2.5 shrink-0">

  <button
    type="button"
    onClick={() => handleDeleteRep(rep)}
    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
  >
    <X className="w-3.5 h-3.5" />
    Удалить ТП
  </button>

  <button
    type="button"
    onClick={() => setReportRepId(rep.repId)}
    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-700 bg-white hover:bg-blue-50 border border-blue-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
  >
   <Printer className="w-3.5 h-3.5" />
    Печать / Отчет ТП
  </button>
          </div>
              </div>

              <div className="p-6 space-y-5">
                {/* Summary Strip: Общая выручка (информационно) + Денежный план */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pb-5 border-b border-slate-100">
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                    <div className="text-[11px] text-slate-500">Общая выручка</div>
                    <div className="font-mono text-sm font-bold text-slate-900 tabular-nums mt-1">
                      {formatMoney(rep.sales, currency)}
                    </div>
                    <div className="text-[10px] text-slate-400">информационно</div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg p-3">
                    <div className="text-[11px] text-slate-500">Денежный план</div>
                    <div className="font-mono text-sm font-bold text-slate-900 tabular-nums mt-1">
                      {formatMoney(rep.plan, currency)}
                    </div>
                    <div className="text-[10px] text-slate-400">Сыр + Рыба + Прочее</div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg p-3">
                    <div className="text-[11px] text-slate-500">Денежный факт</div>
                    <div className="font-mono text-sm font-bold text-slate-900 tabular-nums mt-1">
                      {formatMoney(rep.moneyFact, currency)}
                    </div>
                    {rep.plan > 0 && (
                      <div
                        className={`text-[10px] font-mono tabular-nums ${
                          rep.deviation >= 0 ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {formatSignedMoney(rep.deviation, currency)}
                      </div>
                    )}
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg p-3">
                    <div className="text-[11px] text-slate-500">Выполнение</div>
                    <div
                      className={`font-mono text-base font-bold tabular-nums mt-0.5 ${getPctTextColor(
                        rep.planPct,
                        rep.plan > 0
                      )}`}
                    >
                      {rep.plan > 0 ? formatPercent(rep.planPct) : '—'}
                    </div>
                    <div className="mt-1.5 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${getPctBarColor(
                          rep.planPct,
                          rep.plan > 0
                        )}`}
                        style={{
                          width: `${rep.plan > 0 ? Math.min(100, Math.max(0, rep.planPct)) : 0}%`,
                        }}
                      />
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg p-3">
                    <div className="text-[11px] text-slate-500">План на день</div>
                    {rep.plan === 0 ? (
                      <div className="font-mono text-sm text-slate-400 mt-1">—</div>
                    ) : rep.planDone ? (
                      <div className="mt-1 inline-flex px-2 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                        План выполнен
                      </div>
                    ) : (
                      <div className="font-mono text-sm font-bold text-slate-900 tabular-nums mt-1">
                        {formatMoney(rep.dailyPlan, currency, true)}
                      </div>
                    )}
                    <div className="text-[10px] text-slate-400">
                      ост. {workdays.remainingWorkdays} раб. дн.
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg p-3">
                    <div className="text-[11px] text-slate-500">Прогноз на конец мес.</div>
                    <div
                      className={`font-mono text-sm font-bold tabular-nums mt-1 ${getForecastTextClass(
                        rep.forecastTone
                      )}`}
                    >
                      {rep.plan > 0 ? formatMoney(rep.forecast, currency, true) : '—'}
                    </div>
                    {rep.plan > 0 && (
                      <div
                        className={`text-[10px] font-mono font-semibold tabular-nums ${getForecastTextClass(
                          rep.forecastTone
                        )}`}
                      >
                        {formatPercent(rep.forecastPct)} плана
                      </div>
                    )}
                  </div>
                </div>

                {/* 4 Separate Product Group Blocks */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                  {/* Block 1: Арай (кг, separate, expandable) */}
                  <div className="border border-blue-200 bg-blue-50/25 rounded-xl overflow-hidden">
                    <div className="p-4">
                      <div className="flex items-start justify-between gap-3 mb-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-display text-sm font-bold text-slate-900">
                              Арай (кг)
                            </span>
                            <span className="text-[10px] font-medium text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded">
                              Вкл. Арай Акция
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Продажи в тг (информационно):{' '}
                            <span className="font-mono font-semibold text-slate-700">
                              {formatMoney(rep.araySalesMoney, currency)}
                            </span>
                          </div>
                        </div>
                        <span
                          className={`font-mono text-lg font-bold tabular-nums ${getPctTextColor(
                            rep.arayPlanPct,
                            rep.arayPlanKg > 0
                          )}`}
                        >
                          {rep.arayPlanKg > 0 ? formatPercent(rep.arayPlanPct) : '—'}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                        <div className="bg-white border border-blue-100 rounded-lg px-2.5 py-2">
                          <div className="text-[10px] text-slate-500">План (кг)</div>
                          <div className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                            {formatNumber(rep.arayPlanKg)} кг
                          </div>
                        </div>
                        <div className="bg-white border border-blue-100 rounded-lg px-2.5 py-2">
                          <div className="text-[10px] text-slate-500">Факт (кг)</div>
                          <div className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                            {formatNumber(rep.arayFactKg)} кг
                          </div>
                        </div>
                        <div className="bg-white border border-blue-100 rounded-lg px-2.5 py-2">
                          <div className="text-[10px] text-slate-500">План на день</div>
                          {rep.arayPlanKg === 0 ? (
                            <div className="font-mono text-slate-400 mt-0.5">—</div>
                          ) : rep.arayPlanDone ? (
                            <div className="text-[10px] font-semibold text-emerald-700 mt-0.5">
                              План выполнен
                            </div>
                          ) : (
                            <div className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                              {formatNumber(rep.arayDailyPlanKg)} кг
                            </div>
                          )}
                        </div>
                        <div className="bg-white border border-blue-100 rounded-lg px-2.5 py-2">
                          <div className="text-[10px] text-slate-500">Прогноз (кг)</div>
                          <div
                            className={`font-mono font-bold tabular-nums mt-0.5 ${getForecastTextClass(
                              rep.arayForecastTone
                            )}`}
                          >
                            {rep.arayPlanKg > 0
                              ? `${formatNumber(rep.arayForecastKg)} (${formatPercent(
                                  rep.arayForecastPct,
                                  0
                                )})`
                              : '—'}
                          </div>
                        </div>
                      </div>

                      <div className="mt-3 h-1.5 w-full bg-white rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${getPctBarColor(
                            rep.arayPlanPct,
                            rep.arayPlanKg > 0
                          )}`}
                          style={{
                            width: `${
                              rep.arayPlanKg > 0
                                ? Math.min(100, Math.max(0, rep.arayPlanPct))
                                : 0
                            }%`,
                          }}
                        />
                      </div>

                      <div className="mt-2.5 flex items-center justify-between gap-2">
                        <span
                          className={`text-[11px] font-mono tabular-nums ${
                            rep.arayPlanKg === 0
                              ? 'text-slate-400'
                              : rep.arayDeviationKg >= 0
                              ? 'text-emerald-700'
                              : 'text-red-700'
                          }`}
                        >
                          {rep.arayPlanKg > 0 ? formatSignedKg(rep.arayDeviationKg) : '—'}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleExpand(rep.repId, 'aray')}
                          aria-expanded={arayExpanded}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-800 cursor-pointer"
                        >
                          {arayExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                          Подпапки Арай ({araySubsOrdered.length})
                        </button>
                      </div>
                    </div>

                    {arayExpanded && aray && (
                      <div className="border-t border-blue-200 bg-white overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead className="bg-blue-50/60 text-slate-600 border-b border-blue-100">
                            <tr>
                              <th className="px-4 py-2 text-left font-medium">Подпапка</th>
                              <th className="px-3 py-2 text-right font-medium">План (кг)</th>
                              <th className="px-3 py-2 text-right font-medium">Факт (кг)</th>
                              <th className="px-4 py-2 text-right font-medium">Выполнение</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {araySubsOrdered.map((sub) => (
                              <tr key={sub.key} className="hover:bg-slate-50/70">
                                <td className="px-4 py-2 font-medium text-slate-900">
                                  {ARAY_SHORT_LABELS[sub.key] || sub.label}
                                  {sub.key === 'sosiski_sardelki' &&
                                    (split.sosiskiKg > 0 || split.sardelkiKg > 0) && (
                                      <div className="text-[10px] font-normal text-slate-500 font-mono">
                                        Сосиски: {formatNumber(split.sosiskiKg)} кг · Сардельки:{' '}
                                        {formatNumber(split.sardelkiKg)} кг
                                      </div>
                                    )}
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                  {sub.plan > 0 ? `${formatNumber(sub.plan)} кг` : '—'}
                                </td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                                  {formatNumber(sub.kg)} кг
                                </td>
                                <td
                                  className={`px-4 py-2 text-right font-mono tabular-nums font-bold whitespace-nowrap ${getPctTextColor(
                                    sub.planPct,
                                    sub.plan > 0
                                  )}`}
                                >
                                  {sub.plan > 0 ? formatPercent(sub.planPct) : '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Block 4: Прочее (expandable) */}
                  {other && (
                    <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
                      <div className="p-4">
                        <div className="flex items-start justify-between gap-3 mb-3">
                          <div>
                            <div className="font-display text-sm font-bold text-slate-900">
                              Прочее
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              HORECA, Масло, Индейка, Говядина, Шашлыки
                            </div>
                          </div>
                          <span
                            className={`font-mono text-lg font-bold tabular-nums ${getPctTextColor(
                              other.planPct,
                              other.plan > 0
                            )}`}
                          >
                            {other.plan > 0 ? formatPercent(other.planPct) : '—'}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                          <div className="bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-2">
                            <div className="text-[10px] text-slate-500">План</div>
                            <div className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                              {formatMoney(other.plan, currency, true)}
                            </div>
                          </div>
                          <div className="bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-2">
                            <div className="text-[10px] text-slate-500">Факт</div>
                            <div className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                              {formatMoney(other.sales, currency, true)}
                            </div>
                          </div>
                          <div className="bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-2">
                            <div className="text-[10px] text-slate-500">План на день</div>
                            {other.plan === 0 ? (
                              <div className="font-mono text-slate-400 mt-0.5">—</div>
                            ) : other.planDone ? (
                              <div className="text-[10px] font-semibold text-emerald-700 mt-0.5">
                                План выполнен
                              </div>
                            ) : (
                              <div className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
                                {formatMoney(other.dailyPlan, currency, true)}
                              </div>
                            )}
                          </div>
                          <div className="bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-2">
                            <div className="text-[10px] text-slate-500">Прогноз</div>
                            <div
                              className={`font-mono font-bold tabular-nums mt-0.5 ${getForecastTextClass(
                                other.forecastTone
                              )}`}
                            >
                              {other.plan > 0
                                ? `${formatMoney(other.forecast, currency, true)} (${formatPercent(
                                    other.forecastPct,
                                    0
                                  )})`
                                : '—'}
                            </div>
                          </div>
                        </div>

                        <div className="mt-3 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${getPctBarColor(
                              other.planPct,
                              other.plan > 0
                            )}`}
                            style={{
                              width: `${
                                other.plan > 0 ? Math.min(100, Math.max(0, other.planPct)) : 0
                              }%`,
                            }}
                          />
                        </div>

                        <div className="mt-2.5 flex items-center justify-between gap-2">
                          <span
                            className={`text-[11px] font-mono tabular-nums ${
                              other.plan === 0
                                ? 'text-slate-400'
                                : other.deviation >= 0
                                ? 'text-emerald-700'
                                : 'text-red-700'
                            }`}
                          >
                            {other.plan > 0 ? formatSignedMoney(other.deviation, currency) : '—'}
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleExpand(rep.repId, 'other')}
                            aria-expanded={otherExpanded}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:text-blue-800 cursor-pointer"
                          >
                            {otherExpanded ? (
                              <ChevronDown className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5" />
                            )}
                            Подпапки Прочее ({otherSubsOrdered.length})
                          </button>
                        </div>
                      </div>

                      {otherExpanded && (
                        <div className="border-t border-slate-200 bg-white overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                              <tr>
                                <th className="px-4 py-2 text-left font-medium">Подпапка</th>
                                <th className="px-3 py-2 text-right font-medium">План</th>
                                <th className="px-3 py-2 text-right font-medium">Факт</th>
                                <th className="px-3 py-2 text-right font-medium">Вып. %</th>
                                <th className="px-3 py-2 text-right font-medium">План/день</th>
                                <th className="px-4 py-2 text-right font-medium">Прогноз</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {otherSubsOrdered.map((sub) => (
                                <tr key={sub.key} className="hover:bg-slate-50/70">
                                  <td className="px-4 py-2 font-medium text-slate-900">
                                    {sub.label}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                    {sub.plan > 0 ? formatMoney(sub.plan, currency, true) : '—'}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                                    {formatMoney(sub.sales, currency, true)}
                                  </td>
                                  <td
                                    className={`px-3 py-2 text-right font-mono tabular-nums font-bold whitespace-nowrap ${getPctTextColor(
                                      sub.planPct,
                                      sub.plan > 0
                                    )}`}
                                  >
                                    {sub.plan > 0 ? formatPercent(sub.planPct) : '—'}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                                    {sub.plan === 0 ? (
                                      <span className="text-slate-400">—</span>
                                    ) : sub.planDone ? (
                                      <span className="text-[10px] font-sans font-semibold text-emerald-700">
                                        Выполнен
                                      </span>
                                    ) : (
                                      formatMoney(sub.dailyPlan, currency, true)
                                    )}
                                  </td>
                                  <td
                                    className={`px-4 py-2 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${getForecastTextClass(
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
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Block 2: Сыр */}
                  {cheese && (
                    <MoneyCategoryBlock
                      title="Сыр"
                      subtitle="Входит в общий денежный план"
                      category={cheese}
                      currency={currency}
                    />
                  )}

                  {/* Block 3: Рыба */}
                  {fish && (
                    <MoneyCategoryBlock
                      title="Рыба"
                      subtitle="Входит в общий денежный план"
                      category={fish}
                      currency={currency}
                    />
                  )}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      {/* Printable Report Modal (Single A4 Landscape) */}
      <RepPrintReportModal
        open={Boolean(reportRepId)}
        rep={activeReportRep}
        matrix={activeReportMatrix}
        allReps={orderedSummaries}
        period={period}
        currency={currency}
        workdays={workdays}
        periodSales={periodSales}
        onSelectRep={(nextId) => setReportRepId(nextId)}
        onClose={() => setReportRepId(null)}
        onNotify={onNotify}
      />

      {/* Edit Rep Plans Modal */}
      {editPlan && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-6"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={commitPlan}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <div className="min-w-0">
                <h3 className="font-display text-base font-bold text-slate-900 truncate">
                  Планы: {editPlan.fullName}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{getPeriodLabel(period)}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditPlan(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div className="text-xs font-semibold text-slate-700">
                Денежный план (Сыр + Рыба + Прочее)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="block">
                  <span className="text-[11px] font-medium text-slate-600 mb-1 block">Сыр</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={editPlan.cheese}
                    onChange={(e) => setEditPlan({ ...editPlan, cheese: e.target.value })}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-medium text-slate-600 mb-1 block">Рыба</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={editPlan.fish}
                    onChange={(e) => setEditPlan({ ...editPlan, fish: e.target.value })}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-medium text-slate-600 mb-1 block">Прочее</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={editPlan.other}
                    onChange={(e) => setEditPlan({ ...editPlan, other: e.target.value })}
                    className="w-full px-3 py-2 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </label>
              </div>
              <div className="text-xs text-slate-500 font-mono tabular-nums bg-slate-50 px-3 py-2 rounded-lg flex justify-between">
                <span>Итого денежный план:</span>
                <span className="font-semibold text-slate-900">
                  {formatMoney(
                    (Number(editPlan.cheese) || 0) +
                      (Number(editPlan.fish) || 0) +
                      (Number(editPlan.other) || 0),
                    currency
                  )}
                </span>
              </div>

              <div className="pt-2 border-t border-slate-100">
                <label className="block">
                  <span className="text-xs font-semibold text-slate-700 mb-1 block">
                    План Арай (кг) — отдельный блок
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={editPlan.arayKg}
                    onChange={(e) => setEditPlan({ ...editPlan, arayKg: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </label>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2.5 px-6 py-4 bg-slate-50 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setEditPlan(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200/70 rounded-lg cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={savingPlan}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400 rounded-lg cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                {savingPlan ? 'Сохранение…' : 'Сохранить'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Rep Modal */}
      {addOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-6"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleAddRep}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h3 className="font-display text-base font-bold text-slate-900">
                Новый торговый представитель
              </h3>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <label className="block">
                <span className="text-xs font-medium text-slate-700 mb-1 block">ФИО *</span>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Фамилия Имя"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-700 mb-1 block">
                  Денежный план по умолчанию (Сыр + Рыба + Прочее)
                </span>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={newPlan}
                  onChange={(e) => setNewPlan(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </label>
            </div>
            <div className="flex items-center justify-end gap-2.5 px-6 py-4 bg-slate-50 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200/70 rounded-lg cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={addingRep}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400 rounded-lg cursor-pointer"
              >
                {addingRep ? 'Добавление…' : 'Добавить'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function MoneyCategoryBlock({
  title,
  subtitle,
  category,
  currency,
}: {
  title: string;
  subtitle: string;
  category: CategoryBreakdown;
  currency: CurrencyCode;
}) {
  const hasPlan = category.plan > 0;
  return (
    <div className="border border-slate-200 rounded-xl p-4 bg-white">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div>
          <div className="font-display text-sm font-bold text-slate-900">{title}</div>
          <div className="text-[11px] text-slate-500 mt-0.5">{subtitle}</div>
        </div>
        <span
          className={`font-mono text-lg font-bold tabular-nums ${getPctTextColor(
            category.planPct,
            hasPlan
          )}`}
        >
          {hasPlan ? formatPercent(category.planPct) : '—'}
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
        <div className="bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-2">
          <div className="text-[10px] text-slate-500">План</div>
          <div className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
            {formatMoney(category.plan, currency, true)}
          </div>
        </div>
        <div className="bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-2">
          <div className="text-[10px] text-slate-500">Факт</div>
          <div className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
            {formatMoney(category.sales, currency, true)}
          </div>
        </div>
        <div className="bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-2">
          <div className="text-[10px] text-slate-500">План на день</div>
          {!hasPlan ? (
            <div className="font-mono text-slate-400 mt-0.5">—</div>
          ) : category.planDone ? (
            <div className="text-[10px] font-semibold text-emerald-700 mt-0.5">
              План выполнен
            </div>
          ) : (
            <div className="font-mono font-bold text-slate-900 tabular-nums mt-0.5">
              {formatMoney(category.dailyPlan, currency, true)}
            </div>
          )}
        </div>
        <div className="bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-2">
          <div className="text-[10px] text-slate-500">Прогноз</div>
          <div
            className={`font-mono font-bold tabular-nums mt-0.5 ${getForecastTextClass(
              category.forecastTone
            )}`}
          >
            {hasPlan
              ? `${formatMoney(category.forecast, currency, true)} (${formatPercent(
                  category.forecastPct,
                  0
                )})`
              : '—'}
          </div>
        </div>
      </div>

      <div className="mt-3 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full ${getPctBarColor(category.planPct, hasPlan)}`}
          style={{
            width: `${hasPlan ? Math.min(100, Math.max(0, category.planPct)) : 0}%`,
          }}
        />
      </div>

      <div className="mt-2 flex items-center justify-between text-[11px] font-mono tabular-nums">
        <span
          className={
            !hasPlan
              ? 'text-slate-400'
              : category.deviation >= 0
              ? 'text-emerald-700'
              : 'text-red-700'
          }
        >
          {hasPlan ? formatSignedMoney(category.deviation, currency) : '—'}
        </span>
        <span className="text-slate-400 font-sans">
          Доля в общих продажах: {formatPercent(category.shareInTotalPct)}
        </span>
      </div>
    </div>
  );
}
