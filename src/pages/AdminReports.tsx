import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { describeError, rpc, rpcOne } from '../lib/api'
import { Card, Empty, ErrorNote, LoadingBlock, Money, PageHeader, Table } from '../components/ui'
import { downloadCsv } from '../lib/csv'

type Stats = {
  total_students: number
  verified_students: number
  total_applications: number
  submitted_applications: number
  approved_applications: number
  total_disbursed: number
  total_collected: number
  outstanding_portfolio: number
  active_loans: number
  total_repayable: number
  interest_billed: number
  overdue_balance: number
  loans_in_arrears: number
}
type Uni = { university: string; applications: number; approved: number }

/** get_portfolio_ageing(): one row per bucket, always five, including the empty ones. */
type AgeingRow = { bucket: string; loans: number; amount: number }

/** get_monthly_flow(): one row per month, with zeros where nothing moved. */
type FlowRow = { month_start: string; disbursed: number; collected: number }

/** get_arrears_report(): list_arrears() with somebody to telephone. */
type ArrearsRow = {
  loan_id: string
  application_number: string | null
  student_name: string | null
  phone: string | null
  email: string | null
  university: string | null
  outstanding: number
  due_date: string | null
  days_overdue: number
  installments_missed: number
}

/**
 * The buckets in the order they are returned. The names are the database's, not ours: if the two
 * ever disagree the label below is what a reader would be misled by, so the mapping is total —
 * an unknown bucket falls through to its own code rather than to a blank.
 */
const BUCKET_LABELS: Record<string, string> = {
  CURRENT: 'Not yet due',
  D1_30: '1–30 days late',
  D31_60: '31–60 days late',
  D61_90: '61–90 days late',
  D90_PLUS: '90+ days late',
}

const MONTHS_OPTIONS = [6, 12, 24, 60]

/** '2026-03-01' -> 'Mar 2026'. The value is a date, not a timestamp, so no timezone is applied. */
const monthLabel = (iso: string): string => {
  const [y, m] = iso.split('-')
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const index = Number(m) - 1
  return `${names[index] ?? m} ${y}`
}

export default function AdminReports() {
  const [stats, setStats] = useState<Stats | null>(null)
  const [byUni, setByUni] = useState<Uni[]>([])
  const [ageing, setAgeing] = useState<AgeingRow[]>([])
  const [flow, setFlow] = useState<FlowRow[]>([])
  const [arrears, setArrears] = useState<ArrearsRow[]>([])
  const [months, setMonths] = useState(24)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = async (windowMonths = months) => {
    setLoading(true)
    setError('')
    try {
      const [s, u, a, f, ar] = await Promise.all([
        rpcOne<Stats>('get_dashboard_stats'),
        supabase.rpc('get_applications_by_university').then((r) => {
          if (r.error) throw new Error(r.error.message)
          return r.data ?? []
        }),
        rpc<AgeingRow>('get_portfolio_ageing'),
        rpc<FlowRow>('get_monthly_flow', { p_months: windowMonths }),
        rpc<ArrearsRow>('get_arrears_report'),
      ])
      // These functions return ZERO ROWS for a role that is not allowed to see the figures, rather
      // than an error. That distinction is the point: null means "not permitted", and it is shown
      // as such instead of being rendered as a page of zeros.
      setStats(s)
      setByUni(u as Uni[])
      setAgeing(a)
      setFlow(f)
      setArrears(ar)
    } catch (e) {
      setError(describeError(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    // 24 is the initial value of `months` below; the select calls load() itself when it changes,
    // so this effect deliberately runs once rather than re-fetching on every render of the state.
    void load(24)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (loading) return <LoadingBlock rows={4} label="Loading" />

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports"
        subtitle="Portfolio, arrears and disbursement figures for a period you choose, exportable as CSV."
      />
      <ErrorNote error={error} onRetry={() => void load()} />

      {!stats ? (
        <Card title="Financial summary">
          <Empty>
            These figures are not available for your role. get_dashboard_stats() is readable by
            accountants, managers and super admins only.
          </Empty>
        </Card>
      ) : (
        <>
          <Card title="Money">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Disbursed" value={<Money value={stats.total_disbursed} />} />
              <Stat label="Collected" value={<Money value={stats.total_collected} />} />
              <Stat label="Outstanding portfolio" value={<Money value={stats.outstanding_portfolio} />} />
              <Stat label="Active loans" value={stats.active_loans} />
              <Stat
                label="Overdue balance"
                value={<Money value={stats.overdue_balance} />}
                tone={Number(stats.overdue_balance) > 0 ? 'red' : undefined}
              />
              <Stat
                label="Loans in arrears"
                value={stats.loans_in_arrears}
                tone={stats.loans_in_arrears > 0 ? 'red' : undefined}
              />
              <Stat label="Total scheduled" value={<Money value={stats.total_repayable} />} />
              <Stat label="Interest billed" value={<Money value={stats.interest_billed} />} />
            </div>
            <p className="mt-3 text-xs text-slate-500">
              "Total scheduled" is everything the generated installment schedules will ever collect;
              "Interest billed" is that figure less the principal advanced. With the default settings
              the interest rate is 0, so interest billed is 0 and each installment is an equal share
              of the principal.
            </p>
          </Card>

          <Card
            title="Portfolio ageing"
            hint="How old the money owed to the institution is, by the due date of each unpaid installment. Loans are counted in their worst bucket, so one late payment does not make a loan current."
          >
            {ageing.length === 0 ? (
              <Empty>
                Not available for your role, or there is nothing outstanding yet — every open
                installment is either paid or not yet due.
              </Empty>
            ) : (
              <>
                <Table head={['Ageing', 'Loans with an amount here', 'Amount outstanding']}>
                  {ageing.map((row) => (
                    <tr key={row.bucket} className="border-b last:border-0">
                      <td className="py-2 pr-3">
                        {BUCKET_LABELS[row.bucket] ?? row.bucket}
                        {row.bucket === 'CURRENT' && (
                          <span className="ml-2 text-xs text-slate-400">not yet due</span>
                        )}
                      </td>
                      <td className="py-2 pr-3">{row.loans}</td>
                      <td className="py-2 pr-3">
                        <Money value={row.amount} />
                      </td>
                    </tr>
                  ))}
                </Table>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <button
                    className="btn-outline px-3 py-1 text-xs"
                    onClick={() =>
                      downloadCsv(
                        'portfolio-ageing',
                        ageing.map((r) => ({
                          ageing: BUCKET_LABELS[r.bucket] ?? r.bucket,
                          loans: r.loans,
                          amount_outstanding: r.amount,
                        })),
                        ['ageing', 'loans', 'amount_outstanding'],
                      )
                    }
                  >
                    Download CSV
                  </button>
                  <p className="text-xs text-slate-500">
                    The amount is what the schedule still asks for in that bucket, not principal —
                    an ageing of receivables.
                  </p>
                </div>
              </>
            )}
          </Card>

          <Card
            title="Disbursements and collections"
            hint="Principal advanced against repayments actually received, by month. Reversals are taken back out; nothing is projected."
          >
            <div className="mb-3 flex items-center gap-2 text-sm">
              <label htmlFor="flow-window" className="text-slate-600">
                Show
              </label>
              <select
                id="flow-window"
                className="input w-auto"
                value={months}
                onChange={(e) => {
                  const next = Number(e.target.value)
                  setMonths(next)
                  void load(next)
                }}
              >
                {MONTHS_OPTIONS.map((m) => (
                  <option key={m} value={m}>
                    {m} months
                  </option>
                ))}
              </select>
            </div>
            {flow.length === 0 ? (
              <Empty>Not available for your role.</Empty>
            ) : (
              <>
                <Table head={['Month', 'Disbursed', 'Collected', 'Net']}>
                  {flow.map((row) => {
                    const net = Number(row.collected) - Number(row.disbursed)
                    return (
                      <tr key={row.month_start} className="border-b last:border-0">
                        <td className="py-2 pr-3">{monthLabel(row.month_start)}</td>
                        <td className="py-2 pr-3">
                          <Money value={row.disbursed} />
                        </td>
                        <td className="py-2 pr-3">
                          <Money value={row.collected} />
                        </td>
                        <td className={`py-2 pr-3 ${net < 0 ? 'text-red-700' : 'text-slate-700'}`}>
                          <Money value={net} />
                        </td>
                      </tr>
                    )
                  })}
                </Table>
                <button
                  className="btn-outline mt-3 px-3 py-1 text-xs"
                  onClick={() =>
                    downloadCsv(
                      'disbursements-and-collections',
                      flow.map((r) => ({
                        month: r.month_start,
                        disbursed: r.disbursed,
                        collected: r.collected,
                        net: Number(r.collected) - Number(r.disbursed),
                      })),
                      ['month', 'disbursed', 'collected', 'net'],
                    )
                  }
                >
                  Download CSV
                </button>
              </>
            )}
          </Card>

          <Card
            title="Arrears"
            hint="Every loan with an installment past its due date, with the student's contact details so the row can be acted on."
          >
            {arrears.length === 0 ? (
              <Empty>
                Nothing is past due, or these figures are not available for your role.
              </Empty>
            ) : (
              <>
                <Table
                  head={['Student', 'Contact', 'University', 'Outstanding', 'Oldest due', 'Days late']}
                >
                  {arrears.map((row) => (
                    <tr key={row.loan_id} className="border-b last:border-0">
                      <td className="py-2 pr-3">
                        <span className="font-medium">{row.student_name ?? '—'}</span>
                        {row.application_number && (
                          <span className="block text-xs text-slate-500">
                            {row.application_number}
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-sm">
                        {row.phone ?? <span className="text-slate-400">no phone</span>}
                        {row.email && <span className="block text-xs text-slate-500">{row.email}</span>}
                      </td>
                      <td className="py-2 pr-3">{row.university ?? '—'}</td>
                      <td className="py-2 pr-3">
                        <Money value={row.outstanding} />
                      </td>
                      <td className="py-2 pr-3">{row.due_date ?? '—'}</td>
                      <td className="py-2 pr-3 font-medium text-red-700">{row.days_overdue}</td>
                    </tr>
                  ))}
                </Table>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <button
                    className="btn-outline px-3 py-1 text-xs"
                    onClick={() =>
                      downloadCsv(
                        'arrears',
                        arrears.map((r) => ({
                          student_name: r.student_name,
                          phone: r.phone,
                          email: r.email,
                          university: r.university,
                          application_number: r.application_number,
                          outstanding: r.outstanding,
                          oldest_due_date: r.due_date,
                          days_overdue: r.days_overdue,
                          installments_missed: r.installments_missed,
                        })),
                        [
                          'student_name',
                          'phone',
                          'email',
                          'university',
                          'application_number',
                          'outstanding',
                          'oldest_due_date',
                          'days_overdue',
                          'installments_missed',
                        ],
                      )
                    }
                  >
                    Download CSV
                  </button>
                  <p className="text-xs text-slate-500">
                    {arrears.length} loan{arrears.length === 1 ? '' : 's'} past due.
                  </p>
                </div>
              </>
            )}
          </Card>
        </>
      )}

      <Card title="Applications by university">
        {byUni.length === 0 ? (
          <Empty>
            No application figures are available for your role, or no applications have been
            submitted yet.
          </Empty>
        ) : (
          <Table head={['University', 'Applications', 'Approved']}>
            {byUni.map((u) => (
              <tr key={u.university} className="border-b last:border-0">
                <td className="py-2 pr-3">{u.university}</td>
                <td className="py-2 pr-3">{u.applications}</td>
                <td className="py-2 pr-3">{u.approved}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
    </div>
  )
}

const Stat = ({
  label,
  value,
  tone,
}: {
  label: string
  value: React.ReactNode
  tone?: 'red'
}) => (
  <div className="rounded-lg border border-slate-200 p-3">
    <p className="text-xs text-slate-500">{label}</p>
    <p className={`mt-1 text-lg font-semibold ${tone === 'red' ? 'text-red-700' : 'text-navy'}`}>{value}</p>
  </div>
)
