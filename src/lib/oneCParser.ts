import * as XLSX from 'xlsx';
import {
  EXCLUDED_REP_DISPLAY_NAME,
  type ImportType,
  type SalesRep,
  SCHEMA_LIMITS,
} from '../types/crm';
import {
  findRepAliasRule,
  isExcludedRep,
  isLikelyTotalRow,
  matchSalesRep,
  parseIsoDate,
  parseNumber,
} from './excel';
import { isTopCategoryFolder } from './categories';
import { clampString, getPeriodLabel, normalizeText } from './format';

export interface Parsed1CSaleRow {
  repId: string;
  repName: string;
  rawRepName: string;
  clientName: string;
  productGroup: string;
  itemName: string;
  amount: number;
  quantity: number;
  date: string;
  period: string;
}

export interface Parsed1CReceivableRow {
  repId: string;
  repName: string;
  clientName: string;
  debtAmount: number;
  overdueDays: number;
  lastPaymentDate: string;
  shipmentDate: string;
  invoiceNumber: string;
  period: string;
}

export interface Parsed1CPlanRow {
  repId: string;
  repName: string;
  amount: number;
}

export interface Parsed1CClientRow {
  repId: string;
  repName: string;
  clientName: string;
  lastOrderDate: string;
}

export interface DetectedRepBlockSummary {
  repId: string;
  repName: string;
  matchedExisting: boolean;
  rowsCount: number;
  groupsCount: number;
  totalAmount: number;
  totalQuantity: number;
  groups: string[];
  headerReportedTotal: number | null;
}

export interface OneCParseResult {
  fileName: string;
  sheetName: string;
  sheetNames: string[];
  detectedType: ImportType;
  detectedPeriod: string | null;
  usedOutlineLevels: boolean;
  totalRowsScanned: number;
  totalAmount: number;
  totalQuantity: number;
  salesRows: Parsed1CSaleRow[];
  receivableRows: Parsed1CReceivableRow[];
  planRows: Parsed1CPlanRow[];
  clientRows: Parsed1CClientRow[];
  repBlocks: DetectedRepBlockSummary[];
  warnings: string[];
}

interface RawMatrixRow {
  rowIndex: number;
  cells: unknown[];
  texts: string[];
  rawFirstCell: string;
  trimmedFirstCell: string;
  indent: number;
  outlineLevel: number;
  isHidden: boolean;
}

const MONTH_NAME_MAP: Record<string, string> = {
  январ: '01',
  феврал: '02',
  март: '03',
  апрел: '04',
  май: '05',
  мая: '05',
  мае: '05',
  маю: '05',
  маем: '05',
  июн: '06',
  июл: '07',
  август: '08',
  сентябр: '09',
  октябр: '10',
  ноябр: '11',
  декабр: '12',
};

const PRODUCT_UNIT_WORDS = [
  'шт',
  'кг',
  'гр',
  'мл',
  'л',
  'уп',
  'кор',
  'пал',
  'блок',
  'бут',
  'бан',
  'арт',
  '№',
  'вес',
  'объем',
  'пачка',
  'пакет',
  'стекло',
  'ж/б',
  'пэт',
];

const CLIENT_ORG_PREFIXES = [
  'тоо ',
  'тоо"',
  'тоо«',
  'ип ',
  'ип"',
  'ооо ',
  'ооо"',
  'ао ',
  'зао ',
  'оао ',
  'чп ',
  'магазин ',
  'маг.',
  'маг ',
  'маркет ',
  'супермаркет ',
  'минимаркет ',
  'гипермаркет ',
  'аптека ',
  'кафе ',
  'бар ',
  'ресторан ',
  'столовая ',
  'павильон ',
  'киоск ',
  'точка ',
  'склад ',
  'база ',
];

const REP_PREFIX_REGEX =
  /^(торговый\s*представитель|торг\.?\s*пред\.?|тп|менеджер|агент|сотрудник|ответственный)\s*[:\-–—]?\s+/i;

const METADATA_LINE_KEYWORDS = [
  'период:',
  'период ',
  'параметры:',
  'отбор:',
  'группировка:',
  'организация:',
  'показатели:',
  'сформирован',
  'ответственный за',
  'вывел',
  'страница ',
  'валюта:',
  'единица измерения',
  'отчет по продажам',
  'отчёт по продажам',
  'анализ продаж',
  'ведомость по продажам',
  'продажи по торговым',
  'дебиторская задолженность',
  'ведомость взаиморасчетов',
  'расшифровка',
];

const HEADER_AMOUNT_KEYWORDS = [
  'сумма продаж',
  'сумма с ндс',
  'сумма без ндс',
  'сумма долга',
  'выручка',
  'продажи',
  'оборот',
  'стоимость',
  'сумма',
  'задолженность',
  'долг',
  'план',
  'конечный остаток',
  'остаток',
  'к оплате',
  'итого',
  'amount',
  'sales',
  'revenue',
  'total',
  'debt',
];

const HEADER_QTY_KEYWORDS = [
  'количество',
  'кол-во',
  'колво',
  'кол.',
  'колич.',
  'объем продаж',
  'шт',
  'qty',
  'quantity',
];

const HEADER_DATE_KEYWORDS = ['дата отгрузки', 'отгрузк', 'дата', 'date', 'последняя оплата', 'оплата', 'день'];
const HEADER_INVOICE_KEYWORDS = ['накладн', 'реализац', 'счет', 'документ', 'номер док', 'invoice'];
const HEADER_OVERDUE_KEYWORDS = ['просроч', 'дней', 'overdue', 'delay'];
const HEADER_CLIENT_KEYWORDS = ['клиент', 'контрагент', 'покупатель', 'получатель', 'client', 'customer'];
const HEADER_GROUP_KEYWORDS = ['группа', 'категория', 'бренд', 'group', 'category'];
const HEADER_REP_KEYWORDS = [
  'ответственный',
  'ответствен',
  'торговый представитель',
  'торговый',
  'представитель',
  'менеджер',
  'агент',
  'тп',
  'rep',
  'manager',
];

function extractPeriodFromText(text: string): string | null {
  const norm = normalizeText(text);
  // 1) Explicit date range DD.MM.YYYY
  const ruDate = norm.match(/\b(\d{2})[./-](\d{2})[./-](\d{4})\b/);
  if (ruDate) {
    const m = Number(ruDate[2]);
    if (m >= 1 && m <= 12) return `${ruDate[3]}-${String(m).padStart(2, '0')}`;
  }
  // 2) ISO date YYYY-MM-DD
  const isoDate = norm.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoDate) {
    const m = Number(isoDate[2]);
    if (m >= 1 && m <= 12) return `${isoDate[1]}-${String(m).padStart(2, '0')}`;
  }
  // 3) Russian month name + year (Cyrillic-safe word boundaries, JS \b does not support Cyrillic)
  const yearMatch = norm.match(/(?:^|\D)(20\d{2})(?:\D|$)/);
  if (yearMatch) {
    for (const [stem, monthNum] of Object.entries(MONTH_NAME_MAP)) {
      const re = new RegExp(`(?:^|[^а-яёa-z])${stem}[а-яё]*(?=$|[^а-яёa-z])`, 'i');
      if (re.test(norm)) {
        return `${yearMatch[1]}-${monthNum}`;
      }
    }
  }
  return null;
}

function isClientLikeText(text: string): boolean {
  const norm = normalizeText(text);
  return CLIENT_ORG_PREFIXES.some((p) => norm.startsWith(p));
}

function looksLikeMetadataLine(text: string): boolean {
  const norm = normalizeText(text);
  if (!norm) return true;
  if (norm.startsWith('итого') || norm.startsWith('всего')) return false;
  return METADATA_LINE_KEYWORDS.some((kw) => norm.includes(kw));
}

function isSubtotalLine(text: string): boolean {
  const norm = normalizeText(text);
  return (
    norm === 'итого' ||
    norm === 'всего' ||
    norm === 'итог' ||
    norm === 'total' ||
    norm === 'общий итог' ||
    norm.startsWith('итого ') ||
    norm.startsWith('всего ') ||
    norm.startsWith('подитог') ||
    norm.startsWith('промежуточный итог')
  );
}

function isGrandTotalLine(text: string): boolean {
  const norm = normalizeText(text);
  return (
    norm === 'итого' ||
    norm === 'всего' ||
    norm === 'общий итог' ||
    norm === 'итог' ||
    norm === 'итого по отчету' ||
    norm === 'итого по отчёту' ||
    norm === 'всего по отчету' ||
    norm === 'всего по отчёту' ||
    norm === 'total'
  );
}

function countLeadingSpaces(raw: string): number {
  let spaces = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === ' ' || ch === '\u00a0') spaces += 1;
    else if (ch === '\t') spaces += 4;
    else break;
  }
  return spaces;
}

function isLikelyPersonFullName(text: string): boolean {
  const clean = text.replace(/\(.*?\)/g, '').trim();
  if (clean.length < 5 || clean.length > 60) return false;
  if (/\d/.test(clean)) return false;
  if (isClientLikeText(clean)) return false;
  const norm = normalizeText(clean);
  if (PRODUCT_UNIT_WORDS.some((w) => new RegExp(`(^|\\s)${w}(\\s|\\.|,|$)`).test(norm))) {
    return false;
  }
  if (looksLikeMetadataLine(clean) || isSubtotalLine(clean)) return false;
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.length > 3) return false;
  // Every word should look like a capitalized Cyrillic/Latin name part
  return words.every((w) => /^[А-ЯЁA-Z][а-яёa-z\-'.]+$/.test(w) && w.length >= 2);
}

function cleanRepLabel(raw: string): string {
  return raw
    .replace(REP_PREFIX_REGEX, '')
    .replace(/^итого\s+(по\s+)?/i, '')
    .replace(/^всего\s+(по\s+)?/i, '')
    .replace(/:\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function getNumericValueIfClean(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (val instanceof Date) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const s = String(val).trim();
  if (!s) return null;
  // Reject strings that look like dates or have lots of letters
  if (/^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(s)) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return null;
  const letters = s.replace(/[^a-zA-Zа-яА-ЯёЁ]/g, '');
  if (letters.length > 3) return null;
  const stripped = s.replace(/[\s\u00a0.,\-+₸₽$€%]/g, '');
  if (!/^\d+$/.test(stripped)) return null;
  const num = parseNumber(s);
  return Number.isFinite(num) ? num : null;
}

function isDateCell(val: unknown): boolean {
  if (val instanceof Date && !Number.isNaN(val.getTime())) return true;
  if (typeof val === 'string') {
    const s = val.trim();
    return (
      /^\d{1,2}[./-]\d{1,2}[./-]\d{2,4}$/.test(s) || /^\d{4}-\d{2}-\d{2}/.test(s)
    );
  }
  return false;
}

function readSheetMatrix(sheet: XLSX.WorkSheet): {
  rows: RawMatrixRow[];
  colCount: number;
  usedOutlineLevels: boolean;
} {
  const ref = sheet['!ref'];
  if (!ref) return { rows: [], colCount: 0, usedOutlineLevels: false };
  const range = XLSX.utils.decode_range(ref);
  const rowMeta = (sheet['!rows'] || []) as Array<{ level?: number; hidden?: boolean } | undefined>;

  // Expand horizontal merged cells so merged headers/labels remain readable
  const mergedLookup = new Map<string, unknown>();
  const merges = sheet['!merges'] || [];
  for (const m of merges) {
    const originAddr = XLSX.utils.encode_cell({ r: m.s.r, c: m.s.c });
    const originCell = sheet[originAddr];
    if (!originCell) continue;
    for (let c = m.s.c + 1; c <= m.e.c; c++) {
      // Only propagate text inside header area or when single row merge
      if (m.s.r === m.e.r && typeof originCell.v === 'string') {
        mergedLookup.set(`${m.s.r}:${c}`, originCell.v);
      }
    }
  }

  let maxOutline = 0;
  const colCount = Math.min(40, range.e.c - range.s.c + 1);
  const rows: RawMatrixRow[] = [];

  for (let r = range.s.r; r <= range.e.r; r++) {
    const cells: unknown[] = [];
    const texts: string[] = [];
    let hasContent = false;

    for (let cOff = 0; cOff < colCount; cOff++) {
      const c = range.s.c + cOff;
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = sheet[addr];
      let val: unknown = cell ? cell.v : '';
      if ((val === '' || val === undefined) && mergedLookup.has(`${r}:${c}`)) {
        val = mergedLookup.get(`${r}:${c}`);
      }
      const txt =
        val instanceof Date
          ? val.toISOString().slice(0, 10)
          : String(cell?.w ?? val ?? '');
      if (String(val ?? '').trim() !== '' || txt.trim() !== '') {
        hasContent = true;
      }
      cells.push(val);
      texts.push(txt);
    }

    if (!hasContent) continue;

    // First non-empty text cell for hierarchy detection
    let rawFirstCell = '';
    for (let cOff = 0; cOff < Math.min(3, colCount); cOff++) {
      const t = texts[cOff];
      if (t && t.trim() !== '' && getNumericValueIfClean(cells[cOff]) === null && !isDateCell(cells[cOff])) {
        rawFirstCell = t;
        break;
      }
    }

    const level = rowMeta[r]?.level ?? 0;
    if (level > maxOutline) maxOutline = level;

    rows.push({
      rowIndex: r,
      cells,
      texts,
      rawFirstCell,
      trimmedFirstCell: rawFirstCell.trim(),
      indent: countLeadingSpaces(rawFirstCell),
      outlineLevel: level,
      isHidden: Boolean(rowMeta[r]?.hidden),
    });
  }

  return { rows, colCount, usedOutlineLevels: maxOutline > 0 };
}

interface DetectedColumns {
  headerRowIdx: number; // index inside matrix.rows (-1 if none)
  dataStartIdx: number;
  nameCol: number;
  amountCol: number;
  qtyCol: number;
  dateCol: number;
  invoiceCol: number;
  clientCol: number;
  groupCol: number;
  repCol: number;
  overdueCol: number;
  lastPayCol: number;
}

function detectColumnsAndHeaders(rows: RawMatrixRow[], colCount: number): DetectedColumns {
  let headerRowIdx = -1;
  let bestHeaderScore = 0;

  // Scan top 20 rows for the best 1C column header row
  for (let i = 0; i < Math.min(20, rows.length); i++) {
    const row = rows[i];
    let score = 0;
    let nonEmptyText = 0;
    for (let c = 0; c < colCount; c++) {
      const t = normalizeText(row.texts[c] || '');
      if (!t || getNumericValueIfClean(row.cells[c]) !== null) continue;
      nonEmptyText++;
      if (HEADER_AMOUNT_KEYWORDS.some((kw) => t.includes(kw))) score += 3;
      if (HEADER_QTY_KEYWORDS.some((kw) => t.includes(kw))) score += 2;
      if (HEADER_DATE_KEYWORDS.some((kw) => t.includes(kw))) score += 2;
      if (HEADER_INVOICE_KEYWORDS.some((kw) => t.includes(kw))) score += 3;
      if (HEADER_OVERDUE_KEYWORDS.some((kw) => t.includes(kw))) score += 3;
      if (HEADER_CLIENT_KEYWORDS.some((kw) => t.includes(kw))) score += 2;
      if (HEADER_GROUP_KEYWORDS.some((kw) => t.includes(kw))) score += 2;
      if (HEADER_REP_KEYWORDS.some((kw) => t.includes(kw))) score += 3;
      if (t.includes('номенклатур') || t.includes('товар') || t.includes('наименован') || t.includes('показател')) {
        score += 3;
      }
    }
    if (nonEmptyText >= 2 && score > bestHeaderScore) {
      bestHeaderScore = score;
      headerRowIdx = i;
    }
  }

  let dataStartIdx = 0;
  let nameCol = 0;
  let amountCol = -1;
  let qtyCol = -1;
  let dateCol = -1;
  let invoiceCol = -1;
  let clientCol = -1;
  let groupCol = -1;
  let repCol = -1;
  let overdueCol = -1;
  let lastPayCol = -1;

  if (headerRowIdx >= 0 && bestHeaderScore >= 3) {
    // Combine header row + potential sub-header row immediately after (1C merged headers)
    const combinedTexts: string[] = [];
    for (let c = 0; c < colCount; c++) {
      const h1 = normalizeText(rows[headerRowIdx].texts[c] || '');
      const h2Raw = rows[headerRowIdx + 1];
      const h2LooksLikeHeader =
        h2Raw &&
        h2Raw.cells.every((cell) => getNumericValueIfClean(cell) === null) &&
        h2Raw.texts.some((t) => {
          const n = normalizeText(t);
          return (
            HEADER_AMOUNT_KEYWORDS.some((kw) => n.includes(kw)) ||
            HEADER_QTY_KEYWORDS.some((kw) => n.includes(kw)) ||
            n === 'сумма' ||
            n === 'кол.' ||
            n === 'продажа'
          );
        });
      const h2 = h2LooksLikeHeader ? normalizeText(h2Raw.texts[c] || '') : '';
      combinedTexts.push(`${h1} ${h2}`.trim());
      if (h2LooksLikeHeader) dataStartIdx = headerRowIdx + 2;
    }
    if (dataStartIdx === 0) dataStartIdx = headerRowIdx + 1;

    // Assign column roles by header keywords
    combinedTexts.forEach((h, c) => {
      if (!h) return;
      if (repCol === -1 && HEADER_REP_KEYWORDS.some((kw) => h.includes(kw))) repCol = c;
      if (clientCol === -1 && HEADER_CLIENT_KEYWORDS.some((kw) => h.includes(kw))) clientCol = c;
      if (groupCol === -1 && HEADER_GROUP_KEYWORDS.some((kw) => h.includes(kw))) groupCol = c;
      if (invoiceCol === -1 && HEADER_INVOICE_KEYWORDS.some((kw) => h.includes(kw))) invoiceCol = c;
      if (overdueCol === -1 && HEADER_OVERDUE_KEYWORDS.some((kw) => h.includes(kw))) overdueCol = c;
      if (lastPayCol === -1 && h.includes('оплат') && h.includes('дат')) lastPayCol = c;
      if (h.includes('отгрузк') && h.includes('дат')) {
        dateCol = c;
      } else if (dateCol === -1 && HEADER_DATE_KEYWORDS.some((kw) => h.includes(kw)) && c !== lastPayCol) {
        dateCol = c;
      }
      if (qtyCol === -1 && HEADER_QTY_KEYWORDS.some((kw) => h.includes(kw))) qtyCol = c;
    });

    // Prefer explicit sales/debt revenue column for amountCol (avoid price/cost/margin/invoice columns!)
    let bestAmtPriority = 0;
    combinedTexts.forEach((h, c) => {
      if (
        !h ||
        c === qtyCol ||
        c === overdueCol ||
        c === dateCol ||
        c === lastPayCol ||
        c === invoiceCol ||
        c === repCol ||
        c === clientCol
      ) {
        return;
      }
      if (h.includes('цена') || h.includes('скидк') || h.includes('рентаб') || h.includes('%') || h.includes('доля')) {
        return;
      }
      let p = 0;
      if (
        h.includes('сумма продаж') ||
        h.includes('выручка') ||
        h.includes('сумма долга') ||
        h.includes('долг, тг') ||
        h.includes('долг тг') ||
        h.includes('дебитор')
      ) {
        p = 10;
      } else if (h.includes('сумма с ндс') || h.includes('стоимость продаж') || h.includes('продажи')) {
        p = 9;
      } else if (h.includes('сумма без ндс') || h.includes('оборот') || h.includes('задолженность') || h.includes('долг')) {
        p = 8;
      } else if (h.includes('сумма') || h.includes('конечный остаток')) {
        p = 7;
      } else if (h.includes('итого') || h.includes('план')) {
        p = 6;
      } else if (HEADER_AMOUNT_KEYWORDS.some((kw) => h.includes(kw))) {
        p = 4;
      }
      if (p > bestAmtPriority) {
        bestAmtPriority = p;
        amountCol = c;
      }
    });

    // Name column
    const foundName = combinedTexts.findIndex(
      (h, c) =>
        c !== amountCol &&
        c !== qtyCol &&
        c !== dateCol &&
        c !== overdueCol &&
        (h.includes('номенклатур') ||
          h.includes('товар') ||
          h.includes('наименован') ||
          h.includes('аналитик') ||
          h.includes('показател') ||
          h.includes('подразделен'))
    );
    nameCol = foundName >= 0 ? foundName : repCol >= 0 ? repCol : clientCol >= 0 ? clientCol : 0;
  }

  // Statistical fallback when headers are missing or ambiguous!
  const sampleRows = rows.slice(dataStartIdx, dataStartIdx + 250);
  if (amountCol === -1 || nameCol === -1) {
    const colStats = Array.from({ length: colCount }, (_, c) => {
      let numCount = 0;
      let textCount = 0;
      let dateCount = 0;
      let sumAbs = 0;
      for (const r of sampleRows) {
        const val = r.cells[c];
        if (val === '' || val === null || val === undefined) continue;
        if (isDateCell(val)) {
          dateCount++;
        } else {
          const n = getNumericValueIfClean(val);
          if (n !== null) {
            numCount++;
            sumAbs += Math.abs(n);
          } else if (String(val).trim().length > 1) {
            textCount++;
          }
        }
      }
      const avgAbs = numCount > 0 ? sumAbs / numCount : 0;
      return { c, numCount, textCount, dateCount, sumAbs, avgAbs };
    });

    if (nameCol === -1) {
      const bestText = [...colStats].sort((a, b) => b.textCount - a.textCount)[0];
      nameCol = bestText ? bestText.c : 0;
    }

    if (dateCol === -1) {
      const bestDate = colStats.find((s) => s.dateCount >= 2);
      if (bestDate) dateCol = bestDate.c;
    }

    if (amountCol === -1) {
      const numericCols = colStats
        .filter((s) => s.c !== nameCol && s.c !== dateCol && s.c !== overdueCol && s.numCount >= 2)
        .sort((a, b) => b.sumAbs - a.sumAbs);
      if (numericCols.length > 0) {
        amountCol = numericCols[0].c;
        if (qtyCol === -1 && numericCols.length >= 2) {
          // Pick smaller-magnitude numeric column as quantity if clearly smaller than amount
          const candidateQty = numericCols[1];
          if (candidateQty.avgAbs < numericCols[0].avgAbs * 0.5) {
            qtyCol = candidateQty.c;
          }
        }
      }
    }
  }

  return {
    headerRowIdx,
    dataStartIdx,
    nameCol,
    amountCol,
    qtyCol,
    dateCol,
    invoiceCol,
    clientCol,
    groupCol,
    repCol,
    overdueCol,
    lastPayCol,
  };
}

function getRowLabel(row: RawMatrixRow, nameCol: number): string {
  const direct = (row.texts[nameCol] || '').trim();
  if (direct && getNumericValueIfClean(row.cells[nameCol]) === null && !isDateCell(row.cells[nameCol])) {
    return direct;
  }
  return row.trimmedFirstCell;
}

function getRowAmount(row: RawMatrixRow, amountCol: number): number {
  if (amountCol < 0) return 0;
  return getNumericValueIfClean(row.cells[amountCol]) ?? 0;
}

function getRowQty(row: RawMatrixRow, qtyCol: number): number {
  if (qtyCol < 0) return 0;
  return getNumericValueIfClean(row.cells[qtyCol]) ?? 0;
}

function isFlatTabular1CExport(
  rows: RawMatrixRow[],
  cols: DetectedColumns,
  reps: SalesRep[]
): boolean {
  // Flat table if distinct rep column AND distinct item/client/group column are populated on nearly every row
  if (cols.repCol < 0) return false;
  const otherCol = cols.clientCol >= 0 ? cols.clientCol : cols.groupCol >= 0 ? cols.groupCol : -1;
  if (otherCol < 0 || otherCol === cols.repCol) return false;

  const sample = rows.slice(cols.dataStartIdx, cols.dataStartIdx + 30);
  if (sample.length === 0) return false;
  let populated = 0;
  for (const r of sample) {
    const repTxt = (r.texts[cols.repCol] || '').trim();
    const otherTxt = (r.texts[otherCol] || '').trim();
    if (repTxt && otherTxt && (matchSalesRep(repTxt, reps) || isLikelyPersonFullName(repTxt))) {
      populated++;
    }
  }
  return populated / sample.length >= 0.5;
}

export async function parseOneCExcelFile(
  file: File,
  reps: SalesRep[],
  requestedType: ImportType,
  fallbackPeriod: string,
  targetSheet?: string
): Promise<OneCParseResult> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true, cellStyles: true });
  const sheetNames = workbook.SheetNames;
  if (!sheetNames.length) {
    throw new Error('Файл Excel не содержит ни одного листа.');
  }

  const sheetName = targetSheet && sheetNames.includes(targetSheet) ? targetSheet : sheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  const matrix = readSheetMatrix(sheet);

  const fileName = clampString(file.name, SCHEMA_LIMITS.fileNameMax);
  const warnings: string[] = [];

  if (matrix.rows.length === 0) {
    throw new Error('Выбранный лист Excel пустой.');
  }

  // 1) Auto-detect report period from title rows or file name
  let detectedPeriod: string | null = extractPeriodFromText(file.name);
  if (!detectedPeriod) {
    for (let i = 0; i < Math.min(12, matrix.rows.length); i++) {
      const joined = matrix.rows[i].texts.join(' ');
      const found = extractPeriodFromText(joined);
      if (found) {
        detectedPeriod = found;
        break;
      }
    }
  }
  const activePeriod = detectedPeriod || fallbackPeriod;

  // 2) Auto-detect columns and header location
  const cols = detectColumnsAndHeaders(matrix.rows, matrix.colCount);
  const looksLikeReceivablesReport =
    requestedType === 'sales' &&
    cols.repCol >= 0 &&
    cols.clientCol >= 0 &&
    cols.invoiceCol >= 0 &&
    cols.amountCol >= 0;

  if (requestedType === 'receivables' || looksLikeReceivablesReport) {
    return parseReceivablesAuto(
      fileName,
      sheetName,
      sheetNames,
      matrix.rows,
      cols,
      reps,
      activePeriod,
      detectedPeriod,
      matrix.usedOutlineLevels
    );
  }

  if (requestedType === 'plans') {
    return parsePlansAuto(
      fileName,
      sheetName,
      sheetNames,
      matrix.rows,
      cols,
      reps,
      activePeriod,
      detectedPeriod,
      matrix.usedOutlineLevels
    );
  }

  if (requestedType === 'clients') {
    return parseClientsAuto(
      fileName,
      sheetName,
      sheetNames,
      matrix.rows,
      cols,
      reps,
      activePeriod,
      detectedPeriod,
      matrix.usedOutlineLevels
    );
  }

  // 3) SALES — Auto-detect flat tabular vs hierarchical 1C grouped rep blocks!
  if (cols.amountCol < 0) {
    warnings.push(
      'Не удалось однозначно определить колонку с суммами. Проверьте предпросмотр перед сохранением.'
    );
  }

  const isFlat = isFlatTabular1CExport(matrix.rows, cols, reps);
  const rawSales: Parsed1CSaleRow[] = [];
  const headerTotalsByRep = new Map<string, number>();
  const matchedExistingMap = new Map<string, boolean>();
  const mergedAliasesUsed = new Map<string, string>();
  let excludedRowsCount = 0;

  if (isFlat) {
    for (let i = cols.dataStartIdx; i < matrix.rows.length; i++) {
      const row = matrix.rows[i];
      const rawRep = (row.texts[cols.repCol] || '').trim();
      const rawClient = cols.clientCol >= 0 ? (row.texts[cols.clientCol] || '').trim() : '';
      const rawGroup = cols.groupCol >= 0 ? (row.texts[cols.groupCol] || '').trim() : '';
      if (!rawRep || isLikelyTotalRow(rawRep) || isLikelyTotalRow(rawClient)) continue;
      if (looksLikeMetadataLine(rawRep)) continue;

      const cleanedRep = cleanRepLabel(rawRep);
      if (isExcludedRep(cleanedRep)) {
        excludedRowsCount++;
        continue;
      }

      const amt = getRowAmount(row, cols.amountCol);
      const qty = getRowQty(row, cols.qtyCol);
      if (amt === 0 && qty === 0) continue;

      const aliasRule = findRepAliasRule(cleanedRep);
      const matched = matchSalesRep(cleanedRep, reps);
      const repId = matched ? matched.id : makeUnmatchedRepId(cleanedRep);
      const repName = matched ? matched.fullName : cleanedRep;
      matchedExistingMap.set(repId, Boolean(matched));
      if (aliasRule) {
        mergedAliasesUsed.set(aliasRule.displayAlias, repName);
      }

      const dateVal =
        cols.dateCol >= 0
          ? parseIsoDate(row.cells[cols.dateCol], activePeriod) || `${activePeriod}-01`
          : `${activePeriod}-01`;
      const periodVal = SCHEMA_LIMITS.datePattern.test(dateVal) ? dateVal.slice(0, 7) : activePeriod;

      rawSales.push({
        repId,
        repName,
        rawRepName: cleanedRep,
        clientName: rawClient || `Продажи (${repName})`,
        productGroup: rawGroup || 'Без группы',
        itemName: rawGroup || 'Продажа',
        amount: amt,
        quantity: qty,
        date: dateVal,
        period: periodVal,
      });
    }
  } else {
    // === CORE 1C HIERARCHICAL BLOCK PARSER ===
    // Rep header row -> consecutive product group & item rows -> next Rep header row -> ...
    interface BlockItem {
      row: RawMatrixRow;
      label: string;
      amount: number;
      quantity: number;
      date: string;
      period: string;
      clientHint: string;
      groupHint: string;
      isSubtotal: boolean;
      isGrandTotal: boolean;
    }

    interface RepBlockRaw {
      repId: string;
      repName: string;
      rawRepName: string;
      rawRepKey: string;
      matchedExisting: boolean;
      repLevel: number;
      repIndent: number;
      headerAmount: number;
      headerQty: number;
      excluded?: boolean;
      items: BlockItem[];
    }

    const blocks: RepBlockRaw[] = [];
    let currentBlock: RepBlockRaw | null = null;
    let firstDiscoveredRepLevel: number | null = null;

    // Check if the file contains any known reps at all (helps tighten heuristic for unknown names)
    const knownRepRowIndices = new Set<number>();
    for (let i = cols.dataStartIdx; i < matrix.rows.length; i++) {
      const label = getRowLabel(matrix.rows[i], cols.nameCol);
      if (!label || isSubtotalLine(label) || looksLikeMetadataLine(label)) continue;
      const cleaned = cleanRepLabel(label);
      if (matchSalesRep(cleaned, reps)) {
        knownRepRowIndices.add(i);
      }
    }
    const fileHasKnownReps = knownRepRowIndices.size > 0;

    for (let i = cols.dataStartIdx; i < matrix.rows.length; i++) {
      const row = matrix.rows[i];
      const label = getRowLabel(row, cols.nameCol);
      if (!label) continue;
      if (looksLikeMetadataLine(label)) continue;

      if (isGrandTotalLine(label)) {
        // Grand total ends the active rep block
        currentBlock = null;
        continue;
      }

      if (isSubtotalLine(label)) {
        // Rep subtotal like "Итого Гридунова Наталья" closes the block cleanly without double-counting
        if (currentBlock) {
          const cleanedSub = cleanRepLabel(label);
          if (
            cleanedSub &&
            (normalizeText(cleanedSub).includes(normalizeText(currentBlock.repName.split(' ')[0])) ||
              normalizeText(cleanedSub).includes(normalizeText(currentBlock.rawRepName.split(' ')[0])))
          ) {
            const subAmt = getRowAmount(row, cols.amountCol);
            if (subAmt !== 0 && currentBlock.headerAmount === 0) {
              currentBlock.headerAmount = subAmt;
            }
            currentBlock = null;
          }
        }
        continue;
      }

      const cleanedLabel = cleanRepLabel(label);
      const rawRepKey = normalizeText(cleanedLabel);
      const excludedMatch = isExcludedRep(cleanedLabel);
      const aliasRule = findRepAliasRule(cleanedLabel);
      const matchedRep = excludedMatch ? null : matchSalesRep(cleanedLabel, reps);
      const hasExplicitRepPrefix = REP_PREFIX_REGEX.test(label);
      const amt = getRowAmount(row, cols.amountCol);
      const qty = getRowQty(row, cols.qtyCol);

      const hasPatronymicOrThreeWords = (name: string): boolean => {
        const w = name.trim().split(/\s+/);
        if (w.length === 3 && isLikelyPersonFullName(name)) return true;
        return /(ович|евич|ич|овна|евна|ична|кызы|улы|ұлы|қызы)$/i.test(name);
      };

      // Should this row start a new sales representative block?
      let startsNewRep = false;
      if (excludedMatch) {
        if (!currentBlock || !currentBlock.excluded) {
          startsNewRep = true;
        } else {
          continue;
        }
      } else if (hasExplicitRepPrefix) {
        startsNewRep = true;
      } else if (matchedRep) {
        const switchingAliasAndActive =
          currentBlock &&
          currentBlock.repId === matchedRep.id &&
          currentBlock.rawRepKey !== rawRepKey &&
          Boolean(aliasRule) !== Boolean(findRepAliasRule(currentBlock.rawRepName));

        if (!currentBlock || currentBlock.repId !== matchedRep.id || switchingAliasAndActive) {
          if (
            !matrix.usedOutlineLevels ||
            firstDiscoveredRepLevel === null ||
            row.outlineLevel <= firstDiscoveredRepLevel + 1
          ) {
            startsNewRep = true;
          }
        } else {
          continue;
        }
      } else if (isLikelyPersonFullName(cleanedLabel) && !isClientLikeText(cleanedLabel)) {
        if (matrix.usedOutlineLevels && firstDiscoveredRepLevel !== null) {
          if (row.outlineLevel <= firstDiscoveredRepLevel) {
            startsNewRep = true;
          }
        } else if (!fileHasKnownReps) {
          if (row.indent === 0 && (amt === 0 || !currentBlock || hasPatronymicOrThreeWords(cleanedLabel))) {
            startsNewRep = true;
          }
        } else if (
          hasPatronymicOrThreeWords(cleanedLabel) &&
          currentBlock &&
          row.outlineLevel <= currentBlock.repLevel &&
          row.indent <= currentBlock.repIndent
        ) {
          startsNewRep = true;
        }
      }

      if (startsNewRep) {
        if (firstDiscoveredRepLevel === null) {
          firstDiscoveredRepLevel = row.outlineLevel;
        }
        if (excludedMatch) {
          currentBlock = {
            repId: 'excluded_lyapunova',
            repName: EXCLUDED_REP_DISPLAY_NAME,
            rawRepName: cleanedLabel,
            rawRepKey,
            matchedExisting: false,
            repLevel: row.outlineLevel,
            repIndent: row.indent,
            headerAmount: 0,
            headerQty: 0,
            excluded: true,
            items: [],
          };
          excludedRowsCount++;
          continue;
        }
        const repId = matchedRep ? matchedRep.id : makeUnmatchedRepId(cleanedLabel);
        const repName = matchedRep ? matchedRep.fullName : cleanedLabel;
        matchedExistingMap.set(repId, Boolean(matchedRep));
        if (aliasRule) {
          mergedAliasesUsed.set(aliasRule.displayAlias, repName);
        }

        const block: RepBlockRaw = {
          repId,
          repName,
          rawRepName: cleanedLabel,
          rawRepKey,
          matchedExisting: Boolean(matchedRep),
          repLevel: row.outlineLevel,
          repIndent: row.indent,
          headerAmount: amt,
          headerQty: qty,
          items: [],
        };
        blocks.push(block);
        currentBlock = block;
        if (amt > 0) {
          headerTotalsByRep.set(repId, (headerTotalsByRep.get(repId) || 0) + amt);
        }
        continue;
      }

      // Skip all rows inside excluded rep block (sales & returns!)
      if (!currentBlock) continue;
      if (currentBlock.excluded) {
        excludedRowsCount++;
        continue;
      }

      const dateVal =
        cols.dateCol >= 0
          ? parseIsoDate(row.cells[cols.dateCol], activePeriod) || `${activePeriod}-01`
          : `${activePeriod}-01`;
      const periodVal = SCHEMA_LIMITS.datePattern.test(dateVal) ? dateVal.slice(0, 7) : activePeriod;

      currentBlock.items.push({
        row,
        label,
        amount: amt,
        quantity: qty,
        date: dateVal,
        period: periodVal,
        clientHint: cols.clientCol >= 0 ? (row.texts[cols.clientCol] || '').trim() : '',
        groupHint: cols.groupCol >= 0 ? (row.texts[cols.groupCol] || '').trim() : '',
        isSubtotal: false,
        isGrandTotal: false,
      });
    }

    // === MERGE & DEDUPLICATE (ANTI-DOUBLE-COUNTING) INSIDE EACH REP BLOCK ===
    for (const block of blocks) {
      if (block.items.length === 0) {
        if (block.headerAmount !== 0) {
          rawSales.push({
            repId: block.repId,
            repName: block.repName,
            rawRepName: block.rawRepName,
            clientName: `Общие продажи (${block.repName})`,
            productGroup: 'Общие продажи',
            itemName: block.repName,
            amount: block.headerAmount,
            quantity: block.headerQty,
            date: `${activePeriod}-01`,
            period: activePeriod,
          });
        }
        continue;
      }

      // Check whether outline levels vary within this block
      const levelSet = new Set(block.items.map((it) => it.row.outlineLevel));
      const hasNestedOutline = matrix.usedOutlineLevels && levelSet.size > 1;
      const indentSet = new Set(block.items.map((it) => it.row.indent));
      const hasNestedIndent = !hasNestedOutline && indentSet.size > 1;

      const groupStack: Array<{ depth: number; name: string }> = [];
      let currentClient = '';
      let currentTopFolder = '';
      let currentGroup = '';

      if (hasNestedOutline || hasNestedIndent) {
        const getDepth = (it: BlockItem) =>
          hasNestedOutline ? it.row.outlineLevel : it.row.indent;

        for (let idx = 0; idx < block.items.length; idx++) {
          const item = block.items[idx];
          const depth = getDepth(item);
          const next = block.items[idx + 1];
          const hasChildren = Boolean(next && getDepth(next) > depth);

          while (groupStack.length > 0 && groupStack[groupStack.length - 1].depth >= depth) {
            groupStack.pop();
          }

          if (hasChildren) {
            if (isClientLikeText(item.label)) {
              currentClient = item.label;
            } else {
              groupStack.push({ depth, name: item.label });
            }
            continue;
          }

          // Leaf row -> save sale (prevents double-counting parent group totals!)
          if (item.amount === 0 && item.quantity === 0) continue;

          const stackPath = groupStack.map((g) => g.name).join(' / ');
          const activeGroup =
            item.groupHint ||
            (stackPath
              ? !isClientLikeText(item.label) &&
                normalizeText(groupStack[groupStack.length - 1].name) !== normalizeText(item.label)
                ? `${stackPath} / ${item.label}`
                : stackPath
              : '') ||
            item.label;
          const activeClient =
            item.clientHint ||
            currentClient ||
            (isClientLikeText(item.label) ? item.label : `Продажи (${block.repName})`);

          rawSales.push({
            repId: block.repId,
            repName: block.repName,
            rawRepName: block.rawRepName,
            clientName: activeClient,
            productGroup: activeGroup || 'Без группы',
            itemName: item.label,
            amount: item.amount,
            quantity: item.quantity,
            date: item.date,
            period: item.period,
          });
        }
      } else {
        // Flat rows inside rep block:
        const rawBlockSum = block.items.reduce((acc, it) => acc + it.amount, 0);
        const headerTotalExists = block.headerAmount > 0;
        const alreadyMatchesHeader =
          headerTotalExists &&
          Math.abs(rawBlockSum - block.headerAmount) <= Math.max(1, block.headerAmount * 0.005);
        const allowSingleChildDedup = headerTotalExists && rawBlockSum > block.headerAmount * 1.01;

        for (let idx = 0; idx < block.items.length; idx++) {
          const item = block.items[idx];

          // A row with text and zero amount/qty is a group or client section heading
          if (item.amount === 0 && item.quantity === 0) {
            if (isClientLikeText(item.label)) {
              currentClient = item.label;
            } else if (isTopCategoryFolder(item.label)) {
              currentTopFolder = item.label;
              currentGroup = '';
            } else {
              currentGroup = item.label;
            }
            continue;
          }

          // Skip subtotal deduplication if raw sum already equals the rep header total!
          if (!alreadyMatchesHeader && item.amount > 0 && idx < block.items.length - 1) {
            let running = 0;
            let runningQty = 0;
            let matchedSpan = 0;
            for (let j = idx + 1; j < Math.min(block.items.length, idx + 40); j++) {
              const nextAmt = block.items[j].amount;
              const nextQty = block.items[j].quantity;
              if (nextAmt <= 0) break;
              running += nextAmt;
              runningQty += nextQty;
              const amtMatch = Math.abs(running - item.amount) <= Math.max(1, item.amount * 0.005);
              const qtyMatch =
                item.quantity === 0 ||
                runningQty === 0 ||
                Math.abs(runningQty - item.quantity) <= Math.max(0.01, item.quantity * 0.01);
              if (amtMatch && qtyMatch) {
                matchedSpan = j - idx;
                break;
              }
              if (running > item.amount * 1.01) break;
            }
            const nextItem = block.items[idx + 1];
            const isSingleChildParent =
              allowSingleChildDedup &&
              matchedSpan === 1 &&
              nextItem &&
              normalizeText(item.label) !== normalizeText(nextItem.label);
            if (matchedSpan >= 2 || isSingleChildParent) {
              if (isClientLikeText(item.label)) {
                currentClient = item.label;
              } else if (isTopCategoryFolder(item.label)) {
                currentTopFolder = item.label;
                currentGroup = '';
              } else {
                currentGroup = item.label;
              }
              continue;
            }
          }

          const combinedPath =
            currentTopFolder && currentGroup
              ? `${currentTopFolder} / ${currentGroup}`
              : currentTopFolder
              ? `${currentTopFolder} / ${item.label}`
              : currentGroup || item.label;
          const activeGroup = item.groupHint || combinedPath;
          const activeClient =
            item.clientHint ||
            currentClient ||
            (isClientLikeText(item.label) ? item.label : `Продажи (${block.repName})`);

          rawSales.push({
            repId: block.repId,
            repName: block.repName,
            rawRepName: block.rawRepName,
            clientName: activeClient,
            productGroup: activeGroup || 'Без группы',
            itemName: item.label,
            amount: item.amount,
            quantity: item.quantity,
            date: item.date,
            period: item.period,
          });
        }
      }
    }
  }

  // Merge sales by (repId + period + date + productGroup + clientName) so each rep's totals are cleanly consolidated
  const aggregatedMap = new Map<string, Parsed1CSaleRow>();
  for (const s of rawSales) {
    const key = `${s.repId}|${s.period}|${s.date}|${normalizeText(s.productGroup)}|${normalizeText(s.clientName)}`;
    const prev = aggregatedMap.get(key);
    if (prev) {
      prev.amount += s.amount;
      prev.quantity += s.quantity;
    } else {
      aggregatedMap.set(key, { ...s });
    }
  }

  const salesRows = Array.from(aggregatedMap.values());

  // Build per-rep summary blocks
  const summaryMap = new Map<
    string,
    {
      repId: string;
      repName: string;
      matchedExisting: boolean;
      rowsCount: number;
      totalAmount: number;
      totalQuantity: number;
      groups: Set<string>;
    }
  >();

  for (const s of salesRows) {
    let entry = summaryMap.get(s.repId);
    if (!entry) {
      entry = {
        repId: s.repId,
        repName: s.repName,
        matchedExisting: matchedExistingMap.get(s.repId) ?? false,
        rowsCount: 0,
        totalAmount: 0,
        totalQuantity: 0,
        groups: new Set<string>(),
      };
      summaryMap.set(s.repId, entry);
    }
    entry.rowsCount += 1;
    entry.totalAmount += s.amount;
    entry.totalQuantity += s.quantity;
    entry.groups.add(s.productGroup);
  }

  const repBlocks: DetectedRepBlockSummary[] = Array.from(summaryMap.values())
    .map((e) => ({
      repId: e.repId,
      repName: e.repName,
      matchedExisting: e.matchedExisting,
      rowsCount: e.rowsCount,
      groupsCount: e.groups.size,
      totalAmount: e.totalAmount,
      totalQuantity: e.totalQuantity,
      groups: Array.from(e.groups).slice(0, 6),
      headerReportedTotal: headerTotalsByRep.has(e.repId)
        ? headerTotalsByRep.get(e.repId)!
        : null,
    }))
    .sort((a, b) => b.totalAmount - a.totalAmount);

  if (excludedRowsCount > 0) {
    warnings.push(
      `Исключён торговый представитель: ${EXCLUDED_REP_DISPLAY_NAME} (пропущено строк: ${excludedRowsCount})`
    );
  }

  mergedAliasesUsed.forEach((targetName, aliasName) => {
    warnings.push(`Объединены маршруты: ${aliasName} → ${targetName}`);
  });

  if (salesRows.length === 0) {
    warnings.push(
      'Не удалось распознать блоки торговых представителей и строки продаж. Убедитесь, что выбран лист с отчётом 1С.'
    );
  }

  if (detectedPeriod && detectedPeriod !== fallbackPeriod) {
    warnings.push(
      `В файле определён период: ${getPeriodLabel(detectedPeriod)}. Данные будут сохранены за этот месяц.`
    );
  }

  const totalAmount = salesRows.reduce((acc, r) => acc + r.amount, 0);
  const totalQuantity = salesRows.reduce((acc, r) => acc + r.quantity, 0);

  return {
    fileName,
    sheetName,
    sheetNames,
    detectedType: 'sales',
    detectedPeriod,
    usedOutlineLevels: matrix.usedOutlineLevels,
    totalRowsScanned: matrix.rows.length,
    totalAmount,
    totalQuantity,
    salesRows,
    receivableRows: [],
    planRows: [],
    clientRows: [],
    repBlocks,
    warnings,
  };
}

function makeUnmatchedRepId(name: string): string {
  let hash = 5381;
  const norm = normalizeText(name);
  for (let i = 0; i < norm.length; i++) {
    hash = ((hash << 5) + hash + norm.charCodeAt(i)) | 0;
  }
  return `rep_ext_${Math.abs(hash).toString(36)}`.slice(0, SCHEMA_LIMITS.idMax);
}

function parseReceivablesAuto(
  fileName: string,
  sheetName: string,
  sheetNames: string[],
  rows: RawMatrixRow[],
  cols: DetectedColumns,
  reps: SalesRep[],
  activePeriod: string,
  detectedPeriod: string | null,
  usedOutlineLevels: boolean
): OneCParseResult {
  const receivableRows: Parsed1CReceivableRow[] = [];
  let currentRep: { id: string; name: string; excluded?: boolean } = {
    id: 'unassigned',
    name: 'Не указан',
  };
  const repTotals = new Map<string, DetectedRepBlockSummary>();
  const mergedAliases = new Map<string, string>();
  let excludedCount = 0;

  for (let i = cols.dataStartIdx; i < rows.length; i++) {
    const row = rows[i];
    const firstLabel = getRowLabel(row, cols.nameCol);
    if (!firstLabel || looksLikeMetadataLine(firstLabel) || isSubtotalLine(firstLabel)) continue;

    const cleanedFirst = cleanRepLabel(firstLabel);
    const repColRaw = cols.repCol >= 0 ? cleanRepLabel(row.texts[cols.repCol] || '') : '';

    if (cols.repCol >= 0 && isExcludedRep(repColRaw)) {
      excludedCount++;
      continue;
    }

    const excludedFirst = isExcludedRep(cleanedFirst);
    const aliasFirst = findRepAliasRule(cleanedFirst);
    const matchedAsRep = excludedFirst ? null : matchSalesRep(cleanedFirst, reps);
    const aliasCol = repColRaw ? findRepAliasRule(repColRaw) : null;
    const repFromCol = repColRaw ? matchSalesRep(repColRaw, reps) : null;

    // Hierarchical rep header row in receivables 1C export
    if (
      (excludedFirst ||
        REP_PREFIX_REGEX.test(firstLabel) ||
        matchedAsRep ||
        isLikelyPersonFullName(cleanedFirst)) &&
      cols.repCol < 0 &&
      !isClientLikeText(firstLabel)
    ) {
      if (excludedFirst) {
        currentRep = { id: 'excluded_lyapunova', name: EXCLUDED_REP_DISPLAY_NAME, excluded: true };
        excludedCount++;
        continue;
      }
      currentRep = matchedAsRep
        ? { id: matchedAsRep.id, name: matchedAsRep.fullName }
        : { id: makeUnmatchedRepId(cleanedFirst), name: cleanedFirst };
      if (aliasFirst) mergedAliases.set(aliasFirst.displayAlias, currentRep.name);
      continue;
    }

    if (currentRep.excluded && cols.repCol < 0) {
      excludedCount++;
      continue;
    }

    const debt = Math.max(0, getRowAmount(row, cols.amountCol));
    const clientName =
      cols.clientCol >= 0 ? (row.texts[cols.clientCol] || '').trim() : firstLabel;
    if (!clientName || debt === 0 || isLikelyTotalRow(clientName)) continue;

    // Also skip rows where repCol itself says "Итого" or is metadata
    if (repColRaw && (isLikelyTotalRow(repColRaw) || isSubtotalLine(repColRaw))) continue;

    const repObj = repFromCol
      ? { id: repFromCol.id, name: repFromCol.fullName }
      : repColRaw
      ? {
          id: makeUnmatchedRepId(repColRaw),
          name: repColRaw,
        }
      : currentRep;
    if (aliasCol) mergedAliases.set(aliasCol.displayAlias, repObj.name);

    const overdue =
      cols.overdueCol >= 0
        ? Math.max(0, Math.round(getNumericValueIfClean(row.cells[cols.overdueCol]) ?? 0))
        : 0;
    const shipmentDate =
      cols.dateCol >= 0 ? parseIsoDate(row.cells[cols.dateCol]) : '';
    const lastPay =
      cols.lastPayCol >= 0 ? parseIsoDate(row.cells[cols.lastPayCol]) : '';
    const invoiceNumber =
      cols.invoiceCol >= 0
        ? clampString(String(row.texts[cols.invoiceCol] || ''), SCHEMA_LIMITS.invoiceMax)
        : '';

    receivableRows.push({
      repId: repObj.id,
      repName: repObj.name,
      clientName,
      debtAmount: debt,
      overdueDays: overdue,
      lastPaymentDate: lastPay,
      shipmentDate,
      invoiceNumber,
      period: activePeriod,
    });

    const cur = repTotals.get(repObj.id) || {
      repId: repObj.id,
      repName: repObj.name,
      matchedExisting: reps.some((r) => r.id === repObj.id),
      rowsCount: 0,
      groupsCount: 0,
      totalAmount: 0,
      totalQuantity: 0,
      groups: [],
      headerReportedTotal: null,
    };
    cur.rowsCount += 1;
    cur.totalAmount += debt;
    repTotals.set(repObj.id, cur);
  }

  const warnings: string[] = [];
  if (excludedCount > 0) {
    warnings.push(
      `Исключён торговый представитель: ${EXCLUDED_REP_DISPLAY_NAME} (пропущено строк: ${excludedCount})`
    );
  }
  mergedAliases.forEach((targetName, aliasName) => {
    warnings.push(`Объединены маршруты: ${aliasName} → ${targetName}`);
  });

  return {
    fileName,
    sheetName,
    sheetNames,
    detectedType: 'receivables',
    detectedPeriod,
    usedOutlineLevels,
    totalRowsScanned: rows.length,
    totalAmount: receivableRows.reduce((a, r) => a + r.debtAmount, 0),
    totalQuantity: 0,
    salesRows: [],
    receivableRows,
    planRows: [],
    clientRows: [],
    repBlocks: Array.from(repTotals.values()).sort((a, b) => b.totalAmount - a.totalAmount),
    warnings,
  };
}

function parsePlansAuto(
  fileName: string,
  sheetName: string,
  sheetNames: string[],
  rows: RawMatrixRow[],
  cols: DetectedColumns,
  reps: SalesRep[],
  activePeriod: string,
  detectedPeriod: string | null,
  usedOutlineLevels: boolean
): OneCParseResult {
  const merged = new Map<string, Parsed1CPlanRow>();
  const mergedAliases = new Map<string, string>();
  let excludedCount = 0;
  for (let i = cols.dataStartIdx; i < rows.length; i++) {
    const row = rows[i];
    const label = getRowLabel(row, cols.repCol >= 0 ? cols.repCol : cols.nameCol);
    if (!label || isSubtotalLine(label) || looksLikeMetadataLine(label)) continue;
    const cleaned = cleanRepLabel(label);
    if (isExcludedRep(cleaned)) {
      excludedCount++;
      continue;
    }
    const alias = findRepAliasRule(cleaned);
    const matched = matchSalesRep(cleaned, reps);
    if (!matched) {
  console.log('НЕ НАЙДЕН ТП:', JSON.stringify(cleaned));
  continue;
}
    if (!matched) continue;
    if (alias) mergedAliases.set(alias.displayAlias, matched.fullName);
    const amount = Math.max(0, getRowAmount(row, cols.amountCol));
    const prev = merged.get(matched.id);
    if (prev) {
      prev.amount += amount;
    } else {
      merged.set(matched.id, { repId: matched.id, repName: matched.fullName, amount });
    }
  }
  const planRows = Array.from(merged.values());
  const warnings: string[] = [];
  if (excludedCount > 0) {
    warnings.push(
      `Исключён торговый представитель: ${EXCLUDED_REP_DISPLAY_NAME} (пропущено строк: ${excludedCount})`
    );
  }
  mergedAliases.forEach((targetName, aliasName) => {
    warnings.push(`Объединены маршруты: ${aliasName} → ${targetName}`);
  });

  return {
    fileName,
    sheetName,
    sheetNames,
    detectedType: 'plans',
    detectedPeriod,
    usedOutlineLevels,
    totalRowsScanned: rows.length,
    totalAmount: planRows.reduce((a, r) => a + r.amount, 0),
    totalQuantity: 0,
    salesRows: [],
    receivableRows: [],
    planRows,
    clientRows: [],
    repBlocks: planRows.map((p) => ({
      repId: p.repId,
      repName: p.repName,
      matchedExisting: true,
      rowsCount: 1,
      groupsCount: 0,
      totalAmount: p.amount,
      totalQuantity: 0,
      groups: [],
      headerReportedTotal: null,
    })),
    warnings,
  };
}

function parseClientsAuto(
  fileName: string,
  sheetName: string,
  sheetNames: string[],
  rows: RawMatrixRow[],
  cols: DetectedColumns,
  reps: SalesRep[],
  activePeriod: string,
  detectedPeriod: string | null,
  usedOutlineLevels: boolean
): OneCParseResult {
  const clientRows: Parsed1CClientRow[] = [];
  let currentRep: { id: string; name: string; excluded?: boolean } = {
    id: 'unassigned',
    name: 'Не указан',
  };
  const mergedAliases = new Map<string, string>();
  let excludedCount = 0;

  for (let i = cols.dataStartIdx; i < rows.length; i++) {
    const row = rows[i];
    const label = getRowLabel(row, cols.nameCol);
    if (!label || isSubtotalLine(label) || looksLikeMetadataLine(label)) continue;

    const cleaned = cleanRepLabel(label);
    const repColRaw = cols.repCol >= 0 ? cleanRepLabel(row.texts[cols.repCol] || '') : '';
    if (cols.repCol >= 0 && isExcludedRep(repColRaw)) {
      excludedCount++;
      continue;
    }

    const excludedFirst = isExcludedRep(cleaned);
    const alias = findRepAliasRule(cleaned);
    const matched = excludedFirst ? null : matchSalesRep(cleaned, reps);
    if (
      (excludedFirst ||
        REP_PREFIX_REGEX.test(label) ||
        matched ||
        isLikelyPersonFullName(cleaned)) &&
      cols.repCol < 0 &&
      !isClientLikeText(label)
    ) {
      if (excludedFirst) {
        currentRep = { id: 'excluded_lyapunova', name: EXCLUDED_REP_DISPLAY_NAME, excluded: true };
        excludedCount++;
        continue;
      }
      currentRep = matched
        ? { id: matched.id, name: matched.fullName }
        : { id: makeUnmatchedRepId(cleaned), name: cleaned };
      if (alias) mergedAliases.set(alias.displayAlias, currentRep.name);
      continue;
    }

    if (currentRep.excluded && cols.repCol < 0) {
      excludedCount++;
      continue;
    }

    const aliasCol = repColRaw ? findRepAliasRule(repColRaw) : null;
    const repFromCol = repColRaw ? matchSalesRep(repColRaw, reps) : null;
    const clientName = cols.clientCol >= 0 ? (row.texts[cols.clientCol] || '').trim() : label;
    if (!clientName) continue;

    const repObj = repFromCol
      ? { id: repFromCol.id, name: repFromCol.fullName }
      : currentRep;
    if (aliasCol) mergedAliases.set(aliasCol.displayAlias, repObj.name);
    const lastOrderDate =
      cols.dateCol >= 0 ? parseIsoDate(row.cells[cols.dateCol]) : '';

    clientRows.push({
      repId: repObj.id,
      repName: repObj.name,
      clientName,
      lastOrderDate,
    });
  }

  const warnings: string[] = [];
  if (excludedCount > 0) {
    warnings.push(
      `Исключён торговый представитель: ${EXCLUDED_REP_DISPLAY_NAME} (пропущено строк: ${excludedCount})`
    );
  }
  mergedAliases.forEach((targetName, aliasName) => {
    warnings.push(`Объединены маршруты: ${aliasName} → ${targetName}`);
  });

  return {
    fileName,
    sheetName,
    sheetNames,
    detectedType: 'clients',
    detectedPeriod,
    usedOutlineLevels,
    totalRowsScanned: rows.length,
    totalAmount: 0,
    totalQuantity: 0,
    salesRows: [],
    receivableRows: [],
    planRows: [],
    clientRows,
    repBlocks: [],
    warnings,
  };
}
