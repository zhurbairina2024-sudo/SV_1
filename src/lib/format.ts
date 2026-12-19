import { CURRENCY_SYMBOL, type CurrencyCode, SCHEMA_LIMITS } from '../types/crm';

const MONTHS_RU = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];

const MONTHS_SHORT_RU = [
  'Янв',
  'Фев',
  'Мар',
  'Апр',
  'Май',
  'Июн',
  'Июл',
  'Авг',
  'Сен',
  'Окт',
  'Ноя',
  'Дек',
];

export function getCurrentPeriod(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function getPreviousPeriod(period: string): string {
  const [yStr, mStr] = period.split('-');
  let y = Number(yStr);
  let m = Number(mStr) - 1;
  if (m < 1) {
    m = 12;
    y -= 1;
  }
  return `${y}-${String(m).padStart(2, '0')}`;
}

export function getPeriodLabel(period: string, short = false): string {
  if (!SCHEMA_LIMITS.periodPattern.test(period)) return period;
  const [yStr, mStr] = period.split('-');
  const idx = Number(mStr) - 1;
  const name = short ? MONTHS_SHORT_RU[idx] : MONTHS_RU[idx];
  return `${name} ${yStr}`;
}

export function buildPeriodOptions(centerPeriod: string, extraPeriods: string[] = []): string[] {
  const set = new Set<string>();
  const [cy, cm] = centerPeriod.split('-').map(Number);
  for (let offset = -12; offset <= 2; offset++) {
    const d = new Date(cy, cm - 1 + offset, 1);
    set.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  }
  for (const p of extraPeriods) {
    if (SCHEMA_LIMITS.periodPattern.test(p)) set.add(p);
  }
  return Array.from(set).sort().reverse();
}

export function formatMoney(value: number, currency: CurrencyCode, compact = false): string {
  const sym = CURRENCY_SYMBOL[currency];
  if (!Number.isFinite(value)) return `0 ${sym}`;
  if (compact) {
    const abs = Math.abs(value);
    if (abs >= 1_000_000_000) {
      return `${(value / 1_000_000_000).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} млрд ${sym}`;
    }
    if (abs >= 1_000_000) {
      return `${(value / 1_000_000).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} млн ${sym}`;
    }
    if (abs >= 100_000) {
      return `${(value / 1_000).toLocaleString('ru-RU', { maximumFractionDigits: 0 })} тыс ${sym}`;
    }
  }
  return `${Math.round(value).toLocaleString('ru-RU')} ${sym}`;
}

export function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return value.toLocaleString('ru-RU', { maximumFractionDigits: 1 });
}

export function formatPercent(value: number, decimals = 1): string {
  if (!Number.isFinite(value)) return '0%';
  return `${value.toLocaleString('ru-RU', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}%`;
}

export function formatSignedMoney(value: number, currency: CurrencyCode): string {
  if (!Number.isFinite(value) || value === 0) return formatMoney(0, currency);
  const sign = value > 0 ? '+' : '−';
  return `${sign}${formatMoney(Math.abs(value), currency)}`;
}

export function formatSignedKg(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '0 кг';
  const sign = value > 0 ? '+' : '−';
  return `${sign}${formatNumber(Math.abs(value))} кг`;
}

export function formatSignedPercent(value: number, decimals = 1): string {
  if (!Number.isFinite(value) || value === 0) return '0,0%';
  const sign = value > 0 ? '+' : '−';
  return `${sign}${formatPercent(Math.abs(value), decimals)}`;
}

export function formatDateRu(isoDate: string): string {
  if (!isoDate || !SCHEMA_LIMITS.datePattern.test(isoDate)) return '—';
  const [y, m, d] = isoDate.split('-');
  return `${d}.${m}.${y}`;
}

export function getWeekOfMonth(isoDate: string): number {
  if (!SCHEMA_LIMITS.datePattern.test(isoDate)) return 1;
  const day = Number(isoDate.split('-')[2]);
  return Math.min(5, Math.max(1, Math.ceil(day / 7)));
}

export function daysBetweenIso(fromIso: string, toIso: string): number {
  if (!SCHEMA_LIMITS.datePattern.test(fromIso) || !SCHEMA_LIMITS.datePattern.test(toIso)) return 0;
  const a = new Date(`${fromIso}T00:00:00`).getTime();
  const b = new Date(`${toIso}T00:00:00`).getTime();
  return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

export function makeSafeId(prefix: string, seed?: string): string {
  const randomPart = Math.random().toString(36).slice(2, 10);
  const tsPart = Date.now().toString(36);
  if (!seed) return `${prefix}_${tsPart}_${randomPart}`.slice(0, SCHEMA_LIMITS.idMax);
  let hash = 5381;
  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) + hash + seed.charCodeAt(i)) | 0;
  }
  const absHash = Math.abs(hash).toString(36);
  return `${prefix}_${absHash}_${seed.length}`.slice(0, SCHEMA_LIMITS.idMax);
}

export function normalizeText(raw: string): string {
  return raw.toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

export function clampString(raw: string, maxLen: number): string {
  const trimmed = String(raw ?? '').replace(/\s+/g, ' ').trim();
  return trimmed.slice(0, maxLen);
}
