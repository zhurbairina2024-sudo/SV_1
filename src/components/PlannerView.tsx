import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  History,
  RefreshCw,
  Search,
  User as UserIcon,
  X,
} from 'lucide-react';
import { syncDebtControlsFromReceivables, updateDebtControl } from '../lib/db';
import {
  daysBetweenIso,
  formatDateRu,
  formatMoney,
  formatNumber,
  getPeriodLabel,
} from '../lib/format';
import { getTodayIsoLocal } from '../lib/workdays';
import {
  type CurrencyCode,
  DEBT_EVENT_LABELS,
  DEBT_LIMITS,
  DEBT_STATUS_META,
  DEBT_STATUS_ORDER,
  type DebtControlRecord,
  type DebtHistoryEvent,
  type DebtStatus,
  type ReceivableRecord,
  type SalesRep,
} from '../types/crm';

type PlannerTab = 'control' | 'meeting' | 'problems';
type PromiseFilter = 'all' | 'with_promise' | 'broken' | 'upcoming' | 'none';

interface PlannerViewProps {
  uid: string;
  period: string;
  currency: CurrencyCode;
  actorName: string;
  reps: SalesRep[];
  receivables: ReceivableRecord[];
  debtControls: DebtControlRecord[];
  debtHistory: DebtHistoryEvent[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
  onOpenImport: (type: 'receivables') => void;
}

interface TrafficLight {
  colorDot: string;
  textClass: string;
  label: string;
  promiseAlert: string | null;
  effectivePromiseOverdueDays: number;
}

function getDebtTrafficLight(record: DebtControlRecord, todayIso: string): TrafficLight {
  const hasPromise = Boolean(record.promisedPaymentDate);
  const promiseExpired =
    hasPromise &&
    record.promisedPaymentDate < todayIso &&
    record.currentDebt > 0 &&
    record.status !== 'paid';
  const promiseOverdueDays = promiseExpired
    ? Math.max(1, daysBetweenIso(record.promisedPaymentDate, todayIso))
    : 0;
  const promiseAlert = promiseExpired ? `Обещание не выполнено (+${promiseOverdueDays} дн.)` : null;

  if (record.status === 'paid' || record.currentDebt <= 0) {
    return {
      colorDot: 'bg-emerald-500',
      textClass: 'text-emerald-700',
      label: 'Оплачено',
      promiseAlert: null,
      effectivePromiseOverdueDays: 0,
    };
  }
  if (record.status === 'problem') {
    return {
      colorDot: 'bg-slate-900',
      textClass: 'text-slate-900',
      label: 'Проблемный клиент',
      promiseAlert,
      effectivePromiseOverdueDays: promiseOverdueDays,
    };
  }
  if (promiseOverdueDays > 7 || record.overdueDays > 7 || (promiseExpired && record.overdueDays > 7)) {
    return {
      colorDot: 'bg-red-600',
      textClass: 'text-red-700',
      label: 'Просрочено более 7 дней',
      promiseAlert,
      effectivePromiseOverdueDays: promiseOverdueDays,
    };
  }
  if (promiseOverdueDays > 0 || record.overdueDays > 0) {
    return {
      colorDot: 'bg-orange-500',
      textClass: 'text-orange-700',
      label: 'Просрочено до 7 дней',
      promiseAlert,
      effectivePromiseOverdueDays: promiseOverdueDays,
    };
  }
  if (hasPromise && record.promisedPaymentDate >= todayIso) {
    return {
      colorDot: 'bg-amber-400',
      textClass: 'text-amber-700',
      label: 'Обещание ещё не наступило',
      promiseAlert: null,
      effectivePromiseOverdueDays: 0,
    };
  }
  return {
    colorDot: 'bg-blue-400',
    textClass: 'text-slate-600',
    label: 'На контроле',
    promiseAlert: null,
    effectivePromiseOverdueDays: 0,
  };
}

export function PlannerView({
  uid,
  period,
  currency,
  actorName,
  reps,
  receivables,
  debtControls,
  debtHistory,
  onRefresh,
  onNotify,
  onOpenImport,
}: PlannerViewProps) {
  const [tab, setTab] = useState<PlannerTab>('control');
  const [search, setSearch] = useState('');
  const [repFilter, setRepFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<DebtStatus | 'all'>('all');
  const [minDebt, setMinDebt] = useState<string>('');
  const [minOverdueDays, setMinOverdueDays] = useState<string>('');
  const [promiseFilter, setPromiseFilter] = useState<PromiseFilter>('all');
  const [problemOverdueThreshold, setProblemOverdueThreshold] = useState<number>(14);

  const [syncing, setSyncing] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Drawer form state
  const [editStatus, setEditStatus] = useState<DebtStatus>('new');
  const [editComment, setEditComment] = useState('');
  const [editRepReply, setEditRepReply] = useState('');
  const [editReason, setEditReason] = useState('');
  const [editPromisedDate, setEditPromisedDate] = useState('');
  const [editActualPaymentDate, setEditActualPaymentDate] = useState('');
  const [editDiscussed, setEditDiscussed] = useState(false);
  const [savingCard, setSavingCard] = useState(false);

  const todayIso = getTodayIsoLocal();
  const periodReceivables = useMemo(
    () => receivables.filter((r) => r.period === period),
    [receivables, period]
  );

  const openClientCard = (record: DebtControlRecord) => {
    setSelectedId(record.id);
    setEditStatus(record.status);
    setEditComment(record.comment || '');
    setEditRepReply(record.repReply || '');
    setEditReason(record.unpaidReason || '');
    setEditPromisedDate(record.promisedPaymentDate || '');
    setEditActualPaymentDate(record.actualPaymentDate || '');
    setEditDiscussed(Boolean(record.discussedInMeeting));
  };

  const selectedRecord = useMemo(
    () => debtControls.find((c) => c.id === selectedId) || null,
    [debtControls, selectedId]
  );

  const selectedHistory = useMemo(
    () => (selectedId ? debtHistory.filter((h) => h.controlId === selectedId) : []),
    [debtHistory, selectedId]
  );

  const handleSyncFromReceivables = async () => {
    if (periodReceivables.length === 0) {
      onNotify(`За ${getPeriodLabel(period)} нет загруженной дебиторской задолженности.`);
      return;
    }
    setSyncing(true);
    try {
      const res = await syncDebtControlsFromReceivables({
        uid,
        receivables: periodReceivables,
        reps,
        period,
        actorName,
        existingControls: debtControls,
        markMissingAsPaid: debtControls.length > 0,
      });
      await onRefresh();
      onNotify(
        `Планёрка обновлена: новых ${res.createdCount}, обновлено ${res.updatedCount}` +
          (res.paidCount > 0 ? `, оплачено ${res.paidCount}` : '') +
          (res.brokenPromisesCount > 0 ? `, сорвано обещаний ${res.brokenPromisesCount}` : '')
      );
    } finally {
      setSyncing(false);
    }
  };

  const handleToggleDiscussed = async (record: DebtControlRecord, nextChecked: boolean) => {
    setTogglingId(record.id);
    try {
      await updateDebtControl({
        uid,
        existing: record,
        patch: { discussedInMeeting: nextChecked },
        actorName,
        todayIso,
      });
      await onRefresh();
      if (selectedId === record.id) {
        setEditDiscussed(nextChecked);
      }
      onNotify(
        nextChecked
          ? `«${record.clientName}» отмечен как обсуждённый на планёрке (${formatDateRu(todayIso)})`
          : `Снята отметка обсуждения для «${record.clientName}»`
      );
    } finally {
      setTogglingId(null);
    }
  };

  const handleSaveCard = async () => {
    if (!selectedRecord) return;
    setSavingCard(true);
    try {
      await updateDebtControl({
        uid,
        existing: selectedRecord,
        patch: {
          status: editStatus,
          comment: editComment,
          repReply: editRepReply,
          unpaidReason: editReason,
          promisedPaymentDate: editPromisedDate,
          actualPaymentDate: editActualPaymentDate,
          discussedInMeeting: editDiscussed,
        },
        actorName,
        todayIso,
      });
      await onRefresh();
      onNotify(`Сохранена карточка клиента «${selectedRecord.clientName}»`);
    } finally {
      setSavingCard(false);
    }
  };

  // Summary KPIs
  const summaryStats = useMemo(() => {
    const active = debtControls.filter((c) => c.currentDebt > 0 && c.status !== 'paid');
    const totalActiveDebt = active.reduce((acc, c) => acc + c.currentDebt, 0);
    const brokenPromises = active.filter(
      (c) => c.promiseBroken || (c.promisedPaymentDate && c.promisedPaymentDate < todayIso)
    ).length;
    const problemCount = active.filter((c) => c.status === 'problem').length;
    const discussedCount = active.filter((c) => c.discussedInMeeting).length;
    const paidCount = debtControls.filter((c) => c.status === 'paid' || c.currentDebt <= 0).length;
    return {
      activeCount: active.length,
      totalActiveDebt,
      brokenPromises,
      problemCount,
      discussedCount,
      paidCount,
    };
  }, [debtControls, todayIso]);

  const repOptions = useMemo(() => {
    const map = new Map<string, string>();
    reps.forEach((r) => map.set(r.id, r.fullName));
    debtControls.forEach((c) => map.set(c.repId, c.repName));
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1], 'ru'));
  }, [reps, debtControls]);

  const q = search.trim().toLowerCase();

  const controlRows = useMemo(() => {
    return debtControls
      .filter((c) => {
        if (repFilter !== 'all' && c.repId !== repFilter) return false;
        if (statusFilter !== 'all' && c.status !== statusFilter) return false;
        if (
          q &&
          !c.clientName.toLowerCase().includes(q) &&
          !c.repName.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aPaid = a.status === 'paid' || a.currentDebt <= 0 ? 1 : 0;
        const bPaid = b.status === 'paid' || b.currentDebt <= 0 ? 1 : 0;
        if (aPaid !== bPaid) return aPaid - bPaid;
        return b.currentDebt - a.currentDebt;
      });
  }, [debtControls, repFilter, statusFilter, q]);

  const meetingRows = useMemo(() => {
    const minDebtNum = Number(minDebt.replace(/\s+/g, '')) || 0;
    const minOverdueNum = Number(minOverdueDays) || 0;

    return debtControls
      .filter((c) => {
        // Meeting tab shows only clients requiring discussion (exclude fully paid unless flagged problem)
        if (c.status === 'paid' && c.currentDebt <= 0) return false;
        if (repFilter !== 'all' && c.repId !== repFilter) return false;
        if (statusFilter !== 'all' && c.status !== statusFilter) return false;
        if (minDebtNum > 0 && c.currentDebt < minDebtNum) return false;
        if (minOverdueNum > 0) {
          const light = getDebtTrafficLight(c, todayIso);
          const effectiveOverdue = Math.max(c.overdueDays, light.effectivePromiseOverdueDays);
          if (effectiveOverdue < minOverdueNum) return false;
        }
        if (promiseFilter !== 'all') {
          const hasPromise = Boolean(c.promisedPaymentDate);
          const expired = hasPromise && c.promisedPaymentDate < todayIso;
          if (promiseFilter === 'with_promise' && !hasPromise) return false;
          if (promiseFilter === 'broken' && !expired && !c.promiseBroken) return false;
          if (promiseFilter === 'upcoming' && (!hasPromise || expired)) return false;
          if (promiseFilter === 'none' && hasPromise) return false;
        }
        if (
          q &&
          !c.clientName.toLowerCase().includes(q) &&
          !c.repName.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aLight = getDebtTrafficLight(a, todayIso);
        const bLight = getDebtTrafficLight(b, todayIso);
        const aBroken = aLight.promiseAlert ? 1 : 0;
        const bBroken = bLight.promiseAlert ? 1 : 0;
        if (aBroken !== bBroken) return bBroken - aBroken;
        if (a.discussedInMeeting !== b.discussedInMeeting) {
          return a.discussedInMeeting ? 1 : -1;
        }
        return b.currentDebt - a.currentDebt;
      });
  }, [debtControls, repFilter, statusFilter, minDebt, minOverdueDays, promiseFilter, q, todayIso]);

  // Problem clients automatic segments
  const problemSegments = useMemo(() => {
    const active = debtControls.filter((c) => c.currentDebt > 0 && c.status !== 'paid');
    const persistentOverdue = active
      .filter((c) => c.overdueUploadsCount >= 2 || c.status === 'problem')
      .sort((a, b) => b.overdueUploadsCount - a.overdueUploadsCount || b.currentDebt - a.currentDebt);
    const repeatPromises = active
      .filter((c) => c.promiseCount >= 2)
      .sort((a, b) => b.promiseCount - a.promiseCount || b.currentDebt - a.currentDebt);
    const overdueOverN = active
      .filter((c) => {
        const light = getDebtTrafficLight(c, todayIso);
        return Math.max(c.overdueDays, light.effectivePromiseOverdueDays) >= problemOverdueThreshold;
      })
      .sort((a, b) => b.overdueDays - a.overdueDays || b.currentDebt - a.currentDebt);
    const largestDebts = [...active].sort((a, b) => b.currentDebt - a.currentDebt).slice(0, 10);
    const mostBrokenPromises = debtControls
      .filter((c) => c.brokenPromisesCount > 0 || c.promiseBroken)
      .sort((a, b) => b.brokenPromisesCount - a.brokenPromisesCount || b.currentDebt - a.currentDebt);

    return {
      persistentOverdue,
      repeatPromises,
      overdueOverN,
      largestDebts,
      mostBrokenPromises,
    };
  }, [debtControls, problemOverdueThreshold, todayIso]);

  return (
    <div className="space-y-6">
      {/* Header & KPI Strip */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-6">
          <div>
            <div className="text-xs text-slate-500">Активная дебиторка на контроле</div>
            <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums mt-0.5">
              {formatMoney(summaryStats.totalActiveDebt, currency)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Клиентов в работе: {summaryStats.activeCount} · Оплачено: {summaryStats.paidCount}
            </div>
          </div>
          <div className="h-10 w-px bg-slate-200 hidden sm:block" />
          <div>
            <div className="text-xs text-slate-500">Обещание не выполнено</div>
            <div
              className={`font-mono text-xl font-bold tabular-nums mt-0.5 ${
                summaryStats.brokenPromises > 0 ? 'text-red-700' : 'text-emerald-700'
              }`}
            >
              {summaryStats.brokenPromises}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">Требуют разбора</div>
          </div>
          <div className="h-10 w-px bg-slate-200 hidden sm:block" />
          <div>
            <div className="text-xs text-slate-500">Обсудили на планёрке</div>
            <div className="font-mono text-xl font-bold text-blue-700 tabular-nums mt-0.5">
              {summaryStats.discussedCount} / {summaryStats.activeCount}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Проблемных: {summaryStats.problemCount}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={syncing || periodReceivables.length === 0}
            onClick={() => void handleSyncFromReceivables()}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 disabled:bg-slate-100 disabled:text-slate-400 border border-blue-200 disabled:border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Синхронизация…' : 'Обновить из дебиторки'}
          </button>
          <button
            type="button"
            onClick={() => onOpenImport('receivables')}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Загрузить Excel
          </button>
        </div>
      </div>

      {/* Color legend */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-slate-600 px-1">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
          Оплачено
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
          Обещание ещё не наступило
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-orange-500" />
          Просрочено до 7 дней
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-red-600" />
          Просрочено более 7 дней
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-slate-900" />
          Проблемный клиент
        </span>
        <span className="text-slate-400 ml-auto">
          История, комментарии и обещания сохраняются навсегда при новых загрузках Excel
        </span>
      </div>

      {/* Main Card with Tabs & Filters */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {(
              [
                ['control', `Контроль дебиторской задолженности (${controlRows.length})`],
                ['meeting', `Планёрка (${meetingRows.length})`],
                ['problems', 'Проблемные клиенты'],
              ] as Array<[PlannerTab, string]>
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

          {tab !== 'problems' && (
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Поиск клиента или ТП…"
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:ring-2 focus:ring-blue-600"
              />
            </div>
          )}
        </div>

        {/* Filters Toolbar */}
        {tab !== 'problems' && (
          <div className="px-5 py-3 bg-slate-50/60 border-b border-slate-200 flex flex-wrap items-center gap-3 text-xs">
            <select
              value={repFilter}
              onChange={(e) => setRepFilter(e.target.value)}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700"
            >
              <option value="all">Все ТП</option>
              {repOptions.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as DebtStatus | 'all')}
              className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700"
            >
              <option value="all">Все статусы</option>
              {DEBT_STATUS_ORDER.map((st) => (
                <option key={st} value={st}>
                  {DEBT_STATUS_META[st].label}
                </option>
              ))}
            </select>

            {tab === 'meeting' && (
              <>
                <select
                  value={promiseFilter}
                  onChange={(e) => setPromiseFilter(e.target.value as PromiseFilter)}
                  className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700"
                >
                  <option value="all">Все обещания</option>
                  <option value="broken">Обещание не выполнено</option>
                  <option value="upcoming">Обещание впереди</option>
                  <option value="with_promise">С датой обещания</option>
                  <option value="none">Без обещания</option>
                </select>

                <input
                  type="number"
                  min={0}
                  value={minDebt}
                  onChange={(e) => setMinDebt(e.target.value)}
                  placeholder="Долг от, тг"
                  className="w-28 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700 font-mono"
                />

                <input
                  type="number"
                  min={0}
                  value={minOverdueDays}
                  onChange={(e) => setMinOverdueDays(e.target.value)}
                  placeholder="Просрочка от, дн."
                  className="w-36 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-slate-700 font-mono"
                />
              </>
            )}

            {(repFilter !== 'all' ||
              statusFilter !== 'all' ||
              minDebt !== '' ||
              minOverdueDays !== '' ||
              promiseFilter !== 'all' ||
              search !== '') && (
              <button
                type="button"
                onClick={() => {
                  setRepFilter('all');
                  setStatusFilter('all');
                  setMinDebt('');
                  setMinOverdueDays('');
                  setPromiseFilter('all');
                  setSearch('');
                }}
                className="text-blue-700 hover:text-blue-800 font-medium cursor-pointer ml-auto"
              >
                Сбросить фильтры
              </button>
            )}
          </div>
        )}

        {/* Empty state when no cards exist yet */}
        {debtControls.length === 0 ? (
          <div className="p-14 text-center flex flex-col items-center">
            <ClipboardCheck className="w-9 h-9 text-slate-400 mb-3" />
            <div className="text-sm font-semibold text-slate-900 mb-1">
              Карточки контроля дебиторской задолженности ещё не созданы
            </div>
            <p className="text-xs text-slate-500 max-w-md mb-5 leading-relaxed">
              {periodReceivables.length > 0
                ? `В разделе «Дебиторская задолженность» уже есть ${periodReceivables.length} записей за ${getPeriodLabel(period)}. Нажмите «Обновить из дебиторки», чтобы перенести клиентов в «Планёрку».`
                : 'Загрузите файл Excel «Дебиторская задолженность» — все клиенты, суммы долга, накладные и даты отгрузки появятся здесь автоматически.'}
            </p>
            <div className="flex items-center gap-3">
              {periodReceivables.length > 0 && (
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => void handleSyncFromReceivables()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
                  Обновить из дебиторки
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenImport('receivables')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Загрузить Excel
              </button>
            </div>
          </div>
        ) : tab === 'control' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 text-left font-medium">Клиент / ТП</th>
                  <th className="px-3 py-3 text-right font-medium">Сумма долга</th>
                  <th className="px-3 py-3 text-left font-medium">Посл. отгрузка</th>
                  <th className="px-3 py-3 text-right font-medium">Накл.</th>
                  <th className="px-3 py-3 text-left font-medium">Статус</th>
                  <th className="px-3 py-3 text-left font-medium">Обещание оплаты</th>
                  <th className="px-3 py-3 text-left font-medium">Комментарий / Ответ ТП</th>
                  <th className="px-4 py-3 text-right font-medium">Карточка</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {controlRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-5 py-10 text-center text-slate-500 text-sm">
                      По выбранным фильтрам клиенты не найдены.
                    </td>
                  </tr>
                ) : (
                  controlRows.map((rec) => {
                    const light = getDebtTrafficLight(rec, todayIso);
                    const meta = DEBT_STATUS_META[rec.status];
                    return (
                      <tr
                        key={rec.id}
                        onClick={() => openClientCard(rec)}
                        className="hover:bg-blue-50/40 transition-colors cursor-pointer"
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-start gap-2.5">
                            <span
                              className={`w-2.5 h-2.5 rounded-full mt-1 shrink-0 ${light.colorDot}`}
                              title={light.label}
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 text-sm leading-snug">
                                {rec.clientName}
                              </div>
                              <div className="text-[11px] text-slate-500">{rec.repName}</div>
                              {light.promiseAlert && (
                                <div className="inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 text-[10px] font-semibold bg-red-50 text-red-700 border border-red-200 rounded">
                                  <AlertTriangle className="w-3 h-3 shrink-0" />
                                  {light.promiseAlert}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="font-bold text-slate-900 text-sm">
                            {formatMoney(rec.currentDebt, currency)}
                          </div>
                          {rec.previousDebt > 0 && rec.previousDebt !== rec.currentDebt && (
                            <div className="text-[10px] text-slate-400">
                              было {formatMoney(rec.previousDebt, currency)}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {formatDateRu(rec.lastShipmentDate)}
                          {rec.overdueDays > 0 && rec.currentDebt > 0 && (
                            <div className={`text-[10px] font-semibold ${light.textClass}`}>
                              просрочка {rec.overdueDays} дн.
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-slate-700">
                          {rec.invoicesCount}
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <span
                            className={`inline-flex px-2 py-0.5 text-[11px] font-medium border rounded-md ${meta.badgeClass}`}
                          >
                            {meta.shortLabel}
                          </span>
                        </td>
                        <td className="px-3 py-3 font-mono tabular-nums whitespace-nowrap">
                          {rec.promisedPaymentDate ? (
                            <div className={light.promiseAlert ? 'text-red-700 font-semibold' : 'text-amber-800'}>
                              {formatDateRu(rec.promisedPaymentDate)}
                            </div>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                          {rec.actualPaymentDate && (
                            <div className="text-[10px] text-emerald-700">
                              опл.: {formatDateRu(rec.actualPaymentDate)}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-3 max-w-[260px]">
                          {rec.comment && (
                            <div className="text-slate-800 truncate" title={rec.comment}>
                              {rec.comment}
                            </div>
                          )}
                          {rec.repReply && (
                            <div className="text-[11px] text-blue-700 truncate" title={rec.repReply}>
                              ТП: {rec.repReply}
                            </div>
                          )}
                          {rec.unpaidReason && (
                            <div className="text-[10px] text-slate-500 truncate">
                              Причина: {rec.unpaidReason}
                            </div>
                          )}
                          {!rec.comment && !rec.repReply && !rec.unpaidReason && (
                            <span className="text-slate-400">Нажмите для заполнения</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openClientCard(rec);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50 border border-blue-200 rounded-md cursor-pointer"
                          >
                            <History className="w-3 h-3" />
                            История
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        ) : tab === 'meeting' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 text-center font-medium w-24">Обсудили</th>
                  <th className="px-3 py-3 text-left font-medium">Клиент / ТП</th>
                  <th className="px-3 py-3 text-right font-medium">Долг</th>
                  <th className="px-3 py-3 text-left font-medium">Статус и обещание</th>
                  <th className="px-3 py-3 text-left font-medium">Ответ ТП / Причина</th>
                  <th className="px-4 py-3 text-right font-medium">Действие</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {meetingRows.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-slate-500 text-sm">
                      Нет клиентов для обсуждения по выбранным фильтрам.
                    </td>
                  </tr>
                ) : (
                  meetingRows.map((rec) => {
                    const light = getDebtTrafficLight(rec, todayIso);
                    const meta = DEBT_STATUS_META[rec.status];
                    return (
                      <tr
                        key={rec.id}
                        className={`transition-colors ${
                          rec.discussedInMeeting ? 'bg-emerald-50/30' : 'hover:bg-blue-50/30'
                        }`}
                      >
                        <td className="px-4 py-3 text-center">
                          <label className="inline-flex flex-col items-center gap-1 cursor-pointer">
                            <input
                              type="checkbox"
                              disabled={togglingId === rec.id}
                              checked={rec.discussedInMeeting}
                              onChange={(e) => void handleToggleDiscussed(rec, e.target.checked)}
                              className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600 cursor-pointer"
                              aria-label={`Обсудили на планёрке: ${rec.clientName}`}
                            />
                            {rec.lastDiscussedDate && (
                              <span className="text-[10px] font-mono text-emerald-700 whitespace-nowrap">
                                {formatDateRu(rec.lastDiscussedDate)}
                              </span>
                            )}
                          </label>
                        </td>
                        <td
                          className="px-3 py-3 cursor-pointer"
                          onClick={() => openClientCard(rec)}
                        >
                          <div className="flex items-start gap-2">
                            <span className={`w-2.5 h-2.5 rounded-full mt-1 shrink-0 ${light.colorDot}`} />
                            <div>
                              <div className="font-semibold text-slate-900 text-sm">
                                {rec.clientName}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {rec.repName}
                                {rec.overdueDays > 0 && ` · просрочка ${rec.overdueDays} дн.`}
                              </div>
                              {light.promiseAlert && (
                                <div className="inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 text-[10px] font-semibold bg-red-50 text-red-700 border border-red-200 rounded">
                                  <AlertTriangle className="w-3 h-3" />
                                  {light.promiseAlert}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums font-bold text-slate-900 text-sm whitespace-nowrap">
                          {formatMoney(rec.currentDebt, currency)}
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <span
                            className={`inline-flex px-2 py-0.5 text-[11px] font-medium border rounded-md ${meta.badgeClass}`}
                          >
                            {meta.shortLabel}
                          </span>
                          {rec.promisedPaymentDate && (
                            <div
                              className={`text-[11px] font-mono mt-1 ${
                                light.promiseAlert ? 'text-red-700 font-semibold' : 'text-amber-800'
                              }`}
                            >
                              до {formatDateRu(rec.promisedPaymentDate)}
                            </div>
                          )}
                        </td>
                        <td
                          className="px-3 py-3 max-w-[280px] cursor-pointer"
                          onClick={() => openClientCard(rec)}
                        >
                          {rec.repReply ? (
                            <div className="text-slate-800 line-clamp-2">{rec.repReply}</div>
                          ) : (
                            <div className="text-slate-400">Ответ ТП не внесён</div>
                          )}
                          {rec.unpaidReason && (
                            <div className="text-[11px] text-slate-500 truncate mt-0.5">
                              {rec.unpaidReason}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openClientCard(rec)}
                            className="px-2.5 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50 border border-blue-200 rounded-md cursor-pointer"
                          >
                            Открыть
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        ) : (
          /* Problem Clients Tab */
          <div className="p-5 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">
                  Автоматические списки проблемных клиентов
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Группировка формируется автоматически по истории загрузок и выполнению обещаний
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-600">
                Порог просрочки (дней):
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={problemOverdueThreshold}
                  onChange={(e) =>
                    setProblemOverdueThreshold(Math.max(1, Number(e.target.value) || 14))
                  }
                  className="w-16 px-2 py-1 font-mono text-xs bg-white border border-slate-300 rounded-md text-slate-900"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
              <ProblemGroupCard
                title="Сорванные обещания (наибольшее кол-во)"
                subtitle="Клиенты с невыполненными обещаниями оплаты"
                emptyText="Сорванных обещаний нет."
                items={problemSegments.mostBrokenPromises}
                currency={currency}
                todayIso={todayIso}
                metricLabel={(c) => `${c.brokenPromisesCount} раз`}
                onOpen={openClientCard}
              />
              <ProblemGroupCard
                title="Постоянная просрочка"
                subtitle="Просрочка фиксируется повторно (2+ загрузки) или статус «Проблемный»"
                emptyText="Клиентов с постоянной просрочкой нет."
                items={problemSegments.persistentOverdue}
                currency={currency}
                todayIso={todayIso}
                metricLabel={(c) => `${c.overdueUploadsCount} загр.`}
                onOpen={openClientCard}
              />
              <ProblemGroupCard
                title="Повторные обещания"
                subtitle="Клиенты, которые переносили оплату 2 и более раз"
                emptyText="Повторных обещаний пока не зафиксировано."
                items={problemSegments.repeatPromises}
                currency={currency}
                todayIso={todayIso}
                metricLabel={(c) => `${c.promiseCount} обещ.`}
                onOpen={openClientCard}
              />
              <ProblemGroupCard
                title={`Задолженность более ${problemOverdueThreshold} дн.`}
                subtitle="Просрочка по отгрузке или по дате обещания"
                emptyText={`Нет клиентов с просрочкой от ${problemOverdueThreshold} дней.`}
                items={problemSegments.overdueOverN}
                currency={currency}
                todayIso={todayIso}
                metricLabel={(c) => {
                  const light = getDebtTrafficLight(c, todayIso);
                  return `${Math.max(c.overdueDays, light.effectivePromiseOverdueDays)} дн.`;
                }}
                onOpen={openClientCard}
              />
            </div>

            <ProblemGroupCard
              title="Топ-10 с наиболее крупной суммой долга"
              subtitle="Приоритетные дебиторы отдела"
              emptyText="Активной дебиторской задолженности нет."
              items={problemSegments.largestDebts}
              currency={currency}
              todayIso={todayIso}
              metricLabel={(c) => (c.overdueDays > 0 ? `${c.overdueDays} дн.` : 'в сроке')}
              onOpen={openClientCard}
            />
          </div>
        )}
      </div>

      {/* Client History & Edit Drawer */}
      {selectedRecord && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex justify-end"
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedId(null)}
        >
          <div
            className="w-full max-w-2xl bg-white h-full flex flex-col border-l border-slate-200 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 shrink-0">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      getDebtTrafficLight(selectedRecord, todayIso).colorDot
                    }`}
                  />
                  <h2 className="font-display text-lg font-bold text-slate-900 truncate">
                    {selectedRecord.clientName}
                  </h2>
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  {selectedRecord.repName} · Посл. отгрузка:{' '}
                  {formatDateRu(selectedRecord.lastShipmentDate)} · Накладных:{' '}
                  {selectedRecord.invoicesCount}
                </div>
                {getDebtTrafficLight(selectedRecord, todayIso).promiseAlert && (
                  <div className="inline-flex items-center gap-1.5 mt-2 px-2.5 py-1 text-xs font-semibold bg-red-50 text-red-700 border border-red-200 rounded-md">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {getDebtTrafficLight(selectedRecord, todayIso).promiseAlert}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="p-2 text-slate-400 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer shrink-0"
                aria-label="Закрыть карточку"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {/* Debt Snapshot Strip */}
              <div className="grid grid-cols-3 gap-3">
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div className="text-[11px] text-slate-500">Текущий долг</div>
                  <div className="font-mono text-base font-bold text-slate-900 tabular-nums mt-0.5">
                    {formatMoney(selectedRecord.currentDebt, currency)}
                  </div>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div className="text-[11px] text-slate-500">Обещаний / сорвано</div>
                  <div className="font-mono text-base font-bold text-slate-900 tabular-nums mt-0.5">
                    {selectedRecord.promiseCount} /{' '}
                    <span className={selectedRecord.brokenPromisesCount > 0 ? 'text-red-700' : ''}>
                      {selectedRecord.brokenPromisesCount}
                    </span>
                  </div>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div className="text-[11px] text-slate-500">Загрузок с просрочкой</div>
                  <div className="font-mono text-base font-bold text-slate-900 tabular-nums mt-0.5">
                    {selectedRecord.overdueUploadsCount}
                  </div>
                </div>
              </div>

              {/* Editable Supervisor Fields */}
              <div className="space-y-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Данные контроля (сохраняются навсегда)
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Статус</span>
                    <select
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value as DebtStatus)}
                      className="mt-1 w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    >
                      {DEBT_STATUS_ORDER.map((st) => (
                        <option key={st} value={st}>
                          {DEBT_STATUS_META[st].label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">Причина неоплаты</span>
                    <input
                      type="text"
                      maxLength={DEBT_LIMITS.unpaidReasonMax}
                      value={editReason}
                      onChange={(e) => setEditReason(e.target.value)}
                      placeholder="Например: ждёт оплаты от сети, нет директора…"
                      className="mt-1 w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </label>

                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">
                      Обещанная дата оплаты
                    </span>
                    <input
                      type="date"
                      value={editPromisedDate}
                      onChange={(e) => setEditPromisedDate(e.target.value)}
                      className="mt-1 w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </label>

                  <label className="block">
                    <span className="text-xs font-medium text-slate-700">
                      Фактическая дата оплаты
                    </span>
                    <input
                      type="date"
                      value={editActualPaymentDate}
                      onChange={(e) => setEditActualPaymentDate(e.target.value)}
                      className="mt-1 w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </label>
                </div>

                <label className="block">
                  <span className="text-xs font-medium text-slate-700">
                    Комментарий супервайзера
                  </span>
                  <textarea
                    rows={2}
                    maxLength={DEBT_LIMITS.commentMax}
                    value={editComment}
                    onChange={(e) => setEditComment(e.target.value)}
                    placeholder="Зафиксируйте договорённость или задачу для контроля…"
                    className="mt-1 w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </label>

                <label className="block">
                  <span className="text-xs font-medium text-slate-700">
                    Ответ торгового представителя
                  </span>
                  <textarea
                    rows={2}
                    maxLength={DEBT_LIMITS.repReplyMax}
                    value={editRepReply}
                    onChange={(e) => setEditRepReply(e.target.value)}
                    placeholder="Что сообщил торговый представитель по данному клиенту…"
                    className="mt-1 w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </label>

                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editDiscussed}
                    onChange={(e) => setEditDiscussed(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                  />
                  Обсудили на планёрке
                  {selectedRecord.lastDiscussedDate && (
                    <span className="text-[11px] font-mono text-emerald-700">
                      (посл. раз: {formatDateRu(selectedRecord.lastDiscussedDate)})
                    </span>
                  )}
                </label>

                <div className="pt-2">
                  <button
                    type="button"
                    disabled={savingCard}
                    onClick={() => void handleSaveCard()}
                    className="px-5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 rounded-lg transition-colors cursor-pointer"
                  >
                    {savingCard ? 'Сохранение…' : 'Сохранить изменения'}
                  </button>
                </div>
              </div>

              {/* Immutable History Timeline */}
              <div className="pt-4 border-t border-slate-200 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Полная история клиента ({selectedHistory.length})
                  </h3>
                  <span className="text-[10px] text-slate-400">Неизменяемый журнал</span>
                </div>

                {selectedHistory.length === 0 ? (
                  <div className="text-xs text-slate-400 py-6 text-center border border-dashed border-slate-200 rounded-lg">
                    Событий пока нет.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {selectedHistory.map((ev) => {
                      const isBroken = ev.eventType === 'promise_broken';
                      const isFulfilled =
                        ev.eventType === 'promise_fulfilled' || ev.eventType === 'payment';
                      return (
                        <div
                          key={ev.id}
                          className={`p-3 rounded-lg border text-xs ${
                            isBroken
                              ? 'bg-red-50/70 border-red-200'
                              : isFulfilled
                              ? 'bg-emerald-50/60 border-emerald-200'
                              : 'bg-slate-50/70 border-slate-200'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span
                              className={`inline-flex items-center gap-1 font-semibold ${
                                isBroken
                                  ? 'text-red-700'
                                  : isFulfilled
                                  ? 'text-emerald-700'
                                  : 'text-slate-800'
                              }`}
                            >
                              {isBroken ? (
                                <AlertTriangle className="w-3.5 h-3.5" />
                              ) : isFulfilled ? (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              ) : (
                                <Clock className="w-3.5 h-3.5 text-slate-400" />
                              )}
                              {DEBT_EVENT_LABELS[ev.eventType]}
                            </span>
                            <span className="text-[10px] font-mono text-slate-500">
                              {formatDateRu(ev.eventDate)}
                            </span>
                          </div>
                          <div className="mt-1 text-slate-900 font-medium">{ev.summary}</div>
                          {ev.details && (
                            <div className="mt-0.5 text-slate-600 whitespace-pre-wrap">
                              {ev.details}
                            </div>
                          )}
                          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
                            <span className="inline-flex items-center gap-1">
                              <UserIcon className="w-3 h-3" />
                              {ev.actorName}
                            </span>
                            <span className="font-mono">
                              Долг: {formatMoney(ev.debtAmount, currency)}
                              {ev.promisedDate ? ` · обещание: ${formatDateRu(ev.promisedDate)}` : ''}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ProblemGroupCard({
  title,
  subtitle,
  emptyText,
  items,
  currency,
  todayIso,
  metricLabel,
  onOpen,
}: {
  title: string;
  subtitle: string;
  emptyText: string;
  items: DebtControlRecord[];
  currency: CurrencyCode;
  todayIso: string;
  metricLabel: (c: DebtControlRecord) => string;
  onOpen: (c: DebtControlRecord) => void;
}) {
  return (
    <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
      <div className="px-4 py-3 bg-slate-50/80 border-b border-slate-200 flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-bold text-slate-900">{title}</div>
          <div className="text-[11px] text-slate-500">{subtitle}</div>
        </div>
        <span className="font-mono text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-md px-2 py-0.5">
          {formatNumber(items.length)}
        </span>
      </div>
      {items.length === 0 ? (
        <div className="px-4 py-6 text-xs text-slate-400 text-center">{emptyText}</div>
      ) : (
        <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
          {items.map((c) => {
            const light = getDebtTrafficLight(c, todayIso);
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => onOpen(c)}
                className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-blue-50/40 transition-colors cursor-pointer"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${light.colorDot}`} />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 truncate">
                      {c.clientName}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">{c.repName}</div>
                  </div>
                </div>
                <div className="text-right shrink-0 font-mono tabular-nums">
                  <div className="text-xs font-bold text-slate-900">
                    {formatMoney(c.currentDebt, currency)}
                  </div>
                  <div className={`text-[10px] font-semibold ${light.textClass}`}>
                    {metricLabel(c)}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
