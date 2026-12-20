import * as XLSX from 'xlsx';
import {
  EXCLUDED_REP_KEYWORDS,
  type ImportType,
  REP_ALIAS_RULES,
  type RepAliasRule,
  type SalesRep,
  SCHEMA_LIMITS,
} from '../types/crm';
import { clampString, getWeekOfMonth, normalizeText } from './format';

export interface ParsedSheet {
  fileName: string;
  sheetName: string;
  sheetNames: string[];
  headers: string[];
  rows: Record<string, unknown>[];
}

export type MappingField =
  | 'rep'
  | 'client'
  | 'productGroup'
  | 'amount'
  | 'quantity'
  | 'date'
  | 'debtAmount'
  | 'overdueDays'
  | 'lastPaymentDate'
  | 'planAmount';

export type ColumnMapping = Partial<Record<MappingField, string>>;

const FIELD_KEYWORDS: Record<MappingField, string[]> = {
  rep: ['торговый представитель', 'торговый', 'представитель', 'тп', 'менеджер', 'агент', 'сотрудник', 'rep', 'manager', 'agent', 'salesperson'],
  client: ['клиент', 'контрагент', 'покупатель', 'точка', 'магазин', 'партнер', 'организация', 'client', 'customer', 'buyer'],
  productGroup: ['группа товаров', 'группа', 'категория', 'товарная группа', 'бренд', 'номенклатура', 'товар', 'group', 'category', 'product'],
  amount: ['сумма продаж', 'продажи', 'выручка', 'оборот', 'сумма', 'итого', 'amount', 'sales', 'revenue', 'total'],
  quantity: ['количество', 'кол-во', 'колво', 'шт', 'qty', 'quantity', 'volume', 'объем'],
  date: ['дата заказа', 'дата продажи', 'дата отгрузки', 'дата документа', 'дата', 'date', 'период'],
  debtAmount: ['сумма долга', 'дебиторская задолженность', 'дебиторка', 'задолженность', 'долг', 'остаток долга', 'debt', 'balance', 'receivable'],
  overdueDays: ['дней просрочки', 'просрочка', 'дни просрочки', 'просрочено', 'overdue', 'delay'],
  lastPaymentDate: ['дата последней оплаты', 'последняя оплата', 'дата оплаты', 'оплата', 'last payment', 'payment date'],
  planAmount: ['план продаж', 'план', 'цель', 'норма', 'plan', 'target', 'quota'],
};

export async function readExcelFile(file: File, targetSheet?: string): Promise<ParsedSheet> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
  const sheetNames = workbook.SheetNames;
  if (!sheetNames.length) {
    throw new Error('Файл Excel не содержит ни одного листа.');
  }
  const sheetName = targetSheet && sheetNames.includes(targetSheet) ? targetSheet : sheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' });

  // Locate header row (first row with >= 2 non-empty cells)
  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(matrix.length, 15); i++) {
    const nonEmpty = (matrix[i] || []).filter((c) => String(c ?? '').trim() !== '').length;
    if (nonEmpty >= 2) {
      headerRowIdx = i;
      break;
    }
  }

  const rawHeaders = (matrix[headerRowIdx] || []).map((cell, idx) => {
    const label = String(cell ?? '').trim();
    return label || `Колонка ${idx + 1}`;
  });

  // Deduplicate identical headers
  const headerCounts = new Map<string, number>();
  const headers = rawHeaders.map((h) => {
    const count = headerCounts.get(h) || 0;
    headerCounts.set(h, count + 1);
    return count === 0 ? h : `${h} (${count + 1})`;
  });

  const rows: Record<string, unknown>[] = [];
  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const arr = matrix[r] || [];
    const hasAny = arr.some((v) => String(v ?? '').trim() !== '');
    if (!hasAny) continue;
    const obj: Record<string, unknown> = {};
    headers.forEach((h, cIdx) => {
      obj[h] = arr[cIdx] ?? '';
    });
    rows.push(obj);
  }

  return {
    fileName: clampString(file.name, SCHEMA_LIMITS.fileNameMax),
    sheetName,
    sheetNames,
    headers,
    rows,
  };
}

export function autoDetectMapping(headers: string[], importType: ImportType): ColumnMapping {
  const mapping: ColumnMapping = {};
  const usedHeaders = new Set<string>();
  const desiredFields: MappingField[] =
    importType === 'sales'
      ? ['rep', 'client', 'productGroup', 'amount', 'quantity', 'date']
      : importType === 'receivables'
      ? ['rep', 'client', 'debtAmount', 'overdueDays', 'lastPaymentDate']
      : importType === 'plans'
      ? ['rep', 'planAmount']
      : ['rep', 'client', 'date'];

  const normalizedHeaders = headers.map((h) => ({ raw: h, norm: normalizeText(h) }));
console.log('ИЩЕМ:', rawName, 'НОРМ:', norm);
console.log('ТОРГОВЫЕ:', reps.map(r => normalizeText(r.fullName)));
  // Pass 1: exact match
  for (const field of desiredFields) {
    const keywords = FIELD_KEYWORDS[field];
    const match = normalizedHeaders.find(
      (h) => !usedHeaders.has(h.raw) && keywords.some((kw) => h.norm === kw)
    );
    if (match) {
      mapping[field] = match.raw;
      usedHeaders.add(match.raw);
    }
  }

  // Pass 2: substring match
  for (const field of desiredFields) {
    if (mapping[field]) continue;
    const keywords = FIELD_KEYWORDS[field];
    const match = normalizedHeaders.find(
      (h) => !usedHeaders.has(h.raw) && keywords.some((kw) => h.norm.includes(kw))
    );
    if (match) {
      mapping[field] = match.raw;
      usedHeaders.add(match.raw);
    }
  }

  return mapping;
}

export function parseNumber(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : 0;
  }
  const str = String(raw ?? '')
    .replace(/\u00a0/g, '')
    .replace(/\s+/g, '')
    .replace(/[₸₽$€]/g, '')
    .replace(/[^\d,.\-]/g, '');
  if (!str) return 0;
  // Handle European comma decimal vs thousands separator
  const lastComma = str.lastIndexOf(',');
  const lastDot = str.lastIndexOf('.');
  let normalized = str;
  if (lastComma > lastDot) {
    normalized = str.replace(/\./g, '').replace(',', '.');
  } else if (lastDot > lastComma) {
    normalized = str.replace(/,/g, '');
  }
  const val = Number(normalized);
  return Number.isFinite(val) ? val : 0;
}

export function parseIsoDate(raw: unknown, fallbackPeriod?: string): string {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, '0');
    const d = String(raw.getDate()).padStart(2, '0');
    const iso = `${y}-${m}-${d}`;
    return SCHEMA_LIMITS.datePattern.test(iso) ? iso : '';
  }

  if (typeof raw === 'number' && raw > 25000 && raw < 80000) {
    // Excel serial date
    const utcMs = Math.round((raw - 25569) * 86400 * 1000);
    const d = new Date(utcMs);
    if (!Number.isNaN(d.getTime())) {
      const y = d.getUTCFullYear();
      const m = String(d.getUTCMonth() + 1).padStart(2, '0');
      const day = String(d.getUTCDate()).padStart(2, '0');
      const iso = `${y}-${m}-${day}`;
      return SCHEMA_LIMITS.datePattern.test(iso) ? iso : '';
    }
  }

  const s = String(raw ?? '').trim();
  if (!s) return fallbackPeriod ? `${fallbackPeriod}-01` : '';

  // YYYY-MM-DD
  const isoMatch = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoMatch) {
    const iso = `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
    if (SCHEMA_LIMITS.datePattern.test(iso)) return iso;
  }

  // DD.MM.YYYY or DD/MM/YYYY
  const ruMatch = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (ruMatch) {
    const iso = `${ruMatch[3]}-${ruMatch[2].padStart(2, '0')}-${ruMatch[1].padStart(2, '0')}`;
    if (SCHEMA_LIMITS.datePattern.test(iso)) return iso;
  }

  // DD.MM.YY
  const shortMatch = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2})$/);
  if (shortMatch) {
    const iso = `20${shortMatch[3]}-${shortMatch[2].padStart(2, '0')}-${shortMatch[1].padStart(2, '0')}`;
    if (SCHEMA_LIMITS.datePattern.test(iso)) return iso;
  }

  return fallbackPeriod ? `${fallbackPeriod}-01` : '';
}

export function isExcludedRep(rawName: string): boolean {
  const norm = normalizeText(rawName);
  console.log('ПОИСК ТП:', rawName, '→', norm);
  if (!norm) return false;
  return EXCLUDED_REP_KEYWORDS.some((kw) => {
    const re = new RegExp(`(?:^|[^а-яёa-z])${kw}`, 'i');
    return re.test(norm);
  });
}

export function findRepAliasRule(rawName: string): RepAliasRule | null {
  const norm = normalizeText(rawName);
  console.log('ПОИСК ТП:', rawName, '→', norm);
  if (!norm) return null;
  for (const rule of REP_ALIAS_RULES) {
    const matched = rule.aliasKeywords.some((kw) => {
      const re = new RegExp(`(?:^|[^а-яёa-z])${kw}`, 'i');
      return re.test(norm);
    });
    if (matched) return rule;
  }
  return null;
}

export function resolveCanonicalRep(
  repId: string,
  repName: string,
  reps: SalesRep[]
): { repId: string; repName: string; mergedFromAlias?: string } {
  const alias = findRepAliasRule(repName);
  if (alias) {
    const target = reps.find((r) => r.id === alias.targetRepId);
    return {
      repId: target?.id || alias.targetRepId,
      repName: target?.fullName || alias.targetName,
      mergedFromAlias: alias.displayAlias,
    };
  }
  const byId = reps.find((r) => r.id === repId);
  if (byId) {
    return { repId: byId.id, repName: byId.fullName };
  }
  const byName = matchSalesRep(repName, reps);
  if (byName) {
    return { repId: byName.id, repName: byName.fullName };
  }
  return { repId, repName };
}

export function matchSalesRep(rawName: string, reps: SalesRep[]): SalesRep | null {
  const norm = normalizeText(rawName);
  console.log('ПОИСК ТП:', rawName, '→', norm);
  if (!norm) return null;

  // 0) Route transfer consolidation rules (highest priority)
  const alias = findRepAliasRule(norm);
  if (alias) {
    const target = reps.find(
      (r) =>
        r.id === alias.targetRepId ||
        normalizeText(r.fullName).includes(normalizeText(alias.targetName.split(' ')[0]))
    );
    if (target) return target;
    return {
      id: alias.targetRepId,
      ownerId: '',
      fullName: alias.targetName,
      defaultPlan: 0,
      sortOrder: 99,
      active: true,
    };
  }

  // 1) Exact match
  const exact = reps.find((r) => normalizeText(r.fullName) === norm);
  if (exact) return exact;

  // 2) Surname or partial token match (e.g. "Гридунова" matches "Гридунова Наталья Викторовна")
  const tokens = norm.split(' ').filter((t) => t.length >= 2);
  if (!tokens.length) return null;

  const surnameMatch = reps.find((r) => {
    const rTokens = normalizeText(r.fullName).split(' ');
    return tokens[0] === rTokens[0] || rTokens.includes(tokens[0]);
  });
  if (surnameMatch) return surnameMatch;

  // 3) Substring containment
  return (
    reps.find((r) => {
      const rn = normalizeText(r.fullName);
      return rn.includes(norm) || norm.includes(rn.split(' ')[0]);
    }) || null
  );
}

export function isLikelyTotalRow(text: string): boolean {
  const norm = normalizeText(text);
  return norm === 'итого' || norm === 'всего' || norm === 'total' || norm.startsWith('итого ');
}

export function getPeriodFromDate(isoDate: string, fallbackPeriod: string): string {
  if (SCHEMA_LIMITS.datePattern.test(isoDate)) {
    return isoDate.slice(0, 7);
  }
  return fallbackPeriod;
}

export function getWeekSafe(isoDate: string): number {
  return getWeekOfMonth(isoDate);
}

export function downloadExcelTemplate(importType: ImportType): void {
  const wb = XLSX.utils.book_new();
  if (importType === 'sales') {
    const ws = XLSX.utils.aoa_to_sheet([
      ['Дата', 'Торговый представитель', 'Клиент', 'Группа товаров', 'Количество', 'Сумма'],
      ['2026-12-03', 'Гридунова Наталья', 'Название клиента', 'Группа товаров', 10, 0],
    ]);
    ws['!cols'] = [{ wch: 14 }, { wch: 26 }, { wch: 28 }, { wch: 22 }, { wch: 14 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, ws, 'Продажи');
    XLSX.writeFile(wb, 'BIZON_шаблон_продажи.xlsx');
    return;
  }
  if (importType === 'receivables') {
    const ws = XLSX.utils.aoa_to_sheet([
      ['Торговый представитель', 'Клиент', 'Сумма долга', 'Просрочка (дней)', 'Дата последней оплаты'],
      ['Лесечко Оксана', 'Название клиента', 0, 0, '2026-12-01'],
    ]);
    ws['!cols'] = [{ wch: 26 }, { wch: 28 }, { wch: 16 }, { wch: 18 }, { wch: 22 }];
    XLSX.utils.book_append_sheet(wb, ws, 'Дебиторка');
    XLSX.writeFile(wb, 'BIZON_шаблон_дебиторка.xlsx');
    return;
  }
  if (importType === 'plans') {
    const ws = XLSX.utils.aoa_to_sheet([
      ['Торговый представитель', 'План'],
      ['Гридунова Наталья', 0],
      ['Лесечко Оксана', 0],
      ['Нестеренко Оксана', 0],
      ['Макагонова Екатерина', 0],
      ['Койбагорова Гульбану', 0],
      ['Шоманова Жадыра', 0],
    ]);
    ws['!cols'] = [{ wch: 28 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(wb, ws, 'Планы');
    XLSX.writeFile(wb, 'BIZON_шаблон_планы.xlsx');
    return;
  }
  const ws = XLSX.utils.aoa_to_sheet([
    ['Торговый представитель', 'Клиент', 'Дата последнего заказа'],
    ['Гридунова Наталья', 'Название клиента', ''],
  ]);
  ws['!cols'] = [{ wch: 26 }, { wch: 28 }, { wch: 24 }];
  XLSX.utils.book_append_sheet(wb, ws, 'Клиенты');
  XLSX.writeFile(wb, 'BIZON_шаблон_клиенты.xlsx');
}

export function exportRowsToExcel(fileName: string, sheetName: string, rows: Record<string, unknown>[]): void {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, fileName);
}
