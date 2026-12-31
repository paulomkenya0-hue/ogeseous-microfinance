import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthContext'
import { describeError, rpc } from '../lib/api'
import { askReason, Badge, Card, confirmAction, dateTime, Empty, ErrorNote, PageHeader, STATUS_TONE, Table } from '../components/ui'
import { ROLE_LABELS, STAFF_ROLES, isSuperAdmin, universityName } from '../config/site'
import { APP_DOC_TYPES } from '../lib/application'
import { resetPublicContact } from '../lib/publicSettings'

type Setting = { key: string; value: string; updated_at: string; updated_by: string | null }
type SettingChange = {
  id: number
  entity_id: string | null
  metadata: { value?: string } | null
  created_at: string
  actor_id: string | null
}
type Staff = {
  id: string
  email: string
  role: string
  status: string
  verified: number
  active_loans: number
  outstanding: number
  created_at: string
}
type Person = {
  id: string
  email: string
  role: string
  status: string
  full_name: string | null
  university: string | null
}

type Field = {
  key: string
  label: string
  hint?: string
  kind: 'money' | 'int' | 'rate' | 'months' | 'text' | 'bool' | 'docs'
  /** Whole-number bounds, for kinds where the database would otherwise be the first to object. */
  min?: number
  max?: number
}

const MONEY_FIELDS: Field[] = [
  {
    key: 'min_loan_amount',
    label: 'Minimum loan amount (TZS)',
    hint: 'Applied to drafts, to submission and to disbursement.',
    kind: 'money',
  },
  {
    key: 'max_loan_amount',
    label: 'Maximum loan amount (TZS)',
    hint: 'This is the ceiling the missing loan cap never had. 0 means no limit — do not leave it there.',
    kind: 'money',
  },
  { key: 'max_active_loans_per_student', label: 'Active loans per student', kind: 'int' },
]

const TERMS_FIELDS: Field[] = [
  { key: 'allowed_repayment_months', label: 'Repayment periods offered (months)', kind: 'months' },
  {
    key: 'annual_interest_rate',
    label: 'Annual interest rate (%)',
    hint: '0 disables interest entirely. Before making this non-zero, confirm the convention below and confirm compliance — this is a commercial and legal decision, not a configuration detail.',
    kind: 'rate',
  },
  {
    key: 'interest_convention',
    label: 'Interest convention',
    hint: 'none = no interest. flat = charged on the original principal for the whole term. reducing_balance = equal monthly payments on a declining balance.',
    kind: 'text',
  },
]

const CONTACT_FIELDS: Field[] = [
  { key: 'institution_name', label: 'Institution name', kind: 'text' },
  { key: 'institution_email', label: 'Institution email', kind: 'text' },
  { key: 'institution_phone', label: 'Institution phone', kind: 'text' },
  { key: 'institution_address', label: 'Institution address', kind: 'text' },
  {
    key: 'institution_hours',
    label: 'Working hours',
    hint: 'Shown on the public About and Contact pages. Leave empty and the site says "not yet published".',
    kind: 'text',
  },
]

/**
 * Session timeout (Module 7). The value is read by every signed-in page through
 * public_setting('session_timeout_minutes'), so changing it here changes the inactivity timeout
 * for all roles without a redeploy. The database refuses anything outside 1-720 minutes; the
 * bounds are duplicated here only so the form says so before the round trip.
 */
const SECURITY_FIELDS: Field[] = [
  {
    key: 'session_timeout_minutes',
    label: 'Idle session timeout (minutes)',
    hint: 'A signed-in user is signed out after this many minutes without activity, for every role. A warning appears one minute before. Default 15.',
    kind: 'int',
    min: 1,
    max: 720,
  },
]

/** Module 8/9 SMS controls. sms_enabled is intentionally false until a manager configures Twilio secrets. */
const SMS_FIELDS: Field[] = [
  {
    key: 'sms_enabled',
    label: 'SMS enabled',
    hint: 'true or false. This does not create or validate Twilio credentials; those live only in Supabase Secrets.',
    kind: 'bool',
  },
  {
    key: 'sms_due_days',
    label: 'Queue due reminders this many days ahead',
    hint: 'Used by queue_due_sms_reminders(); the queue is not sent unless the Edge Function is invoked.',
    kind: 'int',
    min: 0,
    max: 365,
  },
  {
    key: 'sms_arrears_days',
    label: 'Arrears reminder lag (days)',
    hint: 'A stored reminder policy value for future scheduled arrears batches. Default 1.',
    kind: 'int',
    min: 0,
    max: 365,
  },
]

/**
 * The two rules the application wizard asks about on every run.
 *
 * They are settings rather than constants because they are policy, not engineering: Ogeeseous Microfinance Co. Ltd
 * decides whether a guarantor is needed and which documents a student must attach. Both are read by
 * the database at submission time, so changing them here changes what the server accepts — there is
 * no second copy in the frontend to fall out of step.
 *
 * TODO(OGESEOUS): the values below are the defaults migration 014 installed, chosen to be the
 * stricter of the plausible options. Neither has been confirmed by Ogeeseous Microfinance Co. Ltd. Turning
 * `guarantor_required` off does not stop a student filling one in; it only stops the wizard
 * refusing to submit without one.
 */
const APPLICATION_FIELDS: Field[] = [
  {
    key: 'guarantor_required',
    label: 'Guarantor required',
    hint: 'true or false. When false, step 5 becomes optional and the wizard will submit without a guarantor.',
    kind: 'bool',
  },
  {
    key: 'required_application_documents',
    label: 'Required application documents',
    hint: `Comma separated, from ${APP_DOC_TYPES.join(', ')}. Leave empty to require nothing. Cleared here means no document can block submission.`,
    kind: 'docs',
  },
]

function validate(field: Field, raw: string): string | null {
  const v = raw.trim()
  if (field.kind === 'text') return v.length > 200 ? 'Keep this under 200 characters.' : null
  if (field.kind === 'bool')
    return /^(true|false)$/i.test(v) ? null : 'Enter true or false.'
  if (field.kind === 'docs') {
    if (v === '') return null
    const parts = v.split(',').map((p) => p.trim().toUpperCase())
    if (parts.some((p) => !(APP_DOC_TYPES as readonly string[]).includes(p)))
      return `Only these are accepted: ${APP_DOC_TYPES.join(', ')}.`
    if (new Set(parts).size !== parts.length) return 'The same document is listed twice.'
    return null
  }
  if (v === '') return 'Required.'
  if (field.kind === 'months') {
    const parts = v.split(',').map((p) => p.trim())
    if (parts.length === 0) return 'Enter repayment periods, e.g. 1,2,3.'
    if (parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) < 1 || Number(p) > 120)) {
      return 'Each period must be a whole number between 1 and 120.'
    }
    return null
  }
  const n = Number(v)
  if (!Number.isFinite(n)) return 'Enter a number.'
  if (field.kind === 'money') return n < 0 ? 'Cannot be negative.' : null
  if (field.kind === 'int') {
    if (!Number.isInteger(n)) return 'Enter a whole number.'
    if (field.min !== undefined && n < field.min) return `Enter ${field.min} or more.`
    if (field.max !== undefined && n > field.max) return `Enter ${field.max} or less.`
    return null
  }
  if (field.kind === 'rate') return n < 0 || n > 100 ? 'Enter a percentage between 0 and 100.' : null
  return null
}

export default function AdminSettings() {
  const { role, session } = useAuth()
  const canEdit = role === 'MANAGER' || isSuperAdmin(role)

  const [settings, setSettings] = useState<Setting[]>([])
  const [history, setHistory] = useState<SettingChange[]>([])
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState('')
  const [savingKey, setSavingKey] = useState<string | null>(null)

  const [staff, setStaff] = useState<Staff[]>([])
  const [staffError, setStaffError] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  const [query, setQuery] = useState('')
  const [people, setPeople] = useState<Person[]>([])
  const [searching, setSearching] = useState(false)

  const loadSettings = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [settingsResult, historyResult] = await Promise.all([
        supabase.from('app_settings').select('key,value,updated_at,updated_by').order('key'),
        supabase
          .from('audit_logs')
          .select('id,entity_id,metadata,created_at,actor_id')
          .eq('action', 'SETTING_CHANGED')
          .order('created_at', { ascending: false })
          .limit(50),
      ])
      if (settingsResult.error) throw new Error(settingsResult.error.message)
      const rows = (settingsResult.data ?? []) as Setting[]
      setSettings(rows)
      setDraft(Object.fromEntries(rows.map((r) => [r.key, r.value])))
      // History is decoration: a failure to read it must not blank the settings form.
      setHistory(historyResult.error ? [] : ((historyResult.data ?? []) as SettingChange[]))
    } catch (err) {
      setError(describeError(err))
    } finally {
      setLoading(false)
    }
  }, [])

  const loadStaff = useCallback(async () => {
    if (!isSuperAdmin(role)) return
    setStaffError('')
    try {
      const rows = await rpc<Staff>('list_staff')
      setStaff(rows)
    } catch (err) {
      setStaffError(describeError(err))
    }
  }, [role])

  useEffect(() => {
    void loadSettings()
  }, [loadSettings])

  useEffect(() => {
    void loadStaff()
  }, [loadStaff])

  const save = async (field: Field) => {
    setError('')
    setSaved('')
    const value = draft[field.key] ?? ''

    const problem = validate(field, value)
    if (problem) {
      setFieldErr((p) => ({ ...p, [field.key]: problem }))
      return
    }
    setFieldErr((p) => ({ ...p, [field.key]: '' }))

    setSavingKey(field.key)
    const { error: e } = await supabase.rpc('set_setting', { p_key: field.key, p_value: value.trim() })
    setSavingKey(null)

    if (e) {
      setError(describeError(e))
      return
    }
    setSaved(`${field.label} saved.`)
    // The public pages memoise these for a minute; drop the memo so the footer and the Contact
    // page show what was just saved rather than what was there when they were opened.
    if (field.key.startsWith('institution_')) resetPublicContact()
    void loadSettings()
  }

  const changeRole = async (person: Staff, next: string) => {
    setStaffError('')
    if (!confirmAction(`Change ${person.email} from ${person.role} to ${next}?`)) return
    setBusyId(person.id)
    const { error: e } = await supabase.rpc('set_user_role', { p_user_id: person.id, p_role: next })
    setBusyId(null)
    if (e) {
      setStaffError(describeError(e))
      return
    }
    void loadStaff()
  }

  // Deliberately not typed as `Staff`: the search below returns `Person`, which has no loan
  // figures. Suspension needs only the id, the address to confirm against and the current status,
  // so both tables can share this one handler.
  const changeStatus = async (
    person: { id: string; email: string; status: string },
    next: 'ACTIVE' | 'SUSPENDED',
  ) => {
    setStaffError('')
    if (next === 'SUSPENDED') {
      const reason = askReason(
        `${person.email} will be signed out of every function immediately — no money, no verification, no data access.\n\nReason for suspension (kept in the audit log):`,
      )
      if (reason === null) return
    } else if (!confirmAction(`Reactivate ${person.email}?`)) {
      return
    }

    setBusyId(person.id)
    const { error: e } = await supabase.rpc('set_user_status', { p_user_id: person.id, p_status: next })
    setBusyId(null)
    if (e) {
      setStaffError(describeError(e))
      return
    }
    void loadStaff()
  }

  const findUser = async () => {
    setStaffError('')
    if (!query.trim()) return
    setSearching(true)
    try {
      const rows = await rpc<Person>('find_user', { p_query: query.trim() })
      setPeople(rows)
      if (rows.length === 0) setStaffError('No account matched that email or registration number.')
    } catch (e) {
      setStaffError(describeError(e))
    } finally {
      setSearching(false)
    }
  }

  const grouped = (fields: Field[]) => (
    <div className="grid gap-4 md:grid-cols-2">
      {fields.map((f) => (
        <div key={f.key}>
          <label className="block text-sm font-medium">
            {f.label}
            <input
              className="input mt-1"
              inputMode={f.kind === 'text' || f.kind === 'docs' || f.kind === 'bool' ? undefined : 'decimal'}
              value={draft[f.key] ?? ''}
              disabled={!canEdit}
              onChange={(e) => setDraft((p) => ({ ...p, [f.key]: e.target.value }))}
            />
          </label>
          {f.hint && <p className="mt-1 text-xs text-slate-500">{f.hint}</p>}
          {fieldErr[f.key] && <p className="text-xs text-red-600">{fieldErr[f.key]}</p>}
          {canEdit && (
            <button
              className="btn-outline mt-2 px-3 py-1 text-xs"
              disabled={savingKey === f.key || draft[f.key] === (settings.find((s) => s.key === f.key)?.value ?? '')}
              onClick={() => void save(f)}
            >
              {savingKey === f.key ? 'Saving…' : 'Save'}
            </button>
          )}
        </div>
      ))}
    </div>
  )

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        subtitle="Contact details, the brand shown across the site, and the switches that change how the system behaves."
      />
      <ErrorNote error={error} onRetry={() => void loadSettings()} />
      {saved && <p className="mb-3 rounded-lg bg-green-50 p-3 text-sm text-green-800">{saved}</p>}

      {loading ? (
        <p className="text-slate-500">Loading settings…</p>
      ) : (
        <>
          <Card title="Loan limits" hint="Enforced in the database, not just in the form. A crafted API call is checked against exactly these values.">
            {grouped(MONEY_FIELDS)}
          </Card>

          <Card title="Repayment terms and interest">
            {grouped(TERMS_FIELDS)}
            <p className="mt-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
              These ship with defaults that Ogeeseous Microfinance Co. Ltd has NOT yet confirmed. Setting an interest rate
              is a commercial and legal decision — including, in Tanzania, whether and how the
              institution is permitted to charge it, and on which convention. Confirm both before
              leaving a non-zero rate here.
            </p>
          </Card>

          <Card title="Application rules" hint="What the wizard asks for, and what the database will refuse to accept without.">
            {grouped(APPLICATION_FIELDS)}
            <p className="mt-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
              TODO(OGESEOUS): these two defaults were chosen to be the stricter of the plausible
              options, not confirmed by anyone. Confirm the guarantor rule and the document list
              before the institution opens to students — a required document that is impossible to
              obtain will stop applications at the last step, and a guarantor rule that is wrong
              will reject students who never had any way to know.
            </p>
          </Card>

          <Card title="Institution details" hint="Shown on the public About and Contact pages and in the site footer. Saved values take effect without a redeploy.">
            {grouped(CONTACT_FIELDS)}
          </Card>

          <Card title="Session timeout" hint="Read by every signed-in page through public_setting('session_timeout_minutes'). Applies to all roles, including yours.">
            {grouped(SECURITY_FIELDS)}
          </Card>

          <Card title="SMS reminders" hint="Twilio delivery requires Supabase secrets, an SMS-enabled setting, and an Edge Function invocation. The browser never holds provider credentials.">
            {grouped(SMS_FIELDS)}
            <p className="mt-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
              Default is not enabled. Configure <b>TWILIO_ACCOUNT_SID</b>, <b>TWILIO_AUTH_TOKEN</b>,
              and <b>TWILIO_MESSAGE_SERVICE_SID</b> as Supabase Secrets, deploy the Edge Function,
              then set SMS enabled to true. Until the function has been invoked, queued SMS remains
              queued and no message is sent.
            </p>
          </Card>
        </>
      )}

      <Card title="Change history" hint="The audit log records each settings change. Current values are above.">
        {history.length === 0 ? (
          <Empty>No settings changes recorded yet.</Empty>
        ) : (
          <Table head={['Key', 'New value', 'When', 'By']}>
            {history.map((h) => (
              <tr key={h.id} className="border-b last:border-0">
                <td className="py-2 pr-3 font-mono text-xs">{h.entity_id ?? '—'}</td>
                <td className="py-2 pr-3">{h.metadata?.value || <span className="text-slate-400">empty</span>}</td>
                <td className="py-2 pr-3 text-xs text-slate-500">{dateTime(h.created_at)}</td>
                <td className="py-2 pr-3 text-xs text-slate-500">
                  {h.actor_id ? h.actor_id.slice(0, 8) : 'system'}
                  {h.actor_id === session?.user.id ? ' (you)' : ''}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {isSuperAdmin(role) ? (
        <>
          <Card
            title="Staff accounts"
            hint="Role assignment is super-admin only: a manager must not be able to mint a super admin. Suspension takes effect immediately, everywhere."
          >
            <ErrorNote error={staffError} />
            {staff.length === 0 ? (
              <Empty>No staff accounts found.</Empty>
            ) : (
              <Table head={['Staff', 'Role', 'Status', 'Verified students', 'Active loans', 'Outstanding', '']}>
                {staff.map((p) => (
                  <tr key={p.id} className="border-b last:border-0">
                    <td className="py-2 pr-3 text-xs">{p.email}</td>
                    <td className="py-2 pr-3">
                      <select
                        className="input py-1 text-xs"
                        value={p.role}
                        disabled={busyId === p.id}
                        onChange={(e) => void changeRole(p, e.target.value)}
                      >
                        {STAFF_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {ROLE_LABELS[r]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 pr-3">
                      <Badge tone={STATUS_TONE[p.status]}>{p.status}</Badge>
                    </td>
                    <td className="py-2 pr-3 text-xs">{p.verified}</td>
                    <td className="py-2 pr-3 text-xs">{p.active_loans}</td>
                    <td className="py-2 pr-3 text-xs">{Number(p.outstanding).toLocaleString('en-TZ')}</td>
                    <td className="py-2 pr-3">
                      {p.id === session?.user.id ? (
                        <span className="text-xs text-slate-400">You</span>
                      ) : p.status === 'ACTIVE' ? (
                        <button
                          className="btn border border-red-300 px-2 py-1 text-xs text-red-700"
                          disabled={busyId === p.id}
                          onClick={() => void changeStatus(p, 'SUSPENDED')}
                        >
                          Suspend
                        </button>
                      ) : (
                        <button
                          className="btn-outline px-2 py-1 text-xs"
                          disabled={busyId === p.id}
                          onClick={() => void changeStatus(p, 'ACTIVE')}
                        >
                          Reactivate
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>

          <Card
            title="Find an account"
            hint="By email address or student registration number. Useful for finding the account behind a repayment reference or a printed application."
          >
            <div className="flex flex-wrap gap-2">
              <input
                className="input flex-1"
                placeholder="Email or registration number"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <button className="btn-blue" disabled={searching} onClick={() => void findUser()}>
                {searching ? 'Searching…' : 'Search'}
              </button>
            </div>
            {people.length > 0 && (
              <Table head={['Name', 'Email', 'University', 'Role', 'Status', '']}>
                {people.map((p) => (
                  <tr key={p.id} className="border-b last:border-0">
                    <td className="py-2 pr-3">{p.full_name ?? '—'}</td>
                    <td className="py-2 pr-3 text-xs">{p.email}</td>
                    <td className="py-2 pr-3">{universityName(p.university)}</td>
                    <td className="py-2 pr-3">{p.role}</td>
                    <td className="py-2 pr-3">
                      <Badge tone={STATUS_TONE[p.status]}>{p.status}</Badge>
                    </td>
                    {/* The same suspend/reactivate the staff table offers. This search exists to
                        find "the account behind a repayment reference" — and until now it showed
                        you that account and then sent you to the other card to act on it, which
                        only lists staff, so a student account could be found and never changed
                        from here at all. */}
                    <td className="py-2 pr-3">
                      {p.id === session?.user.id ? (
                        <span className="text-xs text-slate-400">You</span>
                      ) : p.status === 'ACTIVE' ? (
                        <button
                          className="btn border border-red-300 px-2 py-1 text-xs text-red-700"
                          disabled={busyId === p.id}
                          onClick={() => void changeStatus(p, 'SUSPENDED')}
                        >
                          Suspend
                        </button>
                      ) : (
                        <button
                          className="btn-outline px-2 py-1 text-xs"
                          disabled={busyId === p.id}
                          onClick={() => void changeStatus(p, 'ACTIVE')}
                        >
                          Reactivate
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </>
      ) : (
        <p className="text-xs text-slate-400">
          Staff accounts are administered by a super admin. Ask one to grant or revoke a role.
        </p>
      )}
    </div>
  )
}