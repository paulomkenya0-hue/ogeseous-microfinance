import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthContext'
import { describeError, rpc, rpcOne } from '../lib/api'
import { Card, dateTime, ErrorNote, LoadingBlock, Money, PageHeader } from '../components/ui'
import { canManageCollections, canSeeFinancials, canSeeVerification, universityName } from '../config/site'

type Stats = {
  total_students: number
  verified_students: number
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
type Arrear = { loan_id: string; outstanding: number; days_overdue: number; installments_missed: number }

/**
 * One application waiting for a manager to decide the student's identity — migration 042's
 * list_applications_awaiting_verification(), which is a purpose-built reader rather than a raw
 * table scan from this page: it filters to what a manager can act on and returns the student's
 * name, which RLS would not let this page select on its own.
 */
type Awaiting = {
  application_id: string
  application_number: string | null
  amount: number | null
  purpose: string | null
  status: string
  submitted_at: string | null
  student_full_name: string | null
  university: string | null
  verification_method: string | null
  student_confirmed_at: string | null
  verification_state: string
}

/**
 * Replaces the "Coming in next development phase" card that /admin showed.
 *
 * Each block is fetched independently and each can legitimately be unavailable: get_dashboard_stats
 * returns ZERO ROWS (not an error) for roles that may not see financials, which is why an empty
 * array is reported as "not available for your role" rather than rendered as a row of zeroes.
 */
export default function AdminDashboard() {
  const { role } = useAuth()
  const [stats, setStats] = useState<Stats | null>(null)
  const [arrears, setArrears] = useState<Arrear[] | null>(null)
  const [pendingVerify, setPendingVerify] = useState<number | null>(null)
  const [awaiting, setAwaiting] = useState<Awaiting[] | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true

    const run = async () => {
      setLoading(true)
      setError('')

      // One place states which roles may read which block, so the sidebar, this dashboard and
      // the RPCs beneath them cannot drift apart. Each helper mirrors the role check inside the
      // function it gates.
      const seeFinancials = canSeeFinancials(role)
      const seeArrears = canManageCollections(role)
      const seeVerification = canSeeVerification(role)

      try {
        // Each block is fetched on its own so that one denied query does not blank the whole
      // dashboard, and so a role that may not see a block gets "not available" rather than zeros.
      const settled = await Promise.allSettled([
        seeFinancials ? rpcOne<Stats>('get_dashboard_stats') : Promise.resolve(null),
        seeArrears ? rpc<Arrear>('list_arrears') : Promise.resolve(null),
        seeVerification
          ? rpc<Awaiting>('list_applications_awaiting_verification', { p_limit: 25 })
          : Promise.resolve(null),
        seeVerification
          ? supabase
              .from('verification_requests')
              .select('id', { count: 'exact', head: true })
              .eq('status', 'PENDING')
              .then((r) => {
                if (r.error) throw new Error(r.error.message)
                return r.count
              })
          : Promise.resolve(null),
      ])

      if (!active) return

      const problems: string[] = []

      const [statsResult, arrearsResult, queueResult, verifyResult] = settled

      if (statsResult.status === 'rejected') {
        problems.push(describeError(statsResult.reason))
      } else if (statsResult.value) {
        setStats(statsResult.value)
      }

      if (arrearsResult.status === 'rejected') {
        problems.push(describeError(arrearsResult.reason))
      } else if (arrearsResult.value) {
        setArrears(arrearsResult.value)
      }

      if (queueResult.status === 'rejected') {
        problems.push(describeError(queueResult.reason))
      } else if (queueResult.value) {
        setAwaiting(queueResult.value)
      }

      if (verifyResult.status === 'rejected') {
        problems.push(describeError(verifyResult.reason))
      } else if (verifyResult.value !== null) {
        setPendingVerify(verifyResult.value)
      }

      setError(problems.join(' '))
      } finally {
        if (active) setLoading(false)
      }
    }

    void run()
    return () => {
      active = false
    }
  }, [role])

  if (loading) return <LoadingBlock rows={4} label="Loading" />

  const overdueTotal = arrears?.reduce((s, a) => s + Number(a.outstanding), 0) ?? 0
  const worstDays = arrears?.reduce((m, a) => Math.max(m, Number(a.days_overdue)), 0) ?? 0

  const blocks: { heading: string; children: React.ReactNode }[] = []

  if (stats) {
    blocks.push({
      heading: 'Portfolio',
      children: (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Disbursed" value={<Money value={stats.total_disbursed} />} />
          <Stat label="Collected" value={<Money value={stats.total_collected} />} />
          <Stat label="Outstanding" value={<Money value={stats.outstanding_portfolio} />} />
          <Stat label="Active loans" value={stats.active_loans} />
          <Stat label="Students (active)" value={stats.total_students} />
          <Stat label="Verified students" value={stats.verified_students} />
          <Stat label="Applications submitted" value={stats.submitted_applications} />
          <Stat label="Awaiting disbursement" value={stats.approved_applications} />
        </div>
      ),
    })
  } else if (role === 'ACCOUNTANT' || role === 'MANAGER' || role === 'SUPER_ADMIN') {
    blocks.push({ heading: 'Portfolio', children: <p className="text-slate-600">No portfolio figures are available for your role.</p> })
  }

  if (arrears) {
    blocks.push({
      heading: 'Collections',
      children: (
        <div className="grid gap-3 sm:grid-cols-3">
          <Stat label="Loans in arrears" value={arrears.length} tone={arrears.length > 0 ? 'red' : undefined} />
          <Stat label="Overdue balance" value={<Money value={overdueTotal} />} tone={overdueTotal > 0 ? 'red' : undefined} />
          <Stat label="Longest overdue" value={worstDays === 0 ? '—' : `${worstDays} days`} />
        </div>
      ),
    })
  }

  if (awaiting !== null) {
    blocks.push({
      heading: 'Awaiting student verification',
      children:
        awaiting.length === 0 ? (
          <p className="text-sm text-slate-600">
            Every application sitting with the manager has had its student verified. Nothing is
            waiting in this queue.
          </p>
        ) : (
          <>
            <p className="mb-3 text-sm text-slate-600">
              <b>{awaiting.length}</b> application{awaiting.length === 1 ? '' : 's'} cannot go any
              further until a manager records a verification decision for the student. The
              accountant is blocked on every one of them.
            </p>
            <ul className="space-y-2">
              {awaiting.map((a) => (
                <li
                  key={a.application_id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3"
                >
                  <div>
                    <p className="font-medium text-navy">
                      {a.student_full_name ?? 'Unknown student'}
                      {a.application_number ? ` · ${a.application_number}` : ''}
                    </p>
                    <p className="text-xs text-slate-500">
                      {a.university ? `${universityName(a.university)} · ` : ''}
                      submitted {a.submitted_at ? dateTime(a.submitted_at) : 'not yet'}
                      {a.verification_method ? ` · ${a.verification_method}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <Money value={a.amount} />
                    {/* A plain href would be origin-rooted and 404 on a sub-path deploy. */}
                    <Link className="btn-outline px-3 py-1 text-xs" to={`/admin/applications/${a.application_id}`}>
                      Review student
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          </>
        ),
    })
  }

  if (pendingVerify !== null) {
    blocks.push({
      heading: 'Legacy verification requests',
      children: (
        <p className="text-sm text-slate-700">
          <b>{pendingVerify}</b> student verification request{pendingVerify === 1 ? '' : 's'} awaiting review.{' '}
          {/* A plain href would be origin-rooted and 404 on a sub-path deploy. */}
          <Link className="text-brand underline" to="/admin/students">
            Open the verification queue
          </Link>
        </p>
      ),
    })
  }

  if (blocks.length === 0) {
    return <p className="text-slate-600">Nothing on this dashboard applies to your role.</p>
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        subtitle={
          role === 'MANAGER' || role === 'SUPER_ADMIN'
            ? 'The portfolio, what is in arrears, and every application waiting on you — including the students nobody has verified yet.'
            : 'The portfolio and what needs your attention today.'
        }
      />
      <ErrorNote error={error} />
      {blocks.map((b) => (
        <Card key={b.heading} title={b.heading}>
          {b.children}
        </Card>
      ))}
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