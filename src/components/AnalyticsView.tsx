import {
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  formatDateRu,
  formatMoney,
  formatNumber,
  formatPercent,
  formatSignedMoney,
  formatSignedPercent,
  getPeriodLabel,
} from '../lib/format';
import type {
  ClientDeclineRow,
  LostClientRow,
  MonthlyDynamicsPoint,
  RepSummary,
} from '../lib/metrics';
import type { CurrencyCode } from '../types/crm';

interface AnalyticsViewProps {
  period: string;
  prevPeriod: string;
  currency: CurrencyCode;
  repSummaries: RepSummary[];
  monthlyDynamics: MonthlyDynamicsPoint[];
  decliningClients: ClientDeclineRow[];
  lostClients: LostClientRow[];
}

export function AnalyticsView({
  period,
  prevPeriod,
  currency,
  repSummaries,
  monthlyDynamics,
  decliningClients,
  lostClients,
}: AnalyticsViewProps) {
  const rankedReps = [...repSummaries].sort(
    (a, b) => b.planPct - a.planPct || b.moneyFact - a.moneyFact
  );

  const hasDynamics = monthlyDynamics.some(
    (m) => m.sales > 0 || m.totalRevenue > 0 || m.plan > 0
  );
  const dynamicsData = monthlyDynamics.map((m) => ({
    ...m,
    label: getPeriodLabel(m.period, true),
  }));

  const repChartData = rankedReps.map((r) => ({
    shortName: r.fullName.split(' ')[0],
    fullName: r.fullName,
    sales: Math.round(r.moneyFact),
    plan: Math.round(r.plan),
  }));

  return (
    <div className="space-y-6">
      {/* Charts Row: Monthly Dynamics + Rep Rating Chart */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-6 flex flex-col">
          <div className="mb-5">
            <h2 className="font-display text-base font-bold text-slate-900">
              Динамика денежного плана по месяцам
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Сравнение денежного факта и плана (Сыр + Рыба + Прочее, без Арай и Арай Акция)
            </p>
          </div>

          {hasDynamics ? (
            <div className="h-[300px] w-full mt-auto">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={dynamicsData}
                  margin={{ top: 10, right: 16, left: 8, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#475569', fontSize: 12 }}
                    axisLine={{ stroke: '#CBD5E1' }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: '#64748B', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    width={78}
                    tickFormatter={(v) =>
                      v >= 1_000_000
                        ? `${(v / 1_000_000).toFixed(1)}M`
                        : v >= 1_000
                        ? `${Math.round(v / 1_000)}k`
                        : `${v}`
                    }
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#CBD5E1',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                    formatter={(value: unknown, name: unknown) => [
                      formatMoney(Number(value), currency),
                      name === 'sales' ? 'Денежный факт' : 'Денежный план',
                    ]}
                  />
                  <Legend
                    formatter={(val) => (val === 'sales' ? 'Денежный факт' : 'Денежный план')}
                    wrapperStyle={{ fontSize: '12px' }}
                  />
                  <Bar
                    dataKey="sales"
                    fill="#1D4ED8"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={48}
                  />
                  <Line
                    type="monotone"
                    dataKey="plan"
                    stroke="#0F172A"
                    strokeWidth={2}
                    dot={{ r: 3.5, fill: '#0F172A' }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="flex-1 min-h-[260px] flex items-center justify-center text-center border border-dashed border-slate-200 rounded-lg bg-slate-50/50 p-6">
              <div className="text-xs text-slate-500 max-w-sm leading-relaxed">
                Загрузите данные продаж или задайте планы за один или несколько месяцев, чтобы
                построить график динамики.
              </div>
            </div>
          )}
        </section>

        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col">
          <div className="mb-5">
            <h2 className="font-display text-base font-bold text-slate-900">
              Сравнение ТП: денежный факт и план
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Сыр + Рыба + Прочее (без Арай) · {getPeriodLabel(period)}
            </p>
          </div>

          {repChartData.some((r) => r.sales > 0 || r.plan > 0) ? (
            <div className="h-[300px] w-full mt-auto">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={repChartData}
                  layout="vertical"
                  margin={{ top: 4, right: 20, left: 16, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                  <XAxis
                    type="number"
                    tick={{ fill: '#64748B', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) =>
                      v >= 1_000_000
                        ? `${(v / 1_000_000).toFixed(1)}M`
                        : v >= 1_000
                        ? `${Math.round(v / 1_000)}k`
                        : `${v}`
                    }
                  />
                  <YAxis
                    type="category"
                    dataKey="shortName"
                    width={96}
                    tick={{ fill: '#334155', fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#CBD5E1',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                    formatter={(value: unknown, name: unknown) => [
                      formatMoney(Number(value), currency),
                      name === 'sales' ? 'Денежный факт' : 'Денежный план',
                    ]}
                  />
                  <Bar dataKey="plan" fill="#CBD5E1" radius={[0, 4, 4, 0]} barSize={10} />
                  <Bar dataKey="sales" fill="#1D4ED8" radius={[0, 4, 4, 0]} barSize={10} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="flex-1 min-h-[260px] flex items-center justify-center text-center border border-dashed border-slate-200 rounded-lg bg-slate-50/50 p-6">
              <div className="text-xs text-slate-500 max-w-xs leading-relaxed">
                Диаграмма сравнения заполнится после ввода планов или загрузки Excel.
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Ranking Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200">
          <h2 className="font-display text-base font-bold text-slate-900">
            Рейтинг торговых представителей
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Ранжирование по выполнению денежного плана (Сыр + Рыба + Прочее, без Арай и Арай Акция) · {getPeriodLabel(period)}
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-5 py-3 text-left font-medium w-14">Место</th>
                <th className="px-5 py-3 text-left font-medium">Торговый представитель</th>
                <th className="px-4 py-3 text-right font-medium">Общая выручка</th>
                <th className="px-4 py-3 text-right font-medium">Денежный факт</th>
                <th className="px-4 py-3 text-right font-medium">Денежный план</th>
                <th className="px-4 py-3 text-right font-medium">Отклонение</th>
                <th className="px-4 py-3 text-right font-medium">Выполнение</th>
                <th className="px-4 py-3 text-right font-medium">Арай (кг)</th>
                <th className="px-4 py-3 text-right font-medium">Дебиторка</th>
                <th className="px-5 py-3 text-right font-medium">Акт. клиентов</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rankedReps.map((rep, idx) => (
                <tr key={rep.repId} className="hover:bg-slate-50/70 transition-colors">
                  <td className="px-5 py-3.5 font-mono text-xs font-semibold text-slate-500 tabular-nums">
                    {idx + 1}
                  </td>
                  <td className="px-5 py-3.5 font-semibold text-slate-900">{rep.fullName}</td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                    {formatMoney(rep.sales, currency)}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                    {formatMoney(rep.moneyFact, currency)}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                    {formatMoney(rep.plan, currency)}
                  </td>
                  <td
                    className={`px-4 py-3.5 text-right font-mono text-xs tabular-nums whitespace-nowrap ${
                      rep.plan === 0
                        ? 'text-slate-400'
                        : rep.deviation >= 0
                        ? 'text-emerald-700'
                        : 'text-red-700'
                    }`}
                  >
                    {rep.plan > 0 ? (
                      <>
                        <div>{formatSignedMoney(rep.deviation, currency)}</div>
                        <div className="text-[11px]">{formatSignedPercent(rep.deviationPct)}</div>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                    <span
                      className={
                        rep.plan === 0
                          ? 'text-slate-400'
                          : rep.planPct >= 100
                          ? 'text-emerald-700'
                          : rep.planPct >= 75
                          ? 'text-blue-700'
                          : 'text-amber-700'
                      }
                    >
                      {rep.plan > 0 ? formatPercent(rep.planPct) : '—'}
                    </span>
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums whitespace-nowrap">
                    <div className="text-slate-800">
                      {formatNumber(rep.arayFactKg)} / {formatNumber(rep.arayPlanKg)}
                    </div>
                    <div
                      className={`text-[11px] font-semibold ${
                        rep.arayPlanKg === 0
                          ? 'text-slate-400'
                          : rep.arayPlanPct >= 100
                          ? 'text-emerald-700'
                          : rep.arayPlanPct >= 75
                          ? 'text-blue-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {rep.arayPlanKg > 0 ? formatPercent(rep.arayPlanPct) : '—'}
                    </div>
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                    {formatMoney(rep.debt, currency)}
                  </td>
                  <td className="px-5 py-3.5 text-right font-mono tabular-nums text-slate-700">
                    {rep.activeClients}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Declining & Lost Clients */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-stretch">
        {/* Declining Clients */}
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="font-display text-base font-bold text-slate-900">
              Клиенты со снижением продаж
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Сравнение {getPeriodLabel(period)} с {getPeriodLabel(prevPeriod)} · Найдено:{' '}
              {decliningClients.length}
            </p>
          </div>
          <div className="overflow-x-auto flex-1">
            {decliningClients.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500 leading-relaxed">
                Для расчёта снижения загрузите продажи минимум за два соседних месяца (
                {getPeriodLabel(prevPeriod)} и {getPeriodLabel(period)}).
              </div>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-5 py-2.5 text-left font-medium">Клиент</th>
                    <th className="px-5 py-2.5 text-right font-medium">Прошлый мес.</th>
                    <th className="px-5 py-2.5 text-right font-medium">Текущий мес.</th>
                    <th className="px-5 py-2.5 text-right font-medium">Спад</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {decliningClients.slice(0, 50).map((c) => (
                    <tr key={`${c.repName}_${c.clientName}`} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3">
                        <div className="font-medium text-slate-900">{c.clientName}</div>
                        <div className="text-xs text-slate-500">{c.repName}</div>
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-xs tabular-nums text-slate-600">
                        {formatMoney(c.previousSales, currency)}
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-xs tabular-nums text-slate-900">
                        {formatMoney(c.currentSales, currency)}
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-xs tabular-nums font-semibold text-red-700">
                        {formatPercent(c.diffPct)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>

        {/* Lost Clients */}
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="font-display text-base font-bold text-slate-900">Потерянные клиенты</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Без заказов в {getPeriodLabel(period)} при наличии продаж ранее · Найдено:{' '}
              {lostClients.length}
            </p>
          </div>
          <div className="overflow-x-auto flex-1">
            {lostClients.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500 leading-relaxed">
                Список заполнится автоматически, когда появятся клиенты с заказами в предыдущих
                периодах и нулевыми продажами в текущем месяце.
              </div>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="px-5 py-2.5 text-left font-medium">Клиент</th>
                    <th className="px-5 py-2.5 text-right font-medium">Продажи ранее</th>
                    <th className="px-5 py-2.5 text-left font-medium">Последний заказ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lostClients.slice(0, 50).map((c) => (
                    <tr key={`${c.repName}_${c.clientName}`} className="hover:bg-slate-50/70">
                      <td className="px-5 py-3">
                        <div className="font-medium text-slate-900">{c.clientName}</div>
                        <div className="text-xs text-slate-500">{c.repName}</div>
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-xs tabular-nums text-slate-700">
                        {c.previousSales > 0 ? formatMoney(c.previousSales, currency) : '—'}
                      </td>
                      <td className="px-5 py-3 font-mono text-xs tabular-nums text-slate-600">
                        {formatDateRu(c.lastOrderDate)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
