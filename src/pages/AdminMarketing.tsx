import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthContext'
import { describeError, rpc } from '../lib/api'
import { Badge, Card, Empty, ErrorNote, LoadingBlock, PageHeader, Table } from '../components/ui'
import { site } from '../config/site'

type Stat = {
  officer_id: string
  full_name: string
  university: string
  referral_code: string
  status: string
  referrals: number
}

/**
 * The login behind an officer's record.
 *
 * get_marketing_stats() does not return user_id — it was written before linking existed — so the
 * marketing_officers table is read directly for it. The "admins manage officers" policy (003)
 * covers SELECT for exactly the roles this card is shown to, so no new function is needed.
 */
type OfficerLink = { id: string; user_id: string | null }

/** An account that may be attached to an officer. From list_staff(), which is is_admin()-gated. */
type StaffAccount = { id: string; email: string; role: string; status: string }

export default function AdminMarketing() {
  const { role } = useAuth()
  const isAdmin = role === 'SUPER_ADMIN' || role === 'MANAGER'

  const [stats, setStats] = useState<Stat[]>([])
  const [links, setLinks] = useState<OfficerLink[]>([])
  const [accounts, setAccounts] = useState<StaffAccount[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [linkBusy, setLinkBusy] = useState<string | null>(null)

  const [name, setName] = useState('')
  const [uni, setUni] = useState('')
  const [busy, setBusy] = useState(false)
  const [newCode, setNewCode] = useState('')
  const [formErr, setFormErr] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      // The referral figures and the link rows are independent: one failing must not blank the
      // other, and neither may blank the page. list_staff() is only called for an admin, because
      // it raises for anyone else.
      const [statRows, linkResult, staffRows] = await Promise.allSettled([
        rpc<Stat>('get_marketing_stats'),
        supabase.from('marketing_officers').select('id,user_id'),
        isAdmin ? rpc<StaffAccount>('list_staff') : Promise.resolve([] as StaffAccount[]),
      ])

      if (statRows.status === 'rejected') throw statRows.reason
      setStats(statRows.value)

      if (linkResult.status === 'fulfilled' && !linkResult.value.error) {
        setLinks((linkResult.value.data ?? []) as OfficerLink[])
      }

      setAccounts(
        staffRows.status === 'fulfilled'
          ? staffRows.value.filter((s) => s.role === 'MARKETING_OFFICER')
          : [],
      )
    } catch (e) {
      setError(describeError(e))
    } finally {
      setLoading(false)
    }
  }, [isAdmin])

  useEffect(() => {
    void load()
  }, [load])

  const create = async (ev: FormEvent) => {
    ev.preventDefault()
    setFormErr('')
    setNotice('')
    setNewCode('')

    if (name.trim().length < 3) return setFormErr("Enter the officer's full name.")
    if (!uni) return setFormErr('Select a university.')

    setBusy(true)
    const { data, error: e } = await supabase.rpc('create_marketing_officer', {
      p_full_name: name,
      p_university: uni,
    })
    setBusy(false)

    if (e) {
      setFormErr(describeError(e))
      return
    }
    const row = (Array.isArray(data) ? data[0] : data) as { referral_code: string } | null
    setNewCode(row?.referral_code ?? '')
    setNotice('Marketing officer created.')
    setName('')
    setUni('')
    void load()
  }

  const total = stats.reduce((s, r) => s + Number(r.referrals), 0)
  const mine = isAdmin ? null : stats[0]

  /**
   * Attach or detach a login from an officer's record.
   *
   * link_marketing_officer() takes null to detach, so an empty option in the select is a real
   * action rather than a no-op — it is how an officer who left is stopped from signing in and
   * still being counted as the source of every referral.
   */
  const linkAccount = async (officerId: string, userId: string | null) => {
    setError('')
    setNotice('')
    setLinkBusy(officerId)
    const { error: e } = await supabase.rpc('link_marketing_officer', {
      p_officer_id: officerId,
      p_user_id: userId,
    })
    setLinkBusy(null)
    if (e) {
      setError(describeError(e))
      return
    }
    setNotice(userId ? 'Login linked to this officer.' : 'Login unlinked from this officer.')
    void load()
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={isAdmin ? 'Marketing' : 'Marketing — My Referral Code'}
        subtitle={
          isAdmin
            ? 'Recruitment officers, the codes they give out, and how many applications each code has brought in.'
            : 'The code you give to students, and how many applications it has brought in.'
        }
      />

      {/* Was being set after a successful create but never rendered, so an admin who created an
          officer was told nothing at all. */}
      {notice && <p className="mb-3 rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}

      {isAdmin && (
        <Card title="Add a marketing officer">
          <form onSubmit={create} className="grid gap-3 sm:grid-cols-3" noValidate>
            <input
              className="input"
              placeholder="Full name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <select className="input" value={uni} onChange={(e) => setUni(e.target.value)}>
              <option value="">Select university</option>
              {site.universities.map((u) => (
                <option key={u.code} value={u.code}>
                  {u.name}
                </option>
              ))}
            </select>
            <button className="btn-primary" disabled={busy}>
              {busy ? 'Creating…' : 'Create & generate code'}
            </button>
          </form>
          {formErr && <p className="mt-2 text-sm text-red-600">{formErr}</p>}
          {newCode && (
            <p className="mt-3 rounded-lg bg-green-50 p-3 text-sm text-green-800">
              Referral number created: <b>{newCode}</b>. Give this to the officer. It works as soon as
              a student signs up with it.
            </p>
          )}
          <p className="mt-2 text-xs text-slate-500">
            Creating an officer mints a referral code, not a login. Give the officer the Marketing
            Officer role under <b>/admin/settings → Staff accounts</b>, then attach their account in
            the <b>Login</b> column below. The referral code itself works immediately either way.
          </p>
        </Card>
      )}

      {mine && !isAdmin && (
        <Card title="Share your referral code">
          <p className="text-sm text-slate-700">
            Your code is{' '}
            <b className="rounded bg-slate-100 px-2 py-1 font-mono">{mine.referral_code}</b>. Students
            who sign up and enter it are counted against your referrals.
          </p>
        </Card>
      )}

      <Card title={isAdmin ? 'Referral performance — all officers' : 'Your performance'}>
        <ErrorNote error={error} onRetry={() => void load()} />
        {loading ? (
          <LoadingBlock label="Loading" />
        ) : stats.length === 0 ? (
          <Empty>No marketing officers yet.</Empty>
        ) : (
          <>
            {isAdmin && (
              <p className="mb-3 text-sm text-slate-600">
                Total tracked sign-ups via marketing officers: <b>{total}</b>
              </p>
            )}
            <Table
              head={
                isAdmin
                  ? ['Officer', 'University', 'Referral no.', 'Status', 'Referrals', 'Login']
                  : ['Officer', 'University', 'Referral no.', 'Status', 'Referrals']
              }
            >
              {stats.map((s) => {
                const linkedId = links.find((l) => l.id === s.officer_id)?.user_id ?? ''
                // A login can be attached to an officer whose role has since been changed away
                // from Marketing Officer. It would then be missing from `accounts`, and the
                // select would fall back to its first option and silently LOOK unlinked. The
                // row is shown as it is instead.
                const linkedMissing = Boolean(linkedId) && !accounts.some((a) => a.id === linkedId)
                return (
                  <tr key={s.officer_id} className="border-b last:border-0">
                    <td className="py-2 pr-3">{s.full_name}</td>
                    <td className="py-2 pr-3">{s.university}</td>
                    <td className="py-2 pr-3 font-mono text-xs">{s.referral_code}</td>
                    <td className="py-2 pr-3">
                      <Badge tone={s.status === 'ACTIVE' ? 'green' : 'slate'}>{s.status}</Badge>
                    </td>
                    <td className="py-2 pr-3 font-semibold">{s.referrals}</td>
                    {isAdmin && (
                      <td className="py-2 pr-3">
                        {accounts.length === 0 && !linkedId ? (
                          <span className="text-xs text-slate-400">
                            No Marketing Officer logins yet
                          </span>
                        ) : (
                          <select
                            className="input py-1 text-xs"
                            value={linkedId}
                            disabled={linkBusy === s.officer_id}
                            onChange={(e) => void linkAccount(s.officer_id, e.target.value || null)}
                          >
                            <option value="">Not linked</option>
                            {linkedMissing && (
                              <option value={linkedId}>Currently linked ({linkedId.slice(0, 8)}…)</option>
                            )}
                            {accounts.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.email}
                                {a.status === 'ACTIVE' ? '' : ` — ${a.status}`}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                    )}
                  </tr>
                )
              })}
            </Table>
          </>
        )}
      </Card>
    </div>
  )
}