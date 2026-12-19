export type ForecastTone = 'red' | 'yellow' | 'green' | 'none';

export interface WorkdayCalendar {
  period: string; // YYYY-MM
  asOfDate: string; // YYYY-MM-DD
  totalWorkdays: number;
  elapsedWorkdays: number;
  remainingWorkdays: number;
  holidayDates: string[];
}

export interface ForecastMetrics {
  forecast: number;
  forecastPct: number;
  dailyPlan: number;
  planDone: boolean;
  forecastTone: ForecastTone;
}

// Kazakhstan official public holidays (fixed dates MM-DD)
const KZ_FIXED_HOLIDAYS: ReadonlyArray<string> = [
  '01-01', // Новый год
  '01-02', // Новый год
  '03-08', // Международный женский день
  '03-21', // Наурыз мейрамы
  '03-22', // Наурыз мейрамы
  '03-23', // Наурыз мейрамы
  '05-01', // День единства народа Казахстана
  '05-07', // День защитника Отечества
  '05-09', // День Победы
  '07-06', // День Столицы
  '08-30', // День Конституции РК
  '10-25', // День Республики
  '12-16', // День Независимости РК
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatIsoDate(year: number, monthIndex0: number, day: number): string {
  return `${year}-${pad2(monthIndex0 + 1)}-${pad2(day)}`;
}

export function getTodayIsoLocal(): string {
  const now = new Date();
  return formatIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
}

export function isKzHoliday(isoDate: string): boolean {
  const mmdd = isoDate.slice(5, 10);
  return KZ_FIXED_HOLIDAYS.includes(mmdd);
}

export function isWorkday(date: Date): boolean {
  const dow = date.getDay(); // 0 = Sun, 6 = Sat
  if (dow === 0 || dow === 6) return false;
  const iso = formatIsoDate(date.getFullYear(), date.getMonth(), date.getDate());
  return !isKzHoliday(iso);
}

/**
 * Calculates working days for a YYYY-MM period (Mon-Fri excluding KZ public holidays).
 * - If period is in the past relative to asOfDate: elapsed = total, remaining = 0.
 * - If period is in the future relative to asOfDate: elapsed = 0, remaining = total.
 * - If period matches asOfDate's month: elapsed counts working days <= asOfDate, remaining counts > asOfDate.
 */
export function getWorkdayCalendar(period: string, asOfIso?: string): WorkdayCalendar {
  const asOfDate = asOfIso && /^\d{4}-\d{2}-\d{2}$/.test(asOfIso) ? asOfIso : getTodayIsoLocal();
  const match = /^(\d{4})-(\d{2})$/.exec(period);
  const year = match ? Number(match[1]) : Number(asOfDate.slice(0, 4));
  const month1 = match ? Number(match[2]) : Number(asOfDate.slice(5, 7));
  const monthIndex0 = month1 - 1;
  const daysInMonth = new Date(year, monthIndex0 + 1, 0).getDate();

  const holidayDates: string[] = [];
  let totalWorkdays = 0;
  let elapsedWorkdays = 0;
  let remainingWorkdays = 0;

  const asOfPeriod = asOfDate.slice(0, 7);

  for (let day = 1; day <= daysInMonth; day++) {
    const dt = new Date(year, monthIndex0, day);
    const iso = formatIsoDate(year, monthIndex0, day);
    if (isKzHoliday(iso)) {
      holidayDates.push(iso);
    }
    if (!isWorkday(dt)) continue;

    totalWorkdays += 1;
    if (period < asOfPeriod) {
      elapsedWorkdays += 1;
    } else if (period > asOfPeriod) {
      remainingWorkdays += 1;
    } else if (iso <= asOfDate) {
      elapsedWorkdays += 1;
    } else {
      remainingWorkdays += 1;
    }
  }

  return {
    period,
    asOfDate,
    totalWorkdays,
    elapsedWorkdays,
    remainingWorkdays,
    holidayDates,
  };
}

export function getForecastTone(forecastPct: number, hasPlan: boolean): ForecastTone {
  if (!hasPlan) return 'none';
  if (forecastPct >= 100) return 'green';
  if (forecastPct >= 95) return 'yellow';
  return 'red';
}

export function getForecastTextClass(tone: ForecastTone): string {
  switch (tone) {
    case 'green':
      return 'text-emerald-700';
    case 'yellow':
      return 'text-amber-700';
    case 'red':
      return 'text-red-700';
    default:
      return 'text-slate-400';
  }
}

export function getForecastBadgeClass(tone: ForecastTone): string {
  switch (tone) {
    case 'green':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'yellow':
      return 'bg-amber-50 text-amber-700 border-amber-200';
    case 'red':
      return 'bg-red-50 text-red-700 border-red-200';
    default:
      return 'bg-slate-50 text-slate-500 border-slate-200';
  }
}

export function getForecastBarClass(tone: ForecastTone): string {
  switch (tone) {
    case 'green':
      return 'bg-emerald-600';
    case 'yellow':
      return 'bg-amber-500';
    case 'red':
      return 'bg-red-600';
    default:
      return 'bg-slate-200';
  }
}

/**
 * Прогноз = (Факт ÷ Прошло рабочих дней) × Всего рабочих дней месяца
 * План на день = (План − Факт) ÷ Осталось рабочих дней
 * Если Факт >= План → План на день = 0 и флаг planDone = true («План выполнен»)
 */
export function computeForecastMetrics(
  fact: number,
  plan: number,
  calendar: WorkdayCalendar
): ForecastMetrics {
  const safeFact = Number.isFinite(fact) ? Math.max(0, fact) : 0;
  const safePlan = Number.isFinite(plan) ? Math.max(0, plan) : 0;

  const forecast =
    calendar.elapsedWorkdays > 0
      ? (safeFact / calendar.elapsedWorkdays) * calendar.totalWorkdays
      : 0;

  const forecastPct = safePlan > 0 ? (forecast / safePlan) * 100 : 0;
  const planDone = safePlan > 0 && safeFact >= safePlan;

  let dailyPlan = 0;
  if (safePlan > 0 && !planDone) {
    const remainingAmount = Math.max(0, safePlan - safeFact);
    dailyPlan =
      calendar.remainingWorkdays > 0
        ? remainingAmount / calendar.remainingWorkdays
        : remainingAmount;
  }

  return {
    forecast,
    forecastPct,
    dailyPlan,
    planDone,
    forecastTone: getForecastTone(forecastPct, safePlan > 0),
  };
}
