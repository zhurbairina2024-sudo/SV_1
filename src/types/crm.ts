export type CurrencyCode = 'KZT' | 'RUB' | 'USD';

export type NavSection =
  | 'overview'
  | 'sales'
  | 'receivables'
  | 'planner'
  | 'reps'
  | 'analytics';

export type ImportType = 'sales' | 'receivables' | 'plans' | 'clients';

export interface UserWorkspace {
  ownerId: string;
  currency: CurrencyCode;
  activePeriod: string; // YYYY-MM
  repsInitialized: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SalesRep {
  id: string;
  ownerId: string;
  fullName: string;
  defaultPlan: number;
  sortOrder: number;
  active: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SalesPlan {
  id: string;
  ownerId: string;
  repId: string;
  repName: string;
  period: string; // YYYY-MM
  amount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SaleRecord {
  id: string;
  ownerId: string;
  repId: string;
  repName: string;
  clientName: string;
  productGroup: string;
  amount: number;
  quantity: number;
  date: string; // YYYY-MM-DD
  period: string; // YYYY-MM
  weekOfMonth: number; // 1..5
  importBatchId: string;
  createdAt?: unknown;
}

export interface ReceivableRecord {
  id: string;
  ownerId: string;
  repId: string;
  repName: string;
  clientName: string;
  debtAmount: number;
  overdueDays: number;
  lastPaymentDate: string; // YYYY-MM-DD or ''
  shipmentDate?: string; // YYYY-MM-DD or ''
  invoiceNumber?: string; // e.g. 'РН-001245'
  period: string; // YYYY-MM
  importBatchId: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ClientRecord {
  id: string;
  ownerId: string;
  name: string;
  repId: string;
  repName: string;
  lastOrderDate: string; // YYYY-MM-DD or ''
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ImportBatch {
  id: string;
  ownerId: string;
  fileName: string;
  importType: ImportType;
  period: string; // YYYY-MM
  rowCount: number;
  totalAmount: number;
  createdAt?: unknown;
}

// Validation constants synced verbatim with firebase-blueprint.json
export const SCHEMA_LIMITS = {
  idMax: 128,
  idPattern: /^[a-zA-Z0-9_-]+$/,
  periodPattern: /^[0-9]{4}-(0[1-9]|1[0-2])$/,
  datePattern: /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/,
  repNameMin: 2,
  repNameMax: 120,
  clientNameMax: 180,
  invoiceMax: 120,
  productGroupMax: 150,
  fileNameMax: 200,
  maxAmount: 100000000000,
  maxQuantity: 10000000,
  maxOverdueDays: 36500,
} as const;

export interface RepAliasRule {
  targetRepId: string;
  targetName: string;
  displayAlias: string;
  aliasKeywords: ReadonlyArray<string>;
}

// Completely excluded sales representatives (never imported, shown, or included in totals/charts)
export const EXCLUDED_REP_KEYWORDS: ReadonlyArray<string> = [
  'ляпунов',
  'липунов',
];

export const EXCLUDED_REP_DISPLAY_NAME = 'Ляпунова';

// Route transfer consolidation rules (applied automatically on every Excel import & report calculation)
export const REP_ALIAS_RULES: ReadonlyArray<RepAliasRule> = [
  {
    targetRepId: 'rep_lesechko_o',
    targetName: 'Лесечко Оксана',
    displayAlias: 'Изюмская',
    aliasKeywords: ['изюмская', 'изюмской', 'изюмскую', 'изюмск'],
  },
  {
    targetRepId: 'rep_nesterenko_o',
    targetName: 'Нестеренко Оксана',
    displayAlias: 'Журба Ирина',
    aliasKeywords: ['журба', 'журбы', 'журбе', 'журбу'],
  },
];

// Explicitly requested active sales representatives (NOT test/mock sales data)
export const INITIAL_REPS: ReadonlyArray<{ id: string; fullName: string; sortOrder: number }> = [
  { id: 'rep_gridunova_n', fullName: 'Гридунова Наталья Викторовна', sortOrder: 1 },
  { id: 'rep_lesechko_o', fullName: 'Лесечко Оксана', sortOrder: 2 },
  { id: 'rep_nesterenko_o', fullName: 'Нестеренко Оксана', sortOrder: 3 },
  { id: 'rep_makagonova_e', fullName: 'Макагонова Екатерина Сергеевна', sortOrder: 4 },
  { id: 'rep_koibagorova_g', fullName: 'Койбагорова Гульбану', sortOrder: 5 },
  { id: 'rep_shomanova_z', fullName: 'Шоманова Жадыра Бердибеккызы', sortOrder: 6 },
];

export const CURRENCY_SYMBOL: Record<CurrencyCode, string> = {
  KZT: '₸',
  RUB: '₽',
  USD: '$',
};

export type DebtStatus =
  | 'new'
  | 'in_work'
  | 'promised'
  | 'partial'
  | 'paid'
  | 'overdue'
  | 'recheck'
  | 'problem';

export type DebtHistoryEventType =
  | 'upload'
  | 'comment'
  | 'rep_reply'
  | 'reason'
  | 'promise'
  | 'promise_broken'
  | 'promise_fulfilled'
  | 'status_change'
  | 'payment'
  | 'meeting';

export interface DebtControlRecord {
  id: string;
  ownerId: string;
  clientKey: string;
  clientName: string;
  repId: string;
  repName: string;
  currentDebt: number;
  previousDebt: number;
  lastShipmentDate: string; // YYYY-MM-DD or ''
  invoicesCount: number;
  overdueDays: number;
  status: DebtStatus;
  comment: string;
  repReply: string;
  unpaidReason: string;
  promisedPaymentDate: string; // YYYY-MM-DD or ''
  actualPaymentDate: string; // YYYY-MM-DD or ''
  promiseBroken: boolean;
  promiseOverdueDays: number;
  promiseCount: number;
  brokenPromisesCount: number;
  overdueUploadsCount: number;
  discussedInMeeting: boolean;
  lastDiscussedDate: string; // YYYY-MM-DD or ''
  lastUploadDate: string; // YYYY-MM-DD or ''
  lastUploadPeriod: string; // YYYY-MM
  lastUpdatedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DebtHistoryEvent {
  id: string;
  ownerId: string;
  controlId: string;
  clientName: string;
  repName: string;
  eventType: DebtHistoryEventType;
  summary: string;
  details: string;
  debtAmount: number;
  previousStatus: string;
  newStatus: string;
  promisedDate: string; // YYYY-MM-DD or ''
  eventDate: string; // YYYY-MM-DD
  actorName: string;
  createdAt?: unknown;
}

export const DEBT_STATUS_ORDER: ReadonlyArray<DebtStatus> = [
  'new',
  'in_work',
  'promised',
  'partial',
  'paid',
  'overdue',
  'recheck',
  'problem',
];

export const DEBT_STATUS_META: Record<
  DebtStatus,
  { label: string; shortLabel: string; badgeClass: string }
> = {
  new: {
    label: 'Новый долг',
    shortLabel: 'Новый',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  in_work: {
    label: 'В работе',
    shortLabel: 'В работе',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
  },
  promised: {
    label: 'Клиент обещал оплатить',
    shortLabel: 'Обещана оплата',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  partial: {
    label: 'Частично оплачено',
    shortLabel: 'Частично',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200',
  },
  paid: {
    label: 'Полностью оплачено',
    shortLabel: 'Оплачено',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  overdue: {
    label: 'Просрочено',
    shortLabel: 'Просрочено',
    badgeClass: 'bg-orange-50 text-orange-700 border-orange-200',
  },
  recheck: {
    label: 'Требует повторного контроля',
    shortLabel: 'Повт. контроль',
    badgeClass: 'bg-red-50 text-red-700 border-red-200',
  },
  problem: {
    label: 'Проблемный клиент',
    shortLabel: 'Проблемный',
    badgeClass: 'bg-slate-900 text-white border-slate-900',
  },
};

export const DEBT_EVENT_LABELS: Record<DebtHistoryEventType, string> = {
  upload: 'Загрузка долга',
  comment: 'Комментарий',
  rep_reply: 'Ответ ТП',
  reason: 'Причина неоплаты',
  promise: 'Обещание оплаты',
  promise_broken: 'Обещание не выполнено',
  promise_fulfilled: 'Обещание выполнено',
  status_change: 'Смена статуса',
  payment: 'Оплата',
  meeting: 'Планёрка',
};

export const DEBT_LIMITS = {
  commentMax: 1000,
  repReplyMax: 1000,
  unpaidReasonMax: 500,
  summaryMax: 600,
  detailsMax: 1200,
  actorNameMax: 120,
  clientKeyMax: 180,
  clientNameMax: 180,
  repNameMax: 120,
  statusMax: 40,
  maxInvoices: 100000,
  maxCount: 10000,
} as const;

