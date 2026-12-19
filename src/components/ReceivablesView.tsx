import { Fragment, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  addOrUpdateReceivable,
  deleteReceivable,
  importReceivablesBatch,
} from '../lib/db';
import { exportRowsToExcel, isExcludedRep, resolveCanonicalRep } from '../lib/excel';
import { formatDateRu, formatMoney, formatNumber, getPeriodLabel } from '../lib/format';
import { buildRepReceivableSummaries } from '../lib/metrics';
import { parseOneCExcelFile } from '../lib/oneCParser';
import type { CurrencyCode, ReceivableRecord, SalesRep } from '../types/crm';

type SortOption = 'debt_desc' | 'debt_asc' | 'date_desc' | 'date_asc' | 'rep_asc';
type ViewMode = 'by_rep' | 'all_invoices';

interface ReceivablesViewProps {
  uid: string;
  activePeriod: string;
  periodOptions: string[];
  currency: CurrencyCode;
  reps: SalesRep[];
  receivables: ReceivableRecord[];
  onOpenImport: (type: 'receivables') => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string) => void;
}

export function ReceivablesView({
  uid,
  activePeriod,
  periodOptions,
  currency,
  reps,
  receivables,
  onOpenImport,
  onRefresh,
  onNotify,
}: ReceivablesViewProps) {
  const [viewMode, setViewMode] = useState<ViewMode>('by_rep');
  const [expandedRepIds, setExpandedRepIds] = useState<Set<string>>(() => new Set());
  const [clientFilter, setClientFilter] = useState<string>('');
  const [periodFilter, setPeriodFilter] = useState<string>(activePeriod);
  const [sortBy, setSortBy] = useState<SortOption>('debt_desc');
  const [autoImporting, setAutoImporting] = useState(false);
  const [importError, setImportError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Add/Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ReceivableRecord | null>(null);
  const [formRepId, setFormRepId] = useState(reps[0]?.id || '');
  const [formClient, setFormClient] = useState('');
  const [formShipmentDate, setFormShipmentDate] = useState('');
  const [formInvoice, setFormInvoice] = useState('');
  const [formDebt, setFormDebt] = useState('');
  const [formOverdue, setFormOverdue] = useState('0');
  const [formLastPay, setFormLastPay] = useState('');
  const [saving, setSaving] = useState(false);

  const normalizedReceivables = useMemo(
    () =>
      receivables
        .filter((r) => !isExcludedRep(r.repName))
        .map((r) => {
          const resolved = resolveCanonicalRep(r.repId, r.repName, reps);
          return resolved.repId === r.repId && resolved.repName === r.repName
            ? r
            : { ...r, repId: resolved.repId, repName: resolved.repName };
        })
        .filter((r) => !isExcludedRep(r.repName)),
    [receivables, reps]
  );

  const availablePeriods = useMemo(() => {
    const set = new Set<string>(periodOptions);
    normalizedReceivables.forEach((r) => set.add(r.period));
    return Array.from(set).sort().reverse();
  }, [periodOptions, normalizedReceivables]);

  const sortRows = (rows: ReceivableRecord[]): ReceivableRecord[] => {
    return [...rows].sort((a, b) => {
      if (sortBy === 'debt_asc') return a.debtAmount - b.debtAmount;
      if (sortBy === 'date_desc') {
        const da = a.shipmentDate || a.lastPaymentDate || '';
        const db = b.shipmentDate || b.lastPaymentDate || '';
        return db.localeCompare(da) || b.debtAmount - a.debtAmount;
      }
      if (sortBy === 'date_asc') {
        const da = a.shipmentDate || a.lastPaymentDate || '9999-99-99';
        const db = b.shipmentDate || b.lastPaymentDate || '9999-99-99';
        return da.localeCompare(db) || b.debtAmount - a.debtAmount;
      }
      if (sortBy === 'rep_asc') {
        return a.repName.localeCompare(b.repName, 'ru') || b.debtAmount - a.debtAmount;
      }
      return b.debtAmount - a.debtAmount;
    });
  };

  const periodFiltered = useMemo(
    () =>
      normalizedReceivables.filter(
        (r) => periodFilter === 'all' || r.period === periodFilter
      ),
    [normalizedReceivables, periodFilter]
  );

  const clientQuery = clientFilter.trim().toLowerCase();

  const searchFiltered = useMemo(() => {
    const matched = periodFiltered.filter(
      (r) =>
        !clientQuery ||
        r.clientName.toLowerCase().includes(clientQuery) ||
        (r.invoiceNumber || '').toLowerCase().includes(clientQuery)
    );
    return sortRows(matched);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [periodFiltered, clientQuery, sortBy]);

  const repSummaries = useMemo(() => {
    const list = buildRepReceivableSummaries(
      clientQuery ? searchFiltered : periodFiltered,
      reps
    );
    if (sortBy === 'rep_asc') {
      return [...list].sort((a, b) => a.fullName.localeCompare(b.fullName, 'ru'));
    }
    if (sortBy === 'debt_asc') {
      return [...list].sort((a, b) => a.totalDebt - b.totalDebt);
    }
    if (sortBy === 'date_desc' || sortBy === 'date_asc') {
      return [...list].sort((a, b) => {
        const maxA = a.rows.map((r) => r.shipmentDate || '').sort().pop() || '';
        const maxB = b.rows.map((r) => r.shipmentDate || '').sort().pop() || '';
        return sortBy === 'date_desc' ? maxB.localeCompare(maxA) : maxA.localeCompare(maxB);
      });
    }
    return list;
  }, [clientQuery, searchFiltered, periodFiltered, reps, sortBy]);

  const deptSummary = useMemo(() => {
    const total = searchFiltered.reduce((acc, r) => acc + r.debtAmount, 0);
    const debtors = new Set(searchFiltered.map((r) => r.clientName.toLowerCase())).size;
    const invoices = searchFiltered.length;
    const avg = debtors > 0 ? total / debtors : 0;
    return { total, debtors, invoices, avg };
  }, [searchFiltered]);

  const toggleRep = (repId: string) => {
    setExpandedRepIds((prev) => {
      const next = new Set(prev);
      if (next.has(repId)) next.delete(repId);
      else next.add(repId);
      return next;
    });
  };

  // Automatic zero-config Excel import immediately upon file selection
  const handleDirectFileImport = async (file: File) => {
    setAutoImporting(true);
    setImportError('');
    try {
      const targetPeriod = periodFilter === 'all' ? activePeriod : periodFilter;
      const parsed = await parseOneCExcelFile(file, reps, 'receivables', targetPeriod);
      if (parsed.receivableRows.length === 0) {
        setImportError(
          'В файле не найдено записей дебиторской задолженности. Проверьте наличие колонок «Ответственный», «Клиент», «Дата отгрузки», «Накладная», «Долг, тг».'
        );
        return;
      }
      const savePeriod = parsed.detectedPeriod || targetPeriod;
      const res = await importReceivablesBatch(
        uid,
        parsed.fileName,
        savePeriod,
        parsed.receivableRows.map((r) => ({ ...r, period: savePeriod })),
        true,
        receivables
      );
      setPeriodFilter(savePeriod);
      await onRefresh();
      const extraNotes = parsed.warnings.length > 0 ? ` (${parsed.warnings.join('; ')})` : '';
      onNotify(
        `Дебиторская задолженность загружена: ${parsed.repBlocks.length} ТП, ${formatNumber(res.savedRows)} накладных на сумму ${formatMoney(res.totalAmount, currency)}${extraNotes}`
      );
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : 'Не удалось автоматически загрузить файл дебиторской задолженности.'
      );
    } finally {
      setAutoImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const openAddModal = () => {
    setEditing(null);
    setFormRepId(reps[0]?.id || 'unassigned');
    setFormClient('');
    setFormShipmentDate('');
    setFormInvoice('');
    setFormDebt('');
    setFormOverdue('0');
    setFormLastPay('');
    setModalOpen(true);
  };

  const openEditModal = (rec: ReceivableRecord) => {
    setEditing(rec);
    setFormRepId(rec.repId);
    setFormClient(rec.clientName);
    setFormShipmentDate(rec.shipmentDate || '');
    setFormInvoice(rec.invoiceNumber || '');
    setFormDebt(String(rec.debtAmount));
    setFormOverdue(String(rec.overdueDays));
    setFormLastPay(rec.lastPaymentDate || '');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formClient.trim()) return;
    setSaving(true);
    try {
      const targetRep = reps.find((r) => r.id === formRepId);
      await addOrUpdateReceivable(uid, {
        id: editing?.id,
        repId: targetRep?.id || formRepId || 'unassigned',
        repName: targetRep?.fullName || editing?.repName || 'Не указан',
        clientName: formClient.trim(),
        debtAmount: Math.max(0, Number(formDebt) || 0),
        overdueDays: Math.max(0, Math.round(Number(formOverdue) || 0)),
        lastPaymentDate: formLastPay,
        shipmentDate: formShipmentDate,
        invoiceNumber: formInvoice.trim(),
        period: editing?.period || (periodFilter === 'all' ? activePeriod : periodFilter),
      });
      await onRefresh();
      setModalOpen(false);
      onNotify(editing ? 'Запись задолженности обновлена' : 'Запись задолженности добавлена');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (rec: ReceivableRecord) => {
    await deleteReceivable(uid, rec.id);
    await onRefresh();
    onNotify('Запись задолженности удалена');
  };

  const handleExport = () => {
    exportRowsToExcel(
      `BIZON_дебиторка_${periodFilter}.xlsx`,
      'Дебиторская задолженность',
      searchFiltered.map((r) => ({
        Ответственный: r.repName,
        Клиент: r.clientName,
        'Дата отгрузки': r.shipmentDate || '',
        Накладная: r.invoiceNumber || '',
        'Долг, тг': Math.round(r.debtAmount),
        Период: getPeriodLabel(r.period),
      }))
    );
  };

  return (
    <div className="space-y-5">
      {/* Hidden direct file input for instant automatic Excel import */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleDirectFileImport(f);
        }}
      />

      {/* KPI Strip + Instant Import */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-6">
          <div>
            <div className="text-xs text-slate-500">Общая задолженность</div>
            <div className="font-mono text-xl font-bold text-slate-900 tabular-nums mt-0.5">
              {formatMoney(deptSummary.total, currency)}
            </div>
          </div>
          <div className="h-9 w-px bg-slate-200 hidden sm:block" />
          <div>
            <div className="text-xs text-slate-500">Клиентов с долгом</div>
            <div className="font-mono text-xl font-bold text-slate-900 tabular-nums mt-0.5">
              {formatNumber(deptSummary.debtors)}
            </div>
          </div>
          <div className="h-9 w-px bg-slate-200 hidden sm:block" />
          <div>
            <div className="text-xs text-slate-500">Накладных</div>
            <div className="font-mono text-xl font-bold text-slate-900 tabular-nums mt-0.5">
              {formatNumber(deptSummary.invoices)}
            </div>
          </div>
          <div className="h-9 w-px bg-slate-200 hidden sm:block" />
          <div>
            <div className="text-xs text-slate-500">Средний долг / клиент</div>
            <div className="font-mono text-xl font-bold text-blue-700 tabular-nums mt-0.5">
              {formatMoney(deptSummary.avg, currency)}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleExport}
            disabled={searchFiltered.length === 0}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 disabled:opacity-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Экспорт
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Добавить
          </button>
          <button
            type="button"
            disabled={autoImporting}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            {autoImporting ? 'Импорт файла…' : 'Загрузить Excel'}
          </button>
        </div>
      </div>

      {importError && (
        <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-center justify-between gap-3">
          <span>{importError}</span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onOpenImport('receivables')}
              className="text-xs font-semibold text-red-800 underline cursor-pointer"
            >
              Открыть предпросмотр
            </button>
            <button
              type="button"
              onClick={() => setImportError('')}
              className="p-1 hover:bg-red-100 rounded cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Controls: View mode + Client Search + Period + Sort */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('by_rep')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'by_rep'
                  ? 'bg-white text-blue-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              По представителям ({repSummaries.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('all_invoices')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'all_invoices'
                  ? 'bg-white text-blue-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Все накладные ({searchFiltered.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 flex-1 justify-end">
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={clientFilter}
                onChange={(e) => setClientFilter(e.target.value)}
                placeholder="Поиск по клиенту или накладной…"
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <select
              value={periodFilter}
              onChange={(e) => setPeriodFilter(e.target.value)}
              aria-label="Фильтр по периоду"
              className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:ring-2 focus:ring-blue-600 cursor-pointer"
            >
              <option value="all">Все периоды</option>
              {availablePeriods.map((p) => (
                <option key={p} value={p}>
                  {getPeriodLabel(p)}
                </option>
              ))}
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              aria-label="Сортировка"
              className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:ring-2 focus:ring-blue-600 cursor-pointer"
            >
              <option value="debt_desc">По сумме долга (убыв.)</option>
              <option value="debt_asc">По сумме долга (возр.)</option>
              <option value="date_desc">По дате отгрузки (новые)</option>
              <option value="date_asc">По дате отгрузки (старые)</option>
              <option value="rep_asc">По торговому представителю (А–Я)</option>
            </select>
          </div>
        </div>

        {/* Empty State */}
        {periodFiltered.length === 0 ? (
          <div className="p-14 text-center flex flex-col items-center">
            <FileSpreadsheet className="w-8 h-8 text-slate-400 mb-3" />
            <div className="text-sm font-semibold text-slate-900 mb-1">
              Записи дебиторской задолженности отсутствуют
            </div>
            <p className="text-xs text-slate-500 max-w-md mb-5 leading-relaxed">
              Выберите файл Excel с полями «Ответственный», «Клиент», «Дата отгрузки», «Накладная»,
              «Долг, тг». Импорт, объединение маршрутов и расчёт показателей произойдут автоматически.
            </p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={openAddModal}
                className="px-4 py-2 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Добавить вручную
              </button>
              <button
                type="button"
                disabled={autoImporting}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                {autoImporting ? 'Импорт файла…' : 'Загрузить Excel'}
              </button>
            </div>
          </div>
        ) : viewMode === 'by_rep' ? (
          /* By Rep Cards / Expandable Table */
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-5 py-3 text-left font-medium">Торговый представитель</th>
                  <th className="px-4 py-3 text-right font-medium">Общая сумма долга</th>
                  <th className="px-4 py-3 text-right font-medium">Клиентов</th>
                  <th className="px-4 py-3 text-right font-medium">Накладных</th>
                  <th className="px-4 py-3 text-right font-medium">Средний долг</th>
                  <th className="px-5 py-3 text-left font-medium">Самый крупный должник</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {repSummaries.map((rep) => {
                  const isOpen = expandedRepIds.has(rep.repId) || (clientQuery.length > 0 && rep.rows.length > 0);
                  const sortedRows = sortRows(rep.rows);

                  return (
                    <Fragment key={rep.repId}>
                      <tr
                        onClick={() => rep.invoicesCount > 0 && toggleRep(rep.repId)}
                        className={`transition-colors ${
                          rep.invoicesCount > 0
                            ? 'hover:bg-blue-50/40 cursor-pointer'
                            : 'opacity-70'
                        }`}
                      >
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-2">
                            {rep.invoicesCount > 0 ? (
                              isOpen ? (
                                <ChevronDown className="w-4 h-4 text-blue-700 shrink-0" />
                              ) : (
                                <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                              )
                            ) : (
                              <span className="w-4 shrink-0" />
                            )}
                            <div>
                              <div className="font-semibold text-slate-900">{rep.fullName}</div>
                              <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                                Доля в отделе: {rep.sharePct.toFixed(1).replace('.', ',')}%
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                          {formatMoney(rep.totalDebt, currency)}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {formatNumber(rep.clientsCount)}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {formatNumber(rep.invoicesCount)}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {rep.clientsCount > 0 ? formatMoney(rep.averageDebt, currency) : '—'}
                        </td>
                        <td className="px-5 py-3.5">
                          {rep.largestDebtorAmount > 0 ? (
                            <div>
                              <div className="text-xs font-medium text-slate-900 truncate max-w-[230px]">
                                {rep.largestDebtorName}
                              </div>
                              <div className="text-[11px] font-mono tabular-nums text-red-700 font-semibold">
                                {formatMoney(rep.largestDebtorAmount, currency)}
                              </div>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                      </tr>

                      {isOpen && sortedRows.length > 0 && (
                        <tr className="bg-slate-50/70">
                          <td colSpan={6} className="p-0">
                            <div className="px-8 py-4 border-t border-slate-200/80 space-y-3">
                              {rep.topDebtors.length > 1 && (
                                <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
                                  <span className="font-semibold text-slate-700">
                                    Крупнейшие должники:
                                  </span>
                                  {rep.topDebtors.slice(0, 3).map((d) => (
                                    <span key={d.clientName} className="font-mono tabular-nums">
                                      <span className="font-sans text-slate-800">{d.clientName}</span>{' '}
                                      — <strong className="text-slate-900">{formatMoney(d.debtAmount, currency)}</strong>
                                    </span>
                                  ))}
                                </div>
                              )}

                              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                                <table className="w-full text-xs">
                                  <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
                                    <tr>
                                      <th className="px-4 py-2.5 text-left font-medium">Клиент</th>
                                      <th className="px-4 py-2.5 text-left font-medium">
                                        Дата отгрузки
                                      </th>
                                      <th className="px-4 py-2.5 text-left font-medium">
                                        Номер накладной
                                      </th>
                                      <th className="px-4 py-2.5 text-right font-medium">
                                        Сумма долга
                                      </th>
                                      <th className="px-4 py-2.5 text-right font-medium w-20">
                                        Действия
                                      </th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {sortedRows.map((rec) => (
                                      <tr key={rec.id} className="hover:bg-slate-50/70">
                                        <td className="px-4 py-2.5 font-medium text-slate-900">
                                          {rec.clientName}
                                        </td>
                                        <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                          {formatDateRu(rec.shipmentDate || rec.lastPaymentDate || '')}
                                        </td>
                                        <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                                          {rec.invoiceNumber || '—'}
                                        </td>
                                        <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                                          {formatMoney(rec.debtAmount, currency)}
                                        </td>
                                        <td className="px-4 py-2.5 text-right">
                                          <div className="inline-flex items-center gap-1">
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                openEditModal(rec);
                                              }}
                                              className="p-1 text-slate-400 hover:text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                                              title="Редактировать"
                                            >
                                              <Pencil className="w-3.5 h-3.5" />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                void handleDelete(rec);
                                              }}
                                              className="p-1 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                                              title="Удалить"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                            </button>
                                          </div>
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          /* All Invoices Flat Table */
          <div className="overflow-x-auto">
            {searchFiltered.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                По вашему запросу накладные не найдены.
              </div>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-5 py-3 text-left font-medium">Торговый представитель</th>
                    <th className="px-4 py-3 text-left font-medium">Клиент</th>
                    <th className="px-4 py-3 text-left font-medium">Дата отгрузки</th>
                    <th className="px-4 py-3 text-left font-medium">Номер накладной</th>
                    <th className="px-4 py-3 text-right font-medium">Сумма долга</th>
                    <th className="px-5 py-3 text-right font-medium w-24">Действия</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {searchFiltered.map((rec) => (
                    <tr key={rec.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="px-5 py-3 text-slate-700">{rec.repName}</td>
                      <td className="px-4 py-3 font-medium text-slate-900">{rec.clientName}</td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                        {formatDateRu(rec.shipmentDate || rec.lastPaymentDate || '')}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                        {rec.invoiceNumber || '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                        {formatMoney(rec.debtAmount, currency)}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditModal(rec)}
                            className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded-md transition-colors cursor-pointer"
                            title="Редактировать"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(rec)}
                            className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors cursor-pointer"
                            title="Удалить"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {/* Add/Edit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-6"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSave}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-md overflow-hidden"
          >
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
              <h3 className="font-display text-base font-bold text-slate-900">
                {editing ? 'Редактировать задолженность' : 'Новая запись задолженности'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <label className="block">
                <span className="text-xs font-medium text-slate-700 mb-1 block">
                  Ответственный (ТП)
                </span>
                <select
                  value={formRepId}
                  onChange={(e) => setFormRepId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {reps.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.fullName}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="text-xs font-medium text-slate-700 mb-1 block">Клиент *</span>
                <input
                  type="text"
                  required
                  value={formClient}
                  onChange={(e) => setFormClient(e.target.value)}
                  placeholder="Наименование клиента"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-medium text-slate-700 mb-1 block">
                    Дата отгрузки
                  </span>
                  <input
                    type="date"
                    value={formShipmentDate}
                    onChange={(e) => setFormShipmentDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </label>

                <label className="block">
                  <span className="text-xs font-medium text-slate-700 mb-1 block">
                    Номер накладной
                  </span>
                  <input
                    type="text"
                    value={formInvoice}
                    onChange={(e) => setFormInvoice(e.target.value)}
                    placeholder="Напр., РН-001245"
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs font-medium text-slate-700 mb-1 block">
                    Сумма долга *
                  </span>
                  <input
                    type="number"
                    required
                    min="0"
                    step="any"
                    value={formDebt}
                    onChange={(e) => setFormDebt(e.target.value)}
                    placeholder="0"
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </label>

                <label className="block">
                  <span className="text-xs font-medium text-slate-700 mb-1 block">
                    Просрочка (дней)
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={formOverdue}
                    onChange={(e) => setFormOverdue(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 px-6 py-4 bg-slate-50 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200/70 rounded-lg cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-blue-400 rounded-lg cursor-pointer"
              >
                {saving ? 'Сохранение…' : 'Сохранить'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
