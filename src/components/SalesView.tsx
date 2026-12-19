import { Fragment, useMemo, useState } from 'react';
import {
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Pencil,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { RepCategoryMatrix } from '../lib/categories';
import { exportRowsToExcel } from '../lib/excel';
import {
  formatDateRu,
  formatMoney,
  formatNumber,
  formatPercent,
  formatSignedKg,
  formatSignedMoney,
  formatSignedPercent,
  getPeriodLabel,
} from '../lib/format';
import type { ClientSummary, GroupSummary, RepSummary } from '../lib/metrics';
import {
  type ForecastMetrics,
  getForecastTextClass,
  type WorkdayCalendar,
} from '../lib/workdays';
import type { CurrencyCode, ImportBatch } from '../types/crm';

type SalesTab = 'structure' | 'groups' | 'clients' | 'plan' | 'imports';

interface SalesViewProps {
  period: string;
  currency: CurrencyCode;
  workdays: WorkdayCalendar;
  moneyForecast: ForecastMetrics;
  arayForecast: ForecastMetrics;
  totalSales: number; // Общая выручка отдела (информационно)
  totalMoneyFact: number; // Денежный факт (Сыр + Рыба + Прочее)
  totalPlan: number; // Денежный план (Сыр + Рыба + Прочее)
  planCompletionPct: number;
  arayPlanKg: number;
  arayFactKg: number;
  arayPlanPct: number;
  repSummaries: RepSummary[];
  repCategoryMatrices: RepCategoryMatrix[];
  groupSummaries: GroupSummary[];
  clientSummaries: ClientSummary[];
  imports: ImportBatch[];
  onOpenImport: (type: 'sales' | 'plans') => void;
  onDeleteBatch: (batch: ImportBatch) => Promise<void>;
  onSaveCategoryPlan: (planKey: string, label: string, amount: number) => Promise<void>;
}

function completionTextColor(pct: number, hasPlan: boolean): string {
  if (!hasPlan) return 'text-slate-400';
  if (pct >= 100) return 'text-emerald-700';
  if (pct >= 75) return 'text-blue-700';
  return 'text-amber-700';
}

function completionBarColor(pct: number, hasPlan: boolean): string {
  if (!hasPlan) return 'bg-slate-200';
  if (pct >= 100) return 'bg-emerald-600';
  if (pct >= 75) return 'bg-blue-700';
  return 'bg-amber-500';
}

export function SalesView({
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
  repSummaries,
  repCategoryMatrices,
  groupSummaries,
  clientSummaries,
  imports,
  onOpenImport,
  onDeleteBatch,
  onSaveCategoryPlan,
}: SalesViewProps) {
  const [tab, setTab] = useState<SalesTab>('structure');
  const [search, setSearch] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Expandable state per rep + category ("repId:aray", "repId:other")
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());

  // Inline plan editing state
  const [editingPlanKey, setEditingPlanKey] = useState<string | null>(null);
  const [editingPlanValue, setEditingPlanValue] = useState('');
  const [savingPlan, setSavingPlan] = useState(false);

  const toggleExpand = (repId: string, cat: 'aray' | 'other') => {
    const k = `${repId}:${cat}`;
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  };

  const startEditPlan = (planKey: string, currentValue: number) => {
    setEditingPlanKey(planKey);
    setEditingPlanValue(currentValue > 0 ? String(currentValue) : '');
  };

  const cancelEditPlan = () => {
    setEditingPlanKey(null);
    setEditingPlanValue('');
  };

  const commitEditPlan = async (planKey: string, label: string) => {
    const cleaned = Number(editingPlanValue.replace(/\s+/g, '').replace(',', '.'));
    if (!Number.isFinite(cleaned) || cleaned < 0) return;
    setSavingPlan(true);
    try {
      await onSaveCategoryPlan(planKey, label, cleaned);
      cancelEditPlan();
    } finally {
      setSavingPlan(false);
    }
  };

  const q = search.trim().toLowerCase();

  const filteredMatrices = useMemo(
    () => repCategoryMatrices.filter((m) => !q || m.fullName.toLowerCase().includes(q)),
    [repCategoryMatrices, q]
  );

  const filteredReps = useMemo(
    () => repSummaries.filter((r) => !q || r.fullName.toLowerCase().includes(q)),
    [repSummaries, q]
  );

  const filteredGroups = useMemo(
    () => groupSummaries.filter((g) => !q || g.group.toLowerCase().includes(q)),
    [groupSummaries, q]
  );

  const filteredClients = useMemo(
    () =>
      clientSummaries.filter(
        (c) =>
          !q ||
          c.clientName.toLowerCase().includes(q) ||
          c.repName.toLowerCase().includes(q)
      ),
    [clientSummaries, q]
  );

  const periodImports = useMemo(
    () => imports.filter((i) => i.importType === 'sales' || i.importType === 'plans'),
    [imports]
  );

  const handleExport = () => {
    if (tab === 'structure') {
      const rows: Array<Record<string, string | number>> = [];
      for (const rm of filteredMatrices) {
        for (const catKey of ['aray', 'cheese', 'fish', 'other', 'russia'] as const) {
          const cat = rm.categories[catKey];
          rows.push({
            'Торговый представитель': rm.fullName,
            Категория: cat.label,
            Подпапка: 'Итого по категории',
            Продажи: Math.round(cat.sales),
            Кг: Number(cat.kg.toFixed(1)),
            План: Math.round(cat.plan),
            'Ед. плана': cat.planUnit === 'kg' ? 'кг' : currency,
            'Выполнение (%)': Number(cat.planPct.toFixed(1)),
            Отклонение: cat.planUnit === 'kg' ? Number(cat.deviation.toFixed(1)) : Math.round(cat.deviation),
            'Отклонение (%)': Number(cat.deviationPct.toFixed(1)),
            'Доля в продажах ТП (%)': Number(cat.shareInTotalPct.toFixed(1)),
          });
          for (const sub of cat.subcategories) {
            rows.push({
              'Торговый представитель': rm.fullName,
              Категория: cat.label,
              Подпапка: sub.label,
              Продажи: Math.round(sub.sales),
              Кг: Number(sub.kg.toFixed(1)),
              План: Math.round(sub.plan),
              'Ед. плана': cat.planUnit === 'kg' ? 'кг' : currency,
              'Выполнение (%)': Number(sub.planPct.toFixed(1)),
              Отклонение: cat.planUnit === 'kg' ? Number(sub.deviation.toFixed(1)) : Math.round(sub.deviation),
              'Отклонение (%)': Number(sub.deviationPct.toFixed(1)),
              'Доля в категории (%)': Number(sub.shareInParentPct.toFixed(1)),
            });
          }
        }
      }
      exportRowsToExcel(`BIZON_структура_продаж_${period}.xlsx`, 'По ТП и группам', rows);
      return;
    }
    if (tab === 'plan') {
      exportRowsToExcel(
        `BIZON_план_ТП_${period}.xlsx`,
        'Выполнение денежного плана',
        filteredReps.map((r) => ({
          'Торговый представитель': r.fullName,
          'Общая выручка (информ.)': Math.round(r.sales),
          'Денежный факт (Сыр+Рыба+Прочее)': Math.round(r.moneyFact),
          'Денежный план (Сыр+Рыба+Прочее)': Math.round(r.plan),
          'Выполнение ден. плана (%)': Number(r.planPct.toFixed(1)),
          'Отклонение (тг)': Math.round(r.moneyFact - r.plan),
          'Арай план (кг)': Number(r.arayPlanKg.toFixed(1)),
          'Арай факт (кг)': Number(r.arayFactKg.toFixed(1)),
          'Арай выполнение (%)': Number(r.arayPlanPct.toFixed(1)),
          'Арай продажи (тг, информ.)': Math.round(r.araySalesMoney),
          'Активных клиентов': r.activeClients,
          Заказов: r.orderCount,
        }))
      );
      return;
    }
    if (tab === 'groups') {
      exportRowsToExcel(
        `BIZON_продажи_группы_${period}.xlsx`,
        'По группам товаров',
        filteredGroups.map((g) => ({
          'Группа товаров': g.group,
          Продажи: Math.round(g.sales),
          'Доля (%)': Number(g.sharePct.toFixed(1)),
          Количество: g.quantity,
          Клиентов: g.clientsCount,
        }))
      );
      return;
    }
    if (tab === 'clients') {
      exportRowsToExcel(
        `BIZON_продажи_клиенты_${period}.xlsx`,
        'По клиентам',
        filteredClients.map((c) => ({
          Клиент: c.clientName,
          'Торговый представитель': c.repName,
          Продажи: Math.round(c.sales),
          'Доля (%)': Number(c.sharePct.toFixed(1)),
          Количество: c.quantity,
          Заказов: c.orderCount,
          'Последняя отгрузка': c.lastDate,
        }))
      );
    }
  };

  const handleDelete = async (batch: ImportBatch) => {
    setDeletingId(batch.id);
    try {
      await onDeleteBatch(batch);
    } finally {
      setDeletingId(null);
    }
  };

  const renderPlanCell = (
    planKey: string,
    label: string,
    value: number,
    unit: 'kg' | 'money'
  ) => {
    const isEditing = editingPlanKey === planKey;
    if (isEditing) {
      return (
        <div className="inline-flex items-center gap-1 justify-end">
          <input
            type="text"
            inputMode="decimal"
            autoFocus
            value={editingPlanValue}
            onChange={(e) => setEditingPlanValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void commitEditPlan(planKey, label);
              if (e.key === 'Escape') cancelEditPlan();
            }}
            placeholder="0"
            className="w-24 px-2 py-1 text-xs font-mono text-right bg-white border border-blue-500 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
          <button
            type="button"
            disabled={savingPlan}
            onClick={() => void commitEditPlan(planKey, label)}
            className="p-1 text-emerald-700 hover:bg-emerald-50 rounded cursor-pointer disabled:opacity-50"
            aria-label="Сохранить план"
          >
            <Check className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={cancelEditPlan}
            className="p-1 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded cursor-pointer"
            aria-label="Отменить"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      );
    }

    return (
      <button
        type="button"
        onClick={() => startEditPlan(planKey, value)}
        className="group inline-flex items-center gap-1.5 font-mono tabular-nums text-slate-700 hover:text-blue-700 transition-colors cursor-pointer"
        title="Нажмите, чтобы задать или изменить план"
      >
        <span>
          {value > 0
            ? unit === 'kg'
              ? `${formatNumber(value)} кг`
              : formatMoney(value, currency)
            : 'Задать'}
        </span>
        <Pencil className="w-3 h-3 text-slate-300 group-hover:text-blue-600 transition-colors" />
      </button>
    );
  };

  const renderInlineBarChart = (fact: number, plan: number, pct: number, maxRef: number) => {
    const widthPct = plan > 0 ? Math.min(100, Math.max(0, pct)) : maxRef > 0 ? Math.min(100, (fact / maxRef) * 100) : 0;
    return (
      <div className="flex items-center gap-2.5 justify-end min-w-[140px]">
        <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden max-w-[120px]">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              plan > 0 ? completionBarColor(pct, true) : fact > 0 ? 'bg-blue-600' : 'bg-slate-200'
            }`}
            style={{ width: `${widthPct}%` }}
          />
        </div>
        <span className="text-[11px] font-mono tabular-nums text-slate-500 w-11 text-right">
          {plan > 0 ? formatPercent(pct, 0) : fact > 0 ? 'факт' : '0%'}
        </span>
      </div>
    );
  };

  return (
    <div className="space-y-5">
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
          Выходные и праздничные дни исключены из расчёта прогноза и плана на день
        </span>
      </div>

      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-6">
          <div>
            <div className="text-xs text-slate-500">
              Общая выручка отдела ({getPeriodLabel(period)})
            </div>
            <div className="font-mono text-xl font-bold text-slate-900 tabular-nums mt-0.5">
              {formatMoney(totalSales, currency)}
            </div>
          </div>
          <div className="h-9 w-px bg-slate-200 hidden sm:block" />
          <div>
            <div className="text-xs text-slate-500">
              Денежный факт / план (Сыр + Рыба + Прочее)
            </div>
            <div className="font-mono text-lg font-bold text-slate-900 tabular-nums mt-0.5">
              {formatMoney(totalMoneyFact, currency)}
              <span className="text-xs font-normal text-slate-400">
                {' / '}
                {formatMoney(totalPlan, currency)}
              </span>
            </div>
            {totalPlan > 0 && (
              <div className="text-[11px] font-mono tabular-nums mt-0.5 flex flex-wrap items-center gap-2">
                <span className={getForecastTextClass(moneyForecast.forecastTone)}>
                  Прогноз: {formatMoney(moneyForecast.forecast, currency, true)} (
                  {formatPercent(moneyForecast.forecastPct, 0)})
                </span>
                {moneyForecast.planDone ? (
                  <span className="px-1.5 py-0.5 text-[10px] font-sans font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                    План выполнен
                  </span>
                ) : (
                  <span className="text-slate-500">
                    · План/день: {formatMoney(moneyForecast.dailyPlan, currency, true)}
                  </span>
                )}
              </div>
            )}
          </div>
          <div className="h-9 w-px bg-slate-200 hidden sm:block" />
          <div>
            <div className="text-xs text-slate-500">Выполнение ден. плана</div>
            <div
              className={`font-mono text-xl font-bold tabular-nums mt-0.5 ${completionTextColor(
                planCompletionPct,
                totalPlan > 0
              )}`}
            >
              {totalPlan > 0 ? formatPercent(planCompletionPct) : '0,0%'}
            </div>
          </div>
          <div className="h-9 w-px bg-slate-200 hidden sm:block" />
          <div>
            <div className="text-xs text-slate-500">План Арай (кг)</div>
            <div className="font-mono text-sm font-bold text-slate-900 tabular-nums mt-1">
              {formatNumber(arayFactKg)} / {formatNumber(arayPlanKg)} кг{' '}
              <span className={completionTextColor(arayPlanPct, arayPlanKg > 0)}>
                ({arayPlanKg > 0 ? formatPercent(arayPlanPct) : '—'})
              </span>
            </div>
            {arayPlanKg > 0 && (
              <div className="text-[11px] font-mono tabular-nums mt-0.5 flex flex-wrap items-center gap-2">
                <span className={getForecastTextClass(arayForecast.forecastTone)}>
                  Прогноз: {formatNumber(arayForecast.forecast)} кг (
                  {formatPercent(arayForecast.forecastPct, 0)})
                </span>
                {arayForecast.planDone ? (
                  <span className="px-1.5 py-0.5 text-[10px] font-sans font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                    План выполнен
                  </span>
                ) : (
                  <span className="text-slate-500">
                    · {formatNumber(arayForecast.dailyPlan)} кг/дн.
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {tab !== 'imports' && (
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              Экспорт
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenImport('sales')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            Загрузить Excel
          </button>
        </div>
      </div>

      {/* Tabs + Search */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {(
              [
                ['structure', 'По ТП и группам'],
                ['groups', 'По группам товаров'],
                ['clients', 'По клиентам'],
                ['plan', 'Выполнение плана'],
                ['imports', `История загрузок (${periodImports.length})`],
              ] as Array<[SalesTab, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  tab === key
                    ? 'bg-white text-blue-700 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {tab !== 'imports' && (
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Поиск в таблице…"
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:ring-2 focus:ring-blue-600"
              />
            </div>
          )}
        </div>

        {/* Structured per-Rep Category Analysis */}
        {tab === 'structure' && (
          <div className="divide-y divide-slate-200">
            {filteredMatrices.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                Торговые представители по вашему запросу не найдены.
              </div>
            ) : (
              filteredMatrices.map((rm) => {
                const aray = rm.categories.aray;
                const cheese = rm.categories.cheese;
                const fish = rm.categories.fish;
                const other = rm.categories.other;
                const russia = rm.categories.russia;
                const arayExpanded = expandedKeys.has(`${rm.repId}:aray`);
                const otherExpanded = expandedKeys.has(`${rm.repId}:other`);
                const repPlanPct = rm.moneyPlanPct;

                return (
                  <div key={rm.repId} className="bg-white">
                    {/* Rep Header Row */}
                    <div className="px-5 py-3.5 bg-slate-50/80 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <div className="font-display text-sm font-bold text-slate-900">
                          {rm.fullName}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Нажмите на «Арай» или «Прочее», чтобы раскрыть подпапки прямо в таблице
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-6 text-xs font-mono tabular-nums">
                        <div className="text-right">
                          <div className="text-[11px] text-slate-500 font-sans">
                            Общая выручка ТП
                          </div>
                          <div className="text-sm font-bold text-slate-900">
                            {formatMoney(rm.totalSales, currency)}
                          </div>
                          <div className="text-[10px] text-slate-400 font-sans">информационно</div>
                        </div>
                        <div className="text-right">
                          <div className="text-[11px] text-slate-500 font-sans">
                            Денежный факт / план
                          </div>
                          <div className="text-sm font-semibold text-slate-900">
                            {formatMoney(rm.moneyFact, currency)}
                            <span className="text-xs font-normal text-slate-400">
                              {' / '}
                              {rm.totalPlan > 0 ? formatMoney(rm.totalPlan, currency) : '—'}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-400 font-sans">
                            Сыр + Рыба + Прочее
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[11px] text-slate-500 font-sans">
                            Выполнение ден. плана
                          </div>
                          <div
                            className={`text-sm font-semibold ${completionTextColor(
                              repPlanPct,
                              rm.totalPlan > 0
                            )}`}
                          >
                            {rm.totalPlan > 0
                              ? `${formatPercent(repPlanPct)} (${formatSignedMoney(rm.moneyDeviation, currency)})`
                              : '—'}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[11px] text-slate-500 font-sans">План Арай (кг)</div>
                          <div className="text-sm font-semibold text-slate-900">
                            {formatNumber(rm.arayFactKg)} / {formatNumber(rm.arayPlanKg)} кг
                          </div>
                          <div
                            className={`text-[10px] font-semibold ${completionTextColor(
                              rm.arayPlanPct,
                              rm.arayPlanKg > 0
                            )}`}
                          >
                            {rm.arayPlanKg > 0 ? formatPercent(rm.arayPlanPct) : '—'}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* 4-row category structure table */}
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead className="text-[11px] text-slate-500 border-b border-slate-100 bg-white">
                          <tr>
                            <th className="px-5 py-2.5 text-left font-medium w-[260px]">
                              Категория / Подпапка
                            </th>
                            <th className="px-4 py-2.5 text-right font-medium">Продажи</th>
                            <th className="px-4 py-2.5 text-right font-medium">План</th>
                            <th className="px-4 py-2.5 text-right font-medium">Выполнение</th>
                            <th className="px-5 py-2.5 text-right font-medium w-[210px]">
                              Килограммы / Доля / График
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {/* 1. Арай (expandable, plan in kg, includes Арай Акция) */}
                          <Fragment>
                            <tr className="hover:bg-blue-50/40 transition-colors">
                              <td className="px-5 py-3">
                                <button
                                  type="button"
                                  onClick={() => toggleExpand(rm.repId, 'aray')}
                                  aria-expanded={arayExpanded}
                                  className="inline-flex items-center gap-2 font-semibold text-slate-900 hover:text-blue-700 cursor-pointer text-left"
                                >
                                  {arayExpanded ? (
                                    <ChevronDown className="w-4 h-4 text-blue-700 shrink-0" />
                                  ) : (
                                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                                  )}
                                  <span>
                                    <span>1. Арай</span>
                                    <span className="block text-[11px] font-normal text-slate-500">
                                      Вкл. «Арай Акция»
                                      {aray.arayPromoSales > 0
                                        ? ` (${formatMoney(aray.arayPromoSales, currency)})`
                                        : ''}
                                    </span>
                                  </span>
                                </button>
                              </td>
                              <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                                {formatMoney(aray.sales, currency)}
                              </td>
                              <td className="px-4 py-3 text-right whitespace-nowrap">
                                {renderPlanCell(
                                  aray.planKey,
                                  `${rm.fullName} — Арай (кг)`,
                                  aray.plan,
                                  'kg'
                                )}
                              </td>
                              <td
                                className={`px-4 py-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${completionTextColor(
                                  aray.planPct,
                                  aray.plan > 0
                                )}`}
                              >
                                {aray.plan > 0 ? formatPercent(aray.planPct) : '—'}
                                {aray.plan > 0 && (
                                  <span
                                    className={`block text-[11px] font-normal ${
                                      aray.deviation >= 0 ? 'text-emerald-700' : 'text-red-700'
                                    }`}
                                  >
                                    {formatSignedKg(aray.deviation)} ({formatSignedPercent(aray.deviationPct)})
                                  </span>
                                )}
                              </td>
                              <td className="px-5 py-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                                {formatNumber(aray.kg)} кг
                                {aray.plan > 0 ? (
                                  <div className="text-[11px] mt-0.5 space-y-0.5">
                                    <div className={`font-semibold ${getForecastTextClass(aray.forecastTone)}`}>
                                      Прогн.: {formatNumber(aray.forecast)} кг ({formatPercent(aray.forecastPct, 0)})
                                    </div>
                                    {aray.planDone ? (
                                      <span className="inline-flex px-1.5 py-0.5 text-[10px] font-sans font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                                        План выполнен
                                      </span>
                                    ) : (
                                      <div className="text-slate-500">
                                        План/день: {formatNumber(aray.dailyPlan)} кг
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <span className="block text-[11px] text-slate-400">
                                    Доля: {formatPercent(aray.shareInTotalPct)}
                                  </span>
                                )}
                              </td>
                            </tr>

                            {arayExpanded && (
                              <tr className="bg-slate-50/60">
                                <td colSpan={5} className="p-0">
                                  <div className="px-10 py-3 border-t border-slate-100">
                                    <table className="w-full text-xs">
                                      <thead className="text-slate-500 border-b border-slate-200">
                                        <tr>
                                          <th className="py-2 text-left font-medium">
                                            Подпапка Арай
                                          </th>
                                          <th className="py-2 px-3 text-right font-medium">
                                            Продажи
                                          </th>
                                          <th className="py-2 px-3 text-right font-medium">
                                            План (кг)
                                          </th>
                                          <th className="py-2 px-3 text-right font-medium">
                                            Факт (кг)
                                          </th>
                                          <th className="py-2 px-3 text-right font-medium">
                                            Прогноз (кг)
                                          </th>
                                          <th className="py-2 px-3 text-right font-medium">
                                            План на день
                                          </th>
                                          <th className="py-2 text-right font-medium">
                                            Выполнение
                                          </th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-200/60">
                                        {aray.subcategories.map((sub) => (
                                          <tr key={sub.key} className="hover:bg-white/70">
                                            <td className="py-2 font-medium text-slate-800">
                                              {sub.label}
                                            </td>
                                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                                              {formatMoney(sub.sales, currency)}
                                            </td>
                                            <td className="py-2 px-3 text-right whitespace-nowrap">
                                              {renderPlanCell(
                                                sub.planKey,
                                                `${rm.fullName} — Арай / ${sub.label} (кг)`,
                                                sub.plan,
                                                'kg'
                                              )}
                                            </td>
                                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                                              {formatNumber(sub.kg)} кг
                                            </td>
                                            <td
                                              className={`py-2 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                                                sub.plan > 0
                                                  ? getForecastTextClass(sub.forecastTone)
                                                  : 'text-slate-400'
                                              }`}
                                            >
                                              {sub.plan > 0
                                                ? `${formatNumber(sub.forecast)} кг (${formatPercent(
                                                    sub.forecastPct,
                                                    0
                                                  )})`
                                                : '—'}
                                            </td>
                                            <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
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
                                              className={`py-2 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${completionTextColor(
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
                                </td>
                              </tr>
                            )}
                          </Fragment>

                          {/* 2. Сыр */}
                          <tr className="hover:bg-slate-50/70 transition-colors">
                            <td className="px-5 py-3 pl-11 font-semibold text-slate-900">
                              2. Сыр
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                              {formatMoney(cheese.sales, currency)}
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              {renderPlanCell(
                                cheese.planKey,
                                `${rm.fullName} — Сыр`,
                                cheese.plan,
                                'money'
                              )}
                            </td>
                            <td
                              className={`px-4 py-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${completionTextColor(
                                cheese.planPct,
                                cheese.plan > 0
                              )}`}
                            >
                              {cheese.plan > 0 ? formatPercent(cheese.planPct) : '—'}
                              {cheese.plan > 0 && (
                                <span
                                  className={`block text-[11px] font-normal ${
                                    cheese.deviation >= 0 ? 'text-emerald-700' : 'text-red-700'
                                  }`}
                                >
                                  {formatSignedMoney(cheese.deviation, currency)} ({formatSignedPercent(cheese.deviationPct)})
                                </span>
                              )}
                            </td>
                            <td className="px-5 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                              {cheese.plan > 0 ? (
                                <div className="space-y-0.5 text-[11px]">
                                  <div className={`font-semibold ${getForecastTextClass(cheese.forecastTone)}`}>
                                    Прогн.: {formatMoney(cheese.forecast, currency, true)} ({formatPercent(cheese.forecastPct, 0)})
                                  </div>
                                  {cheese.planDone ? (
                                    <span className="inline-flex px-1.5 py-0.5 text-[10px] font-sans font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                                      План выполнен
                                    </span>
                                  ) : (
                                    <div className="text-slate-500">
                                      План/день: {formatMoney(cheese.dailyPlan, currency, true)}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                renderInlineBarChart(
                                  cheese.sales,
                                  cheese.plan,
                                  cheese.planPct,
                                  rm.totalSales
                                )
                              )}
                            </td>
                          </tr>

                          {/* 3. Рыба */}
                          <tr className="hover:bg-slate-50/70 transition-colors">
                            <td className="px-5 py-3 pl-11 font-semibold text-slate-900">
                              3. Рыба
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                              {formatMoney(fish.sales, currency)}
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              {renderPlanCell(
                                fish.planKey,
                                `${rm.fullName} — Рыба`,
                                fish.plan,
                                'money'
                              )}
                            </td>
                            <td
                              className={`px-4 py-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${completionTextColor(
                                fish.planPct,
                                fish.plan > 0
                              )}`}
                            >
                              {fish.plan > 0 ? formatPercent(fish.planPct) : '—'}
                              {fish.plan > 0 && (
                                <span
                                  className={`block text-[11px] font-normal ${
                                    fish.deviation >= 0 ? 'text-emerald-700' : 'text-red-700'
                                  }`}
                                >
                                  {formatSignedMoney(fish.deviation, currency)} ({formatSignedPercent(fish.deviationPct)})
                                </span>
                              )}
                            </td>
                            <td className="px-5 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                              {fish.plan > 0 ? (
                                <div className="space-y-0.5 text-[11px]">
                                  <div className={`font-semibold ${getForecastTextClass(fish.forecastTone)}`}>
                                    Прогн.: {formatMoney(fish.forecast, currency, true)} ({formatPercent(fish.forecastPct, 0)})
                                  </div>
                                  {fish.planDone ? (
                                    <span className="inline-flex px-1.5 py-0.5 text-[10px] font-sans font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                                      План выполнен
                                    </span>
                                  ) : (
                                    <div className="text-slate-500">
                                      План/день: {formatMoney(fish.dailyPlan, currency, true)}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                renderInlineBarChart(
                                  fish.sales,
                                  fish.plan,
                                  fish.planPct,
                                  rm.totalSales
                                )
                              )}
                            </td>
                          </tr>

                          {/* 4. Прочее (expandable) */}
                          <Fragment>
                            <tr className="hover:bg-blue-50/40 transition-colors">
                              <td className="px-5 py-3">
                                <button
                                  type="button"
                                  onClick={() => toggleExpand(rm.repId, 'other')}
                                  aria-expanded={otherExpanded}
                                  className="inline-flex items-center gap-2 font-semibold text-slate-900 hover:text-blue-700 cursor-pointer text-left"
                                >
                                  {otherExpanded ? (
                                    <ChevronDown className="w-4 h-4 text-blue-700 shrink-0" />
                                  ) : (
                                    <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                                  )}
                                  <span>
                                    <span>4. Прочее</span>
                                    <span className="block text-[11px] font-normal text-slate-500">
                                      HORECA, Шашлыки, Масло, Индейка, Говядина
                                    </span>
                                  </span>
                                </button>
                              </td>
                              <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                                {formatMoney(other.sales, currency)}
                              </td>
                              <td className="px-4 py-3 text-right whitespace-nowrap">
                                {renderPlanCell(
                                  other.planKey,
                                  `${rm.fullName} — Прочее`,
                                  other.plan,
                                  'money'
                                )}
                              </td>
                              <td
                                className={`px-4 py-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${completionTextColor(
                                  other.planPct,
                                  other.plan > 0
                                )}`}
                              >
                                {other.plan > 0 ? formatPercent(other.planPct) : '—'}
                                {other.plan > 0 && (
                                  <span
                                    className={`block text-[11px] font-normal ${
                                      other.deviation >= 0 ? 'text-emerald-700' : 'text-red-700'
                                    }`}
                                  >
                                    {formatSignedMoney(other.deviation, currency)} ({formatSignedPercent(other.deviationPct)})
                                  </span>
                                )}
                              </td>
                              <td className="px-5 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                                {other.plan > 0 ? (
                                  <div className="space-y-0.5 text-[11px]">
                                    <div className={`font-semibold ${getForecastTextClass(other.forecastTone)}`}>
                                      Прогн.: {formatMoney(other.forecast, currency, true)} ({formatPercent(other.forecastPct, 0)})
                                    </div>
                                    {other.planDone ? (
                                      <span className="inline-flex px-1.5 py-0.5 text-[10px] font-sans font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                                        План выполнен
                                      </span>
                                    ) : (
                                      <div className="text-slate-500">
                                        План/день: {formatMoney(other.dailyPlan, currency, true)}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <>
                                    <span className="text-blue-700">{formatPercent(other.shareInTotalPct)}</span>
                                    <span className="block text-[11px] text-slate-400">
                                      доля в общих продажах
                                    </span>
                                  </>
                                )}
                              </td>
                            </tr>

                            {otherExpanded && (
                              <tr className="bg-slate-50/60">
                                <td colSpan={5} className="p-0">
                                  <div className="px-10 py-3 border-t border-slate-100">
                                    <table className="w-full text-xs">
                                      <thead className="text-slate-500 border-b border-slate-200">
                                        <tr>
                                          <th className="py-2 text-left font-medium">
                                            Подпапка Прочее
                                          </th>
                                          <th className="py-2 px-3 text-right font-medium">
                                            Сумма продаж
                                          </th>
                                          <th className="py-2 px-3 text-right font-medium">План</th>
                                          <th className="py-2 px-3 text-right font-medium">Прогноз</th>
                                          <th className="py-2 px-3 text-right font-medium">
                                            План на день
                                          </th>
                                          <th className="py-2 text-right font-medium">
                                            Выполнение
                                          </th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-200/60">
                                        {other.subcategories.map((sub) => (
                                          <tr key={sub.key} className="hover:bg-white/70">
                                            <td className="py-2 font-medium text-slate-800">
                                              {sub.label}
                                            </td>
                                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                                              {formatMoney(sub.sales, currency)}
                                            </td>
                                            <td className="py-2 px-3 text-right whitespace-nowrap">
                                              {renderPlanCell(
                                                sub.planKey,
                                                `${rm.fullName} — Прочее / ${sub.label}`,
                                                sub.plan,
                                                'money'
                                              )}
                                            </td>
                                            <td
                                              className={`py-2 px-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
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
                                            <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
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
                                              className={`py-2 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${completionTextColor(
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
                                </td>
                              </tr>
                            )}
                          </Fragment>

                          {/* 5. Россия (all remaining sales, measured in money) */}
                          <tr className="hover:bg-slate-50/70 transition-colors">
                            <td className="px-5 py-3 pl-11">
                              <span className="font-semibold text-slate-900">5. Россия</span>
                              <span className="block text-[11px] font-normal text-slate-500">
                                Остальные позиции, в деньгах
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                              {formatMoney(russia.sales, currency)}
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              {renderPlanCell(
                                russia.planKey,
                                `${rm.fullName} — Россия`,
                                russia.plan,
                                'money'
                              )}
                            </td>
                            <td
                              className={`px-4 py-3 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${completionTextColor(
                                russia.planPct,
                                russia.plan > 0
                              )}`}
                            >
                              {russia.plan > 0 ? formatPercent(russia.planPct) : '—'}
                            </td>
                            <td className="px-5 py-3 text-right font-mono tabular-nums text-blue-700 whitespace-nowrap">
                              {formatPercent(russia.shareInTotalPct)}
                              <span className="block text-[11px] text-slate-400">
                                доля в общих продажах
                              </span>
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Other Tabs */}
        <div className="overflow-x-auto">
          {tab === 'groups' &&
            (filteredGroups.length === 0 ? (
              <EmptySalesState
                title="Данные по группам товаров пока не загружены"
                onUpload={() => onOpenImport('sales')}
              />
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-5 py-3 text-left font-medium">Группа товаров</th>
                    <th className="px-5 py-3 text-right font-medium">Продажи</th>
                    <th className="px-5 py-3 text-right font-medium">Доля</th>
                    <th className="px-5 py-3 text-right font-medium">Количество</th>
                    <th className="px-5 py-3 text-right font-medium">Клиентов</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredGroups.map((g) => (
                    <tr key={g.group} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-5 py-3.5 font-medium text-slate-900">{g.group}</td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums font-medium text-slate-900">
                        {formatMoney(g.sales, currency)}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums text-blue-700">
                        {formatPercent(g.sharePct)}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-700">
                        {formatNumber(g.quantity)}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-700">
                        {g.clientsCount}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}

          {tab === 'clients' &&
            (filteredClients.length === 0 ? (
              <EmptySalesState
                title="Продажи по клиентам появятся после загрузки Excel"
                onUpload={() => onOpenImport('sales')}
              />
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-5 py-3 text-left font-medium">Клиент</th>
                    <th className="px-5 py-3 text-left font-medium">Торговый представитель</th>
                    <th className="px-5 py-3 text-right font-medium">Продажи</th>
                    <th className="px-5 py-3 text-right font-medium">Доля</th>
                    <th className="px-5 py-3 text-right font-medium">Кол-во</th>
                    <th className="px-5 py-3 text-right font-medium">Заказов</th>
                    <th className="px-5 py-3 text-left font-medium">Последняя дата</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredClients.slice(0, 300).map((c) => (
                    <tr
                      key={`${c.repId}_${c.clientName}`}
                      className="hover:bg-slate-50/70 transition-colors"
                    >
                      <td className="px-5 py-3.5 font-medium text-slate-900">{c.clientName}</td>
                      <td className="px-5 py-3.5 text-slate-600">{c.repName}</td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums font-medium text-slate-900">
                        {formatMoney(c.sales, currency)}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums text-blue-700">
                        {formatPercent(c.sharePct)}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-700">
                        {formatNumber(c.quantity)}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-600">
                        {c.orderCount}
                      </td>
                      <td className="px-5 py-3.5 font-mono text-xs tabular-nums text-slate-600">
                        {formatDateRu(c.lastDate)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}

          {tab === 'plan' && (
            <div className="divide-y divide-slate-100">
              {filteredReps.map((r) => {
                const diff = r.moneyFact - r.plan;
                const barWidth = r.plan > 0 ? Math.min(100, Math.max(0, r.planPct)) : 0;
                return (
                  <div
                    key={r.repId}
                    className="px-5 py-4 flex flex-col lg:flex-row lg:items-center gap-4 hover:bg-slate-50/60 transition-colors"
                  >
                    <div className="w-full lg:w-64 shrink-0">
                      <div className="text-sm font-semibold text-slate-900">{r.fullName}</div>
                      <div className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                        Денежный план: {formatMoney(r.plan, currency)}
                      </div>
                      <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                        Арай: {formatNumber(r.arayFactKg)} / {formatNumber(r.arayPlanKg)} кг (
                        {r.arayPlanKg > 0 ? formatPercent(r.arayPlanPct) : '—'})
                      </div>
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="h-3 w-full bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            r.plan === 0
                              ? 'bg-slate-300'
                              : completionBarColor(r.planPct, true)
                          }`}
                          style={{ width: `${barWidth}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between lg:justify-end gap-6 lg:w-[440px] shrink-0 text-xs font-mono tabular-nums">
                      <div className="text-right">
                        <div className="text-slate-900 font-semibold text-sm">
                          {formatMoney(r.moneyFact, currency)}
                        </div>
                        <div
                          className={
                            diff >= 0 && r.plan > 0 ? 'text-emerald-700' : 'text-slate-500'
                          }
                        >
                          {r.plan === 0
                            ? 'План не задан'
                            : diff >= 0
                            ? `+${formatMoney(diff, currency)}`
                            : formatMoney(diff, currency)}
                        </div>
                        {r.plan > 0 && (
                          <div className="text-[11px] flex items-center justify-end gap-1.5 mt-0.5">
                            <span className={`font-semibold ${getForecastTextClass(r.forecastTone)}`}>
                              Прогн.: {formatMoney(r.forecast, currency, true)} ({formatPercent(r.forecastPct, 0)})
                            </span>
                            {r.planDone ? (
                              <span className="px-1.5 py-0.5 text-[10px] font-sans font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                                План выполнен
                              </span>
                            ) : (
                              <span className="text-slate-500">
                                · {formatMoney(r.dailyPlan, currency, true)}/дн.
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="w-16 text-right text-sm font-bold text-slate-900">
                        {r.plan > 0 ? formatPercent(r.planPct) : '—'}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {tab === 'imports' &&
            (periodImports.length === 0 ? (
              <EmptySalesState
                title="История загрузок пуста"
                onUpload={() => onOpenImport('sales')}
              />
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-5 py-3 text-left font-medium">Файл</th>
                    <th className="px-5 py-3 text-left font-medium">Тип</th>
                    <th className="px-5 py-3 text-left font-medium">Период</th>
                    <th className="px-5 py-3 text-right font-medium">Строк</th>
                    <th className="px-5 py-3 text-right font-medium">Сумма</th>
                    <th className="px-5 py-3 text-right font-medium">Действие</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {periodImports.map((imp) => (
                    <tr key={imp.id} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3.5 font-medium text-slate-900">{imp.fileName}</td>
                      <td className="px-5 py-3.5 text-slate-600">
                        {imp.importType === 'sales' ? 'Продажи' : 'Планы'}
                      </td>
                      <td className="px-5 py-3.5 text-slate-600">{getPeriodLabel(imp.period)}</td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-700">
                        {imp.rowCount}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono tabular-nums font-medium text-slate-900">
                        {formatMoney(imp.totalAmount, currency)}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <button
                          type="button"
                          disabled={deletingId === imp.id}
                          onClick={() => void handleDelete(imp)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 rounded-md transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {deletingId === imp.id ? 'Удаление…' : 'Удалить'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
        </div>
      </div>
    </div>
  );
}

function EmptySalesState({ title, onUpload }: { title: string; onUpload: () => void }) {
  return (
    <div className="p-14 text-center flex flex-col items-center">
      <FileSpreadsheet className="w-8 h-8 text-slate-400 mb-3" />
      <div className="text-sm font-semibold text-slate-900 mb-1">{title}</div>
      <p className="text-xs text-slate-500 max-w-sm mb-5 leading-relaxed">
        Нажмите «Загрузить Excel», чтобы импортировать реальные продажи из 1С и автоматически
        построить структуру по ТП, категориям и клиентам.
      </p>
      <button
        type="button"
        onClick={onUpload}
        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Upload className="w-4 h-4" />
        Загрузить Excel
      </button>
    </div>
  );
}
