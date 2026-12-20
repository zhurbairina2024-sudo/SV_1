import { Fragment, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Upload,
  X,
} from 'lucide-react';
import { downloadExcelTemplate } from '../lib/excel';
import { parseOneCExcelFile, type OneCParseResult } from '../lib/oneCParser';
import {
  importClientsBatch,
  importPlansBatch,
  importReceivablesBatch,
  importSalesBatch,
  syncDebtControlsFromReceivables,
} from '../lib/db';
import { formatMoney, formatNumber, getPeriodLabel } from '../lib/format';
import type {
  ClientRecord,
  CurrencyCode,
  DebtControlRecord,
  ImportType,
  ReceivableRecord,
  SaleRecord,
  SalesPlan,
  SalesRep,
} from '../types/crm';

interface ExcelImportModalProps {
  open: boolean;
  initialType: ImportType;
  uid: string;
  activePeriod: string;
  periodOptions: string[];
  currency: CurrencyCode;
  reps: SalesRep[];
  sales: SaleRecord[];
  receivables: ReceivableRecord[];
  plans: SalesPlan[];
  clients: ClientRecord[];
  debtControls: DebtControlRecord[];
  actorName: string;
  onClose: () => void;
  onImported: (targetPeriod: string, summaryMessage: string) => Promise<void>;
}

const TYPE_LABELS: Record<ImportType, string> = {
  sales: 'Продажи (1С)',
  receivables: 'Дебиторская задолженность',
  plans: 'Планы продаж',
  clients: 'Клиенты',
};

export function ExcelImportModal({
  open,
  initialType,
  uid,
  activePeriod,
  periodOptions,
  currency,
  reps,
  sales,
  receivables,
  plans,
  clients,
  debtControls,
  actorName,
  onClose,
  onImported,
}: ExcelImportModalProps) {
  const [importType, setImportType] = useState<ImportType>(initialType);
  const [targetPeriod, setTargetPeriod] = useState<string>(activePeriod);
  const [replacePeriod, setReplacePeriod] = useState<boolean>(true);
  const [fileRef, setFileRef] = useState<File | null>(null);
  const [result, setResult] = useState<OneCParseResult | null>(null);
  const [expandedRepId, setExpandedRepId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setImportType(initialType);
      setTargetPeriod(activePeriod);
      setError('');
    }
  }, [open, initialType, activePeriod]);

  const runAutoParse = async (
    file: File,
    type: ImportType,
    period: string,
    sheetName?: string
  ) => {
    setParsing(true);
    setError('');
    try {
      const parsed = await parseOneCExcelFile(file, reps, type, period, sheetName);
      setFileRef(file);
      setResult(parsed);
      setExpandedRepId(null);
      if (parsed.detectedType !== type) {
        setImportType(parsed.detectedType);
      }
      if (parsed.detectedPeriod) {
        setTargetPeriod(parsed.detectedPeriod);
      }
    } catch (err) {
      setResult(null);
      setError(
        err instanceof Error
          ? err.message
          : 'Не удалось проанализировать файл Excel. Проверьте формат файла.'
      );
    } finally {
      setParsing(false);
    }
  };

  const handleChangeType = (nextType: ImportType) => {
    setImportType(nextType);
    if (fileRef) {
      void runAutoParse(fileRef, nextType, targetPeriod);
    }
  };

  const resetFile = () => {
    setFileRef(null);
    setResult(null);
    setExpandedRepId(null);
    setError('');
    if (inputRef.current) inputRef.current.value = '';
  };

  const handleConfirmImport = async () => {
    if (!result) return;
    setSaving(true);
    setError('');
    try {
      if (importType === 'sales') {
        if (result.salesRows.length === 0) {
          setError('В файле не найдено строк продаж для загрузки.');
          setSaving(false);
          return;
        }
        const normalizedRows = result.salesRows.map((row) => ({
          repId: row.repId,
          repName: row.repName,
          clientName: row.clientName,
          productGroup: row.productGroup,
          amount: row.amount,
          quantity: row.quantity,
          date: row.date.startsWith(targetPeriod)
            ? row.date
            : `${targetPeriod}-${row.date.slice(8, 10) || '01'}`,
          period: targetPeriod,
        }));

        const res = await importSalesBatch(
          uid,
          result.fileName,
          targetPeriod,
          normalizedRows,
          replacePeriod,
          sales,
          clients
        );
        await onImported(
          targetPeriod,
          `Импорт 1С завершён: ${result.repBlocks.length} ТП, ${formatNumber(res.savedRows)} позиций на сумму ${formatMoney(res.totalAmount, currency)}`
        );
        resetFile();
        onClose();
        return;
      }

      if (importType === 'receivables') {
        if (result.receivableRows.length === 0) {
          setError('В файле не найдено записей задолженности.');
          setSaving(false);
          return;
        }
        const normalizedRecRows = result.receivableRows.map((r) => ({ ...r, period: targetPeriod }));
        const res = await importReceivablesBatch(
          uid,
          result.fileName,
          targetPeriod,
          normalizedRecRows,
          replacePeriod,
          receivables
        );
        const syncRes = await syncDebtControlsFromReceivables({
          uid,
          receivables: normalizedRecRows,
          reps,
          period: targetPeriod,
          actorName,
          existingControls: debtControls,
          markMissingAsPaid: replacePeriod,
        });
        const extraParts: string[] = [];
        if (syncRes.paidCount > 0) extraParts.push(`оплачено: ${syncRes.paidCount}`);
        if (syncRes.brokenPromisesCount > 0)
          extraParts.push(`сорвано обещаний: ${syncRes.brokenPromisesCount}`);
        if (syncRes.fulfilledPromisesCount > 0)
          extraParts.push(`выполнено обещаний: ${syncRes.fulfilledPromisesCount}`);
        const extra = extraParts.length > 0 ? ` · Планёрка (${extraParts.join(', ')})` : '';
        await onImported(
          targetPeriod,
          `Загружено записей задолженности: ${formatNumber(res.savedRows)} на сумму ${formatMoney(res.totalAmount, currency)}${extra}`
        );
        resetFile();
        onClose();
        return;
      }

      if (importType === 'plans') {
        if (result.planRows.length === 0) {
          setError('Не удалось распознать планы для торговых представителей.');
          setSaving(false);
          return;
        }

        console.log('ПЛАНЫ:', result.planRows);
        const res = await importPlansBatch(
          uid,
          result.fileName,
          targetPeriod,
          result.planRows,
          plans
        );
        await onImported(
          targetPeriod,
          `Обновлено планов: ${res.savedRows} на сумму ${formatMoney(res.totalAmount, currency)}`
        );
        resetFile();
        onClose();
        return;
      }

      if (result.clientRows.length === 0) {
        setError('В файле не найдено записей клиентов.');
        setSaving(false);
        return;
      }
      const res = await importClientsBatch(
        uid,
        result.fileName,
        targetPeriod,
        result.clientRows,
        clients
      );
      await onImported(targetPeriod, `Загружено клиентов: ${res.savedRows}`);
      resetFile();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Ошибка сохранения данных. Проверьте файл и повторите попытку.'
      );
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  const totalCount =
    importType === 'sales'
      ? result?.salesRows.length ?? 0
      : importType === 'receivables'
      ? result?.receivableRows.length ?? 0
      : importType === 'plans'
      ? result?.planRows.length ?? 0
      : result?.clientRows.length ?? 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[2px] flex items-center justify-center p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="excel-modal-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div className="flex items-center gap-3">
            <FileSpreadsheet className="w-5 h-5 text-blue-700 shrink-0" />
            <div>
              <h2 id="excel-modal-title" className="font-display text-lg font-bold text-slate-900 leading-tight">
                Загрузка выгрузки 1С (Excel)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Структура файла, блоки торговых представителей и суммы определяются автоматически
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            aria-label="Закрыть окно"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Type Tabs & Period */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['sales', 'receivables', 'plans', 'clients'] as ImportType[]).map((type) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => handleChangeType(type)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    importType === type
                      ? 'bg-white text-blue-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {TYPE_LABELS[type]}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-3">
              <label className="text-xs font-medium text-slate-600 whitespace-nowrap">
                Период:
              </label>
              <select
                value={targetPeriod}
                onChange={(e) => setTargetPeriod(e.target.value)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {periodOptions.map((p) => (
                  <option key={p} value={p}>
                    {getPeriodLabel(p)}
                  </option>
                ))}
              </select>

              {importType !== 'sales' && (
                <button
                  type="button"
                  onClick={() => downloadExcelTemplate(importType)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 border border-blue-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Шаблон
                </button>
              )}
            </div>
          </div>

          {/* Dropzone or Auto-Analysis Summary */}
          {!result ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) void runAutoParse(dropped, importType, targetPeriod);
              }}
              onClick={() => inputRef.current?.click()}
              className={`border-2 border-dashed rounded-xl p-12 text-center cursor-pointer transition-colors ${
                dragging
                  ? 'border-blue-600 bg-blue-50/70'
                  : 'border-slate-300 bg-slate-50/50 hover:border-blue-400 hover:bg-blue-50/30'
              }`}
            >
              <input
                ref={inputRef}
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void runAutoParse(f, importType, targetPeriod);
                }}
              />
              <Upload className="w-9 h-9 text-blue-600 mx-auto mb-3" />
              <div className="text-sm font-semibold text-slate-900 mb-1">
                {parsing
                  ? 'Анализ структуры файла 1С…'
                  : 'Перетащите выгрузку 1С (.xlsx, .xls, .csv) или нажмите для выбора'}
              </div>
              <div className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                Подготовка файла и ручной выбор колонок не требуются — программа сама определит
                границы блоков торговых представителей, товарные группы, итоги и суммы.
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Parsed File Header */}
              <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
                <div className="flex items-center gap-3 min-w-0">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 truncate">
                      {result.fileName}
                    </div>
                    <div className="text-xs text-slate-500">
                      Просканировано строк: {result.totalRowsScanned}
                      {' · '}
                      Распознано записей: {totalCount}
                      {result.repBlocks.length > 0 && ` · Представителей: ${result.repBlocks.length}`}
                      {result.usedOutlineLevels && ' · Иерархия 1С (уровни группировки)'}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  {result.sheetNames.length > 1 && (
                    <select
                      value={result.sheetName}
                      onChange={(e) =>
                        fileRef &&
                        void runAutoParse(fileRef, importType, targetPeriod, e.target.value)
                      }
                      className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                    >
                      {result.sheetNames.map((name) => (
                        <option key={name} value={name}>
                          Лист: {name}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={resetFile}
                    className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Другой файл
                  </button>
                </div>
              </div>

              {/* Warnings if any */}
              {result.warnings.length > 0 && (
                <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-900 space-y-1">
                  {result.warnings.map((w, idx) => (
                    <div key={idx}>{w}</div>
                  ))}
                </div>
              )}

              {/* Compact Totals Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-3">
                  <div className="text-[11px] text-slate-500">Распознано ТП</div>
                  <div className="font-mono text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {result.repBlocks.length}
                  </div>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-3">
                  <div className="text-[11px] text-slate-500">Объединённых строк</div>
                  <div className="font-mono text-lg font-bold text-slate-900 tabular-nums mt-0.5">
                    {formatNumber(totalCount)}
                  </div>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-3">
                  <div className="text-[11px] text-slate-500">
                    {importType === 'receivables'
                      ? 'Общая задолженность'
                      : importType === 'plans'
                      ? 'Сумма планов'
                      : 'Общая сумма'}
                  </div>
                  <div className="font-mono text-lg font-bold text-blue-700 tabular-nums mt-0.5">
                    {formatMoney(result.totalAmount, currency)}
                  </div>
                </div>
              </div>

              {/* Replace Period Option */}
              {(importType === 'sales' || importType === 'receivables') && (
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={replacePeriod}
                    onChange={(e) => setReplacePeriod(e.target.checked)}
                    className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                  />
                  Заменить ранее загруженные данные за {getPeriodLabel(targetPeriod)}
                </label>
              )}

              {/* Detected Rep Blocks Breakdown (Sales / Plans / Receivables) */}
              {result.repBlocks.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 mb-2.5">
                    Автоматически распознанные блоки торговых представителей
                  </h3>
                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                        <tr>
                          <th className="px-4 py-2.5 text-left font-medium">Торговый представитель</th>
                          <th className="px-4 py-2.5 text-right font-medium">Позиций</th>
                          {importType === 'sales' && (
                            <th className="px-4 py-2.5 text-right font-medium">Групп товаров</th>
                          )}
                          {importType === 'sales' && (
                            <th className="px-4 py-2.5 text-right font-medium">Кол-во</th>
                          )}
                          <th className="px-4 py-2.5 text-right font-medium">Итого</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {result.repBlocks.map((block) => {
                          const isExpanded = expandedRepId === block.repId;
                          const canExpand = importType === 'sales' && block.groups.length > 0;
                          return (
                            <Fragment key={block.repId}>
                              <tr
                                onClick={() =>
                                  canExpand &&
                                  setExpandedRepId(isExpanded ? null : block.repId)
                                }
                                className={`hover:bg-slate-50/80 ${canExpand ? 'cursor-pointer' : ''}`}
                              >
                                <td className="px-4 py-2.5">
                                  <div className="flex items-center gap-2">
                                    {canExpand ? (
                                      isExpanded ? (
                                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                      ) : (
                                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                      )
                                    ) : null}
                                    <span className="font-semibold text-slate-900">
                                      {block.repName}
                                    </span>
                                    {!block.matchedExisting && (
                                      <span className="text-[11px] text-amber-700">
                                        · новый в файле
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                                  {block.rowsCount}
                                </td>
                                {importType === 'sales' && (
                                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                                    {block.groupsCount}
                                  </td>
                                )}
                                {importType === 'sales' && (
                                  <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600">
                                    {formatNumber(block.totalQuantity)}
                                  </td>
                                )}
                                <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                                  {formatMoney(block.totalAmount, currency)}
                                </td>
                              </tr>
                              {isExpanded && (
                                <tr className="bg-slate-50/70">
                                  <td colSpan={5} className="px-10 py-2.5 text-[11px] text-slate-600">
                                    Распознанные группы товаров: {block.groups.join(' · ')}
                                    {block.groupsCount > block.groups.length &&
                                      ` · и ещё ${block.groupsCount - block.groups.length}`}
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Clients Preview if importType === 'clients' */}
              {importType === 'clients' && result.clientRows.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 mb-2">
                    Предпросмотр клиентов (первые {Math.min(8, result.clientRows.length)})
                  </h3>
                  <div className="border border-slate-200 rounded-lg overflow-hidden">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                        <tr>
                          <th className="px-4 py-2 text-left font-medium">Торговый представитель</th>
                          <th className="px-4 py-2 text-left font-medium">Клиент</th>
                          <th className="px-4 py-2 text-left font-medium">Последний заказ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {result.clientRows.slice(0, 8).map((c, idx) => (
                          <tr key={idx}>
                            <td className="px-4 py-2 text-slate-700">{c.repName}</td>
                            <td className="px-4 py-2 font-medium text-slate-900">{c.clientName}</td>
                            <td className="px-4 py-2 font-mono tabular-nums text-slate-500">
                              {c.lastOrderDate || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2.5 p-3.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-3 px-6 py-4 border-t border-slate-200 bg-slate-50/70">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-200/70 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Отмена
          </button>
          <button
            type="button"
            disabled={!result || saving || totalCount === 0}
            onClick={() => void handleConfirmImport()}
            className="px-5 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:bg-slate-300 disabled:text-slate-500 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {saving ? 'Сохранение в базу…' : 'Сохранить данные'}
          </button>
        </div>
      </div>
    </div>
  );
}
