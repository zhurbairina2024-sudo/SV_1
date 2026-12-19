import { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  BarChart3,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  LayoutDashboard,
  LogOut,
  TrendingUp,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { AnalyticsView } from './components/AnalyticsView';
import { AuthGate, BizonLogoMark } from './components/AuthGate';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ExcelImportModal } from './components/ExcelImportModal';
import { OverviewView } from './components/OverviewView';
import { PlannerView } from './components/PlannerView';
import { ReceivablesView } from './components/ReceivablesView';
import { RepsView } from './components/RepsView';
import { SalesView } from './components/SalesView';
import {
  deleteImportBatch,
  ensureWorkspaceAndReps,
  loadAllWorkspaceData,
  updateWorkspaceCurrency,
  updateWorkspaceSettings,
  upsertMonthlyPlan,
} from './lib/db';
import { auth } from './lib/firebase';
import { buildPeriodOptions, getCurrentPeriod, getPeriodLabel } from './lib/format';
import { computePeriodMetrics } from './lib/metrics';
import {
  type ClientRecord,
  CURRENCY_SYMBOL,
  type CurrencyCode,
  type DebtControlRecord,
  type DebtHistoryEvent,
  type ImportBatch,
  type ImportType,
  type NavSection,
  type ReceivableRecord,
  type SaleRecord,
  type SalesPlan,
  type SalesRep,
} from './types/crm';

const NAV_ITEMS: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Главная', icon: LayoutDashboard },
  { id: 'sales', label: 'Продажи', icon: TrendingUp },
  { id: 'receivables', label: 'Дебиторская задолженность', icon: CreditCard },
  { id: 'planner', label: 'Планёрка', icon: ClipboardCheck },
  { id: 'reps', label: 'Торговые представители', icon: Users },
  { id: 'analytics', label: 'Аналитика', icon: BarChart3 },
];

function WorkspaceShell() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [loadingData, setLoadingData] = useState(false);

  const [section, setSection] = useState<NavSection>('overview');
  const [currency, setCurrency] = useState<CurrencyCode>('KZT');
  const [activePeriod, setActivePeriod] = useState<string>(getCurrentPeriod());

  const [reps, setReps] = useState<SalesRep[]>([]);
  const [plans, setPlans] = useState<SalesPlan[]>([]);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [receivables, setReceivables] = useState<ReceivableRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [imports, setImports] = useState<ImportBatch[]>([]);
  const [debtControls, setDebtControls] = useState<DebtControlRecord[]>([]);
  const [debtHistory, setDebtHistory] = useState<DebtHistoryEvent[]>([]);

  const [importOpen, setImportOpen] = useState(false);
  const [importInitialType, setImportInitialType] = useState<ImportType>('sales');
  const [toast, setToast] = useState<string>('');
  const [fatalError, setFatalError] = useState<string>('');

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(''), 4500);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setUser(fbUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const refreshData = useCallback(async (uid: string) => {
    setLoadingData(true);
    setFatalError('');
    try {
      const [{ workspace, reps: loadedReps }, data] = await Promise.all([
        ensureWorkspaceAndReps(uid),
        loadAllWorkspaceData(uid),
      ]);
      setCurrency(workspace.currency || 'KZT');
      if (workspace.activePeriod) {
        setActivePeriod(workspace.activePeriod);
      }
      setReps(loadedReps);
      setPlans(data.plans);
      setSales(data.sales);
      setReceivables(data.receivables);
      setClients(data.clients);
      setImports(data.imports);
      setDebtControls(data.debtControls);
      setDebtHistory(data.debtHistory);
    } catch (err) {
      setFatalError(
        err instanceof Error ? err.message : 'Не удалось загрузить данные рабочего пространства.'
      );
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    if (authReady && user?.uid) {
      void refreshData(user.uid);
    }
  }, [authReady, user?.uid, refreshData]);

  const handleOpenImport = (type: ImportType) => {
    setImportInitialType(type);
    setImportOpen(true);
  };

  const handleChangePeriod = async (newPeriod: string) => {
    setActivePeriod(newPeriod);
    if (user?.uid) {
      await updateWorkspaceSettings(user.uid, { activePeriod: newPeriod });
    }
  };

  const handleChangeCurrency = async (next: CurrencyCode) => {
    setCurrency(next);
    if (user?.uid) {
      await updateWorkspaceCurrency(user.uid, next);
      showToast(`Валюта изменена на ${CURRENCY_SYMBOL[next]}`);
    }
  };

  const handleDeleteBatch = async (batch: ImportBatch) => {
    if (!user?.uid) return;
    await deleteImportBatch(user.uid, batch, sales, receivables);
    await refreshData(user.uid);
    showToast(`Загрузка «${batch.fileName}» удалена`);
  };

  const handleSaveCategoryPlan = async (planKey: string, label: string, amount: number) => {
    if (!user?.uid) return;
    await upsertMonthlyPlan(user.uid, planKey, label, activePeriod, amount);
    await refreshData(user.uid);
    showToast(`План обновлён: ${label}`);
  };

  const periodOptions = useMemo(() => {
    const extra: string[] = [activePeriod];
    sales.forEach((s) => extra.push(s.period));
    receivables.forEach((r) => extra.push(r.period));
    plans.forEach((p) => extra.push(p.period));
    return buildPeriodOptions(getCurrentPeriod(), extra);
  }, [activePeriod, sales, receivables, plans]);

  const metrics = useMemo(
    () =>
      computePeriodMetrics({
        period: activePeriod,
        reps,
        plans,
        sales,
        receivables,
        clients,
      }),
    [activePeriod, reps, plans, sales, receivables, clients]
  );

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F6F8FC] flex items-center justify-center">
        <div className="text-sm text-slate-600">Загрузка BIZON Sales Control…</div>
      </div>
    );
  }

  if (!user) {
    return <AuthGate />;
  }

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === section)?.label || 'Главная';
  const actorName = user.displayName || user.email || 'Супервайзер';

  return (
    <div className="min-h-screen bg-[#F6F8FC] flex">
      {/* Left Sidebar (256px) */}
      <aside className="w-64 shrink-0 bg-white border-r border-slate-200 flex flex-col sticky top-0 h-screen">
        {/* Brand */}
        <div className="h-16 px-5 border-b border-slate-200 flex items-center gap-3 shrink-0">
          <BizonLogoMark className="w-8 h-8 shrink-0" />
          <div className="min-w-0">
            <div className="font-display text-sm font-extrabold tracking-tight text-slate-900 leading-none truncate">
              BIZON
            </div>
            <div className="text-[11px] text-slate-500 mt-1 truncate">Sales Control</div>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Основное меню">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors text-left cursor-pointer ${
                  active
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon
                  className={`w-[18px] h-[18px] shrink-0 ${
                    active ? 'text-blue-700' : 'text-slate-400'
                  }`}
                />
                <span className="leading-snug">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Bottom Workspace Settings & Profile */}
        <div className="p-4 border-t border-slate-200 space-y-3 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-slate-500">Валюта</span>
            <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
              {(['KZT', 'RUB', 'USD'] as CurrencyCode[]).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => void handleChangeCurrency(code)}
                  className={`px-2 py-0.5 text-xs font-mono font-medium rounded transition-colors cursor-pointer ${
                    currency === code
                      ? 'bg-white text-blue-700 shadow-sm'
                      : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  {CURRENCY_SYMBOL[code]}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2.5 pt-2 border-t border-slate-100">
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || 'Супервайзер'}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full border border-slate-200 object-cover shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-800 flex items-center justify-center text-xs font-bold shrink-0">
                {(user.displayName || user.email || 'S').slice(0, 1).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-900 truncate">
                {user.displayName || 'Супервайзер'}
              </div>
              <div className="text-[11px] text-slate-500 truncate">{user.email}</div>
            </div>
            <button
              type="button"
              onClick={() => void signOut(auth)}
              className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer shrink-0"
              title="Выйти из аккаунта"
              aria-label="Выйти из аккаунта"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar (64px) */}
        <header className="h-16 bg-white border-b border-slate-200 px-8 flex items-center justify-between gap-6 sticky top-0 z-20 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-medium text-slate-400 whitespace-nowrap shrink-0">
              BIZON Sales Control
            </span>
            <span className="text-slate-300" aria-hidden="true">
              /
            </span>
            <h1 className="font-display text-base font-bold text-slate-900 truncate">
              {activeNavLabel}
            </h1>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <select
              value={activePeriod}
              onChange={(e) => void handleChangePeriod(e.target.value)}
              aria-label="Выбор отчётного периода"
              className="px-3 py-2 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:ring-2 focus:ring-blue-600 cursor-pointer"
            >
              {periodOptions.map((p) => (
                <option key={p} value={p}>
                  {getPeriodLabel(p)}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() =>
                handleOpenImport(
                  section === 'receivables' || section === 'planner' ? 'receivables' : 'sales'
                )
              }
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              Загрузить Excel
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-8 max-w-[1440px] w-full mx-auto">
          {fatalError && (
            <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700 flex items-center justify-between gap-4">
              <span className="break-words">{fatalError}</span>
              <button
                type="button"
                onClick={() => user?.uid && void refreshData(user.uid)}
                className="px-3 py-1.5 text-xs font-semibold bg-white border border-red-200 rounded-lg hover:bg-red-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Повторить
              </button>
            </div>
          )}

          {loadingData && reps.length === 0 ? (
            <div className="space-y-6 animate-pulse">
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-28 bg-white border border-slate-200 rounded-xl"
                  />
                ))}
              </div>
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                <div className="xl:col-span-7 h-80 bg-white border border-slate-200 rounded-xl" />
                <div className="xl:col-span-5 h-80 bg-white border border-slate-200 rounded-xl" />
              </div>
            </div>
          ) : (
            <>
              {section === 'overview' && (
                <OverviewView
                  period={activePeriod}
                  currency={currency}
                  workdays={metrics.workdays}
                  moneyForecast={metrics.moneyForecast}
                  arayForecast={metrics.arayForecast}
                  totalSales={metrics.totalSales}
                  totalMoneyFact={metrics.totalMoneyFact}
                  totalPlan={metrics.totalPlan}
                  planCompletionPct={metrics.planCompletionPct}
                  arayPlanKg={metrics.arayPlanKg}
                  arayFactKg={metrics.arayFactKg}
                  arayPlanPct={metrics.arayPlanPct}
                  arayDeviationKg={metrics.arayDeviationKg}
                  araySalesMoney={metrics.araySalesMoney}
                  totalDebt={metrics.totalDebt}
                  totalOverdueDebt={metrics.totalOverdueDebt}
                  activeClientsCount={metrics.activeClientsCount}
                  clientsWithoutOrders={metrics.clientsWithoutOrders}
                  repSummaries={metrics.repSummaries}
                  repReceivableSummaries={metrics.repReceivableSummaries}
                  deptCategories={metrics.deptCategories}
                  repCategoryMatrices={metrics.repCategoryMatrices}
                  onOpenImport={handleOpenImport}
                  onNavigate={setSection}
                />
              )}

              {section === 'sales' && (
                <SalesView
                  period={activePeriod}
                  currency={currency}
                  workdays={metrics.workdays}
                  moneyForecast={metrics.moneyForecast}
                  arayForecast={metrics.arayForecast}
                  totalSales={metrics.totalSales}
                  totalMoneyFact={metrics.totalMoneyFact}
                  totalPlan={metrics.totalPlan}
                  planCompletionPct={metrics.planCompletionPct}
                  arayPlanKg={metrics.arayPlanKg}
                  arayFactKg={metrics.arayFactKg}
                  arayPlanPct={metrics.arayPlanPct}
                  repSummaries={metrics.repSummaries}
                  repCategoryMatrices={metrics.repCategoryMatrices}
                  groupSummaries={metrics.groupSummaries}
                  clientSummaries={metrics.clientSummaries}
                  imports={imports}
                  onOpenImport={handleOpenImport}
                  onDeleteBatch={handleDeleteBatch}
                  onSaveCategoryPlan={handleSaveCategoryPlan}
                />
              )}

              {section === 'receivables' && (
                <ReceivablesView
                  uid={user.uid}
                  activePeriod={activePeriod}
                  periodOptions={periodOptions}
                  currency={currency}
                  reps={reps}
                  receivables={receivables}
                  onOpenImport={handleOpenImport}
                  onRefresh={() => refreshData(user.uid)}
                  onNotify={showToast}
                />
              )}

              {section === 'planner' && (
                <PlannerView
                  uid={user.uid}
                  period={activePeriod}
                  currency={currency}
                  actorName={actorName}
                  reps={reps}
                  receivables={receivables}
                  debtControls={debtControls}
                  debtHistory={debtHistory}
                  onRefresh={() => refreshData(user.uid)}
                  onNotify={showToast}
                  onOpenImport={handleOpenImport}
                />
              )}

              {section === 'reps' && (
                <RepsView
                  uid={user.uid}
                  period={activePeriod}
                  currency={currency}
                  workdays={metrics.workdays}
                  periodSales={metrics.periodSales}
                  reps={reps}
                  repSummaries={metrics.repSummaries}
                  repCategoryMatrices={metrics.repCategoryMatrices}
                  onOpenImport={handleOpenImport}
                  onRefresh={() => refreshData(user.uid)}
                  onNotify={showToast}
                />
              )}

              {section === 'analytics' && (
                <AnalyticsView
                  period={activePeriod}
                  prevPeriod={metrics.prevPeriod}
                  currency={currency}
                  repSummaries={metrics.repSummaries}
                  monthlyDynamics={metrics.monthlyDynamics}
                  decliningClients={metrics.decliningClients}
                  lostClients={metrics.lostClients}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Excel Import Modal */}
      <ExcelImportModal
        open={importOpen}
        initialType={importInitialType}
        uid={user.uid}
        activePeriod={activePeriod}
        periodOptions={periodOptions}
        currency={currency}
        reps={reps}
        sales={sales}
        receivables={receivables}
        plans={plans}
        clients={clients}
        debtControls={debtControls}
        actorName={actorName}
        onClose={() => setImportOpen(false)}
        onImported={async (targetPeriod, msg) => {
          setActivePeriod(targetPeriod);
          await updateWorkspaceSettings(user.uid, { activePeriod: targetPeriod });
          await refreshData(user.uid);
          showToast(msg);
        }}
      />

      {/* Toast Notification */}
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white px-4 py-3 rounded-xl shadow-lg flex items-center gap-3 max-w-md">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-xs font-medium leading-snug">{toast}</span>
          <button
            type="button"
            onClick={() => setToast('')}
            className="text-slate-400 hover:text-white cursor-pointer"
            aria-label="Закрыть уведомление"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <WorkspaceShell />
    </ErrorBoundary>
  );
}
