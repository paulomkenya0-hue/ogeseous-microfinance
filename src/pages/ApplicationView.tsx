import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import QRCode from 'qrcode'
import { supabase } from '../lib/supabase'
import { useAuth } from '../auth/AuthContext'
import { describeError, rpc, tzs } from '../lib/api'
import { Badge, Card, dateTime, ErrorNote, LoadingBlock, Money, PageHeader, Row, STATUS_TONE } from '../components/ui'
import { universityName, site } from '../config/site'
import { openDocument } from '../lib/storage'
import {
  APP_DOC_LABELS,
  EDUCATION_LABELS,
  STATUS_LABEL,
  TERMS_STATUS_LABEL,
  monthsLabel,
  purposeText,
  statusExplain,
  statusLabel,
  type AppDocType,
} from '../lib/application'
import { verificationState } from '../lib/workflow'

type App = {
  id: string
  application_number: string | null
  verification_token: string | null
  amount: number | null
  purpose: string | null
  purpose_other: string | null
  repayment_period_months: number | null
  status: string
  submitted_at: string | null
  updated_at: string
  review_notes: string | null
  action_required_note: string | null
  monthly_income: number | null
  income_source: string | null
  monthly_expenses: number | null
  has_financial_support: boolean | null
  support_amount: number | null
  support_source: string | null
  // Identity, added by migration 037. NULL on every application submitted before it.
  education_level: string | null
  nida_number: string | null
  guarantor_full_name: string | null
  guarantor_relationship: string | null
  guarantor_phone: string | null
  guarantor_national_id: string | null
  guarantor_address: string | null
  guarantor_registration_number: string | null
  programme: string | null
  year_of_study: string | null
  verification_method: string | null
  // Migration 042. NULL on every application submitted before it, and never an error: the
  // reader falls back to the profile's own status, exactly as the database does.
  student_verification_status: string | null
}
type Profile = {
  full_name: string
  university: string | null
  registration_number: string | null
  phone: string | null
  address: string | null
  // The student's own account status. Readable by the student, and what tells this page whether
  // the RUCU register matched them or a manager still has to look.
  verification_status: string | null
}
type DocRow = { doc_type: string; storage_path: string; uploaded_at: string }
type HistoryRow = {
  from_status: string | null
  to_status: string
  note: string | null
  actor_name: string | null
  actor_role: string | null
  created_at: string
}
type Terms = {
  terms_id: string
  tranche_no: number
  status: string
  principal_amount: number
  annual_rate: number
  monthly_rate?: number | null
  period_months: number
  installment_amount: number
  total_interest: number
  total_repayable: number
  prepared_at: string | null
  approved_at: string | null
  accepted_at: string | null
  manager_comment: string | null
  accountant_comment: string | null
  return_reason: string | null
}

/**
 * The student's view of one application: what it says, where it is, what has happened to it, and
 * what they uploaded.
 *
 * "Last updated" comes from the application row's own updated_at and "what happened" from
 * application_status_history, which a security-definer function writes. Neither is reconstructed in
 * the browser from what it happens to know, because a page that guesses at a status is exactly the
 * page that tells a student their loan was approved when it was not.
 */
export default function ApplicationView() {
  const { session } = useAuth()
  const [app, setApp] = useState<App | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [docs, setDocs] = useState<DocRow[]>([])
  const [history, setHistory] = useState<HistoryRow[]>([])
  const [terms, setTerms] = useState<Terms[]>([])
  const [termsBusy, setTermsBusy] = useState('')
  const [acceptChecked, setAcceptChecked] = useState(false)
  const [declineFor, setDeclineFor] = useState('')
  const [declineReason, setDeclineReason] = useState('')
  const [qr, setQr] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [pdfError, setPdfError] = useState('')
  const [docBusy, setDocBusy] = useState('')
  const [resubmitting, setResubmitting] = useState(false)

  /**
   * The student's verification answer, derived exactly the way the database derives it
   * (migration 042, student_verification_state): a refusal on this application wins, then the
   * profile's own status, then "nobody has looked yet".
   *
   * It exists so the student is told "Awaiting student verification" rather than the generic
   * "with the manager" — the second one reads as if nothing in particular is outstanding, and
   * this is the stage their application is actually sitting on.
   */
  const verificationNow = verificationState({
    applicationVerification: app?.student_verification_status ?? null,
    profileVerified: profile?.verification_status === 'VERIFIED',
  })

  const load = useCallback(async () => {
    if (!session) return
    setLoading(true)
    setError('')
    try {
      const uid = session.user.id
      const [a, p] = await Promise.all([
        supabase
          .from('loan_applications')
          .select('*')
          .eq('user_id', uid)
          .order('created_at', { ascending: false })
          .limit(1),
        supabase
          .from('student_profiles')
          .select('full_name,university,registration_number,phone,address,verification_status')
          .eq('user_id', uid)
          .single(),
      ])
      if (a.error) throw new Error(a.error.message)
      if (p.error) throw new Error(p.error.message)
      const row = ((a.data ?? []) as App[])[0] ?? null
      setApp(row)
      setProfile(p.data as Profile)

      if (row) {
        const [d, h, t] = await Promise.all([
          supabase
            .from('loan_documents')
            .select('doc_type,storage_path,uploaded_at')
            .eq('application_id', row.id),
          // No .catch(() => []) here.
          //
          // That fallback returned an empty array on failure, which is indistinguishable from an
          // application that genuinely has no history — so a permission refusal, an expired session
          // and a missing RPC all rendered as a blank timeline with no message at all. It is the
          // same bug that made the RUCU lookup report "student not found" for every kind of
          // failure. Letting it throw means the real message is shown instead.
          //
          // The application still renders: setApp() has already run above, so the catch falls
          // through to the inline ErrorNote with a retry button rather than to the full-page
          // failure, which is reserved for "no application at all".
          rpc<HistoryRow>('get_application_history', { p_id: row.id }),
          // The safe reader returns only the terms this account is allowed to see: an approved
          // offer, the one they accepted, or a disbursed tranche. Staff comments are not included.
          rpc<Terms>('get_application_terms_v2', { p_application_id: row.id }),
        ])
        if (d.error) throw new Error(d.error.message)
        setDocs((d.data ?? []) as DocRow[])
        setHistory(h)
        setTerms(t)
      } else {
        setDocs([])
        setHistory([])
        setTerms([])
      }
    } catch (e) {
      setError(describeError(e))
    } finally {
      setLoading(false)
    }
  }, [session])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!app?.application_number || !app.verification_token) return
    let active = true

    /**
     * BASE_URL, not window.location.origin.
     *
     * The app is deployed under a sub-path on GitHub Pages (/ogeseous-microfinance/), so an
     * origin-rooted link produced a QR code that resolved to a 404 for anyone who scanned it.
     */
    const url = `${window.location.origin}${import.meta.env.BASE_URL}verify?app=${encodeURIComponent(
      app.application_number,
    )}&token=${encodeURIComponent(app.verification_token)}`

    QRCode.toDataURL(url, { margin: 1, width: 220 })
      .then((data) => active && setQr(data))
      .catch(() => active && setQr(''))

    return () => {
      active = false
    }
  }, [app])

  const viewDoc = async (d: DocRow) => {
    setDocBusy(d.doc_type)
    try {
      await openDocument(d.storage_path)
      setDocBusy('')
    } catch (e) {
      setDocBusy('')
      setPdfError(describeError(e))
    }
  }

  const resubmit = async () => {
    if (!app) return
    setResubmitting(true)
    const { error: e } = await supabase.rpc('resubmit_application', { p_id: app.id })
    setResubmitting(false)
    if (e) return setError(describeError(e))
    await load()
  }

  /**
   * Acceptance is deliberate: the student ticks a box and the RPC insists on p_accept = true. The
   * browser never decides that terms are acceptable — it only sends the student's own decision.
   */
  const acceptTerms = async (t: Terms) => {
    if (!acceptChecked) return
    setTermsBusy(t.terms_id)
    const { error: e } = await supabase.rpc('student_accept_terms', {
      p_terms_id: t.terms_id,
      p_accept: true,
    })
    setTermsBusy('')
    if (e) return setError(describeError(e))
    setAcceptChecked(false)
    setNotice('You accepted these terms. The accountant can now disburse this tranche.')
    await load()
  }

  /** A decline is a counter-offer request, not a rejection of the student. */
  const declineTerms = async (t: Terms) => {
    if (declineReason.trim().length < 3) return
    setTermsBusy(t.terms_id)
    const { error: e } = await supabase.rpc('student_decline_terms', {
      p_terms_id: t.terms_id,
      p_reason: declineReason.trim(),
    })
    setTermsBusy('')
    if (e) return setError(describeError(e))
    setDeclineFor('')
    setDeclineReason('')
    setNotice('Your reason was sent to the accountant. They will prepare revised terms.')
    await load()
  }

  const download = async () => {
    if (!app || !profile) return
    setBusy(true)
    setPdfError('')
    try {
      // Loaded on demand. jsPDF drags in html2canvas and DOMPurify — about 350KB — and importing
      // it at module scope put that cost on every page of the app, for students who never open
      // this one.
      const { jsPDF } = await import('jspdf')
      const doc = new jsPDF()

      const NAVY: [number, number, number] = [11, 42, 91]
      doc.setFontSize(16)
      doc.setTextColor(...NAVY)
      doc.text(site.name, 14, 18)
      doc.setFontSize(10)
      doc.setTextColor(90)
      doc.text(site.tagline, 14, 24)
      doc.setDrawColor(220)
      doc.line(14, 28, 196, 28)
      doc.setFontSize(13)
      doc.setTextColor(20)
      doc.text('Student Loan Application', 14, 38)

      let y = 50
      let section = 0
      const heading = (t: string) => {
        section += 1
        doc.setFontSize(11)
        doc.setTextColor(...NAVY)
        doc.text(`${section}. ${t}`, 14, y)
        y += 8
      }
      const row = (label: string, value: string | null | undefined) => {
        doc.setFontSize(10)
        doc.setTextColor(100)
        doc.text(label, 14, y)
        doc.setTextColor(20)
        // doc.text throws on characters outside the Latin-1 range jsPDF's core fonts support.
        doc.text((value || '—').replace(/[^\x20-\x7E]/g, '?'), 70, y)
        y += 8
      }

      heading('Student details')
      row('Application no.', app.application_number ?? 'Not submitted')
      row('Full name', profile.full_name)
      row('University', universityName(profile.university))
      row('Registration no.', profile.registration_number)
      row('Programme', app.programme)
      row('Year of study', app.year_of_study)
      row(
        'Education level',
        app.education_level
          ? EDUCATION_LABELS[app.education_level] ?? app.education_level
          : 'Not given',
      )
      row('NIDA number', app.nida_number)

      y += 4
      heading('Loan details')
      row('Amount requested', tzs(app.amount))
      row('Purpose', purposeText(app.purpose, app.purpose_other))
      row('Repayment period', app.repayment_period_months ? `${app.repayment_period_months} months` : null)

      // Financial information only when there is some. Migration 037 stopped asking for it, so a
      // new application has nothing here and four rows of dashes would read as an omission rather
      // than as a question that is no longer asked. Applications submitted before it still print
      // every figure they were collected with.
      const hasFinancial =
        app.monthly_income !== null ||
        app.monthly_expenses !== null ||
        !!app.income_source ||
        app.has_financial_support === true
      if (hasFinancial) {
        y += 4
        heading('Financial information')
        row('Monthly income', tzs(app.monthly_income))
        row('Source of income', app.income_source)
        row('Monthly expenses', tzs(app.monthly_expenses))
        row(
          'Financial support',
          app.has_financial_support ? `${tzs(app.support_amount)} from ${app.support_source ?? '—'}` : 'None',
        )
      }

      if (app.guarantor_full_name) {
        y += 4
        heading('Guarantor')
        row('Full name', app.guarantor_full_name)
        row('Relationship', app.guarantor_relationship)
        row('Phone', app.guarantor_phone)
        row('National ID', app.guarantor_national_id)
        // Migration 041 stopped asking for this. A guarantor block that recorded one still shows
        // it on the certificate; one that did not shows nothing rather than an empty row.
        if (app.guarantor_registration_number) row('Registration no.', app.guarantor_registration_number)
      }

      y += 4
      heading('Status')
      row('Status', statusLabel(app.status, verificationNow))
      row('Submitted', app.submitted_at ? new Date(app.submitted_at).toLocaleString() : '—')
      row('Last updated', new Date(app.updated_at).toLocaleString())

      if (qr) {
        doc.addImage(qr, 'PNG', 148, 44, 44, 44)
        doc.setFontSize(7)
        doc.setTextColor(140)
        doc.text('Scan to confirm this', 148, 92)
        doc.text('application is genuine.', 148, 96)
      }

      doc.setFontSize(8)
      doc.setTextColor(140)
      doc.text(`${site.copyright} · ${site.developer}`, 14, 285)
      doc.save(`${app.application_number ?? 'draft'}.pdf`)
    } catch (e) {
      setPdfError(describeError(e))
    } finally {
      setBusy(false)
    }
  }

  if (loading) return <LoadingBlock rows={5} label="Loading the page" />
  if (error && !app) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <Card title="We could not load your application">
          <ErrorNote error={error} onRetry={() => void load()} />
          <Link className="btn-blue" to="/dashboard">
            Back to dashboard
          </Link>
        </Card>
      </div>
    )
  }

  if (!app) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <Card title="No application yet">
          <p className="text-sm text-slate-600">You have not started a loan application.</p>
          <Link className="btn-primary mt-4 inline-block" to="/loan/apply">
            APPLY FOR LOAN
          </Link>
        </Card>
      </div>
    )
  }

  const draft = app.status === 'DRAFT'
  const actionRequired = app.status === 'ACTION_REQUIRED'
  const awaitingTerms = app.status === 'TERMS_APPROVED'
  const pendingOffer = terms.find((t) => t.status === 'APPROVED_TERMS') ?? null

  return (
    <div className="mx-auto max-w-3xl space-y-5 px-4 py-8">
      <PageHeader
        title="Your Loan Application"
        subtitle={
          draft
            ? 'This is a draft. Nothing has been sent to Ogeeseous Microfinance Co. Ltd yet.'
            : 'Everything Ogeeseous Microfinance Co. Ltd currently holds about this application.'
        }
      />

      {error && <ErrorNote error={error} onRetry={() => void load()} />}
      {notice && (
        <div role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">
          {notice}
        </div>
      )}

      {!draft && (
        <div className="card border-green-300 bg-green-50">
          <p className="text-xs uppercase tracking-wide text-green-800">Application number</p>
          <p className="font-mono text-2xl font-bold text-navy">{app.application_number}</p>
          <p className="mt-2 text-sm text-green-900">
            Status:{' '}
            <span className="font-semibold">{statusLabel(app.status, verificationNow)}</span>
          </p>
          <p className="mt-1 text-xs text-green-900">
            Keep this number. Together with the phone number on your account it lets you track this
            application from the{' '}
            <Link className="underline" to="/track">
              public tracking page
            </Link>{' '}
            without signing in.
          </p>
        </div>
      )}

      {actionRequired && (
        <div className="card border-amber-300 bg-amber-50">
          <h2 className="font-semibold text-amber-900">Ogeeseous Microfinance Co. Ltd needs something from you</h2>
          <p className="mt-1 text-sm text-amber-900">{app.action_required_note ?? app.review_notes}</p>
          <button className="btn-primary mt-3" disabled={resubmitting} onClick={() => void resubmit()}>
            {resubmitting ? 'Sending…' : 'I have provided what was asked'}
          </button>
        </div>
      )}

      <Card
        title="Status"
        actions={
          <Badge
            tone={
              app.status === 'PENDING_MANAGER' && verificationNow === 'AWAITING'
                ? 'amber'
                : (STATUS_TONE[app.status] ?? 'slate')
            }
          >
            {statusLabel(app.status, verificationNow)}
          </Badge>
        }
      >
        {statusExplain(app.status, verificationNow) && (
          <p className="text-sm text-slate-600">{statusExplain(app.status, verificationNow)}</p>
        )}
        {/* The verification stage gets its own line whenever it is the thing outstanding, so a
            student is never left guessing whether their file is with the manager for a credit
            decision or simply for the identity check that has to come first. */}
        {app.status === 'PENDING_MANAGER' && (
          <p
            className={`mt-2 rounded-lg p-3 text-sm ${
              verificationNow === 'VERIFIED'
                ? 'bg-green-50 text-green-900'
                : verificationNow === 'REJECTED'
                  ? 'bg-red-50 text-red-800'
                  : 'bg-amber-50 text-amber-900'
            }`}
          >
            {verificationNow === 'VERIFIED'
              ? 'Your identity has been verified. The application is now with the manager for the credit decision.'
              : verificationNow === 'REJECTED'
                ? 'A manager could not verify your identity. See the note below — no further action can be taken until this is resolved.'
                : 'Awaiting student verification: a manager must check your identity and supporting documents before the application can go any further.'}
          </p>
        )}
        <dl className="mt-3">
          <Row label="Submitted">{app.submitted_at ? dateTime(app.submitted_at) : 'Not submitted yet'}</Row>
          <Row label="Last updated">{dateTime(app.updated_at)}</Row>
          {app.review_notes && app.status !== 'ACTION_REQUIRED' && <Row label="Note from the office">{app.review_notes}</Row>}
        </dl>
        {draft && (
          <Link className="btn-primary mt-3 inline-block" to="/loan/apply">
            CONTINUE APPLICATION
          </Link>
        )}
      </Card>

      {awaitingTerms && (
        <Card
          title="Loan terms — your decision"
          hint="These are the exact terms the manager approved. Read them before you accept."
          actions={<Badge tone="amber">Action needed</Badge>}
        >
          {!pendingOffer ? (
            <p className="text-sm text-slate-600">
              Your terms are being finalised. Check this page again shortly — nothing is due from you
              yet.
            </p>
          ) : (
            <>
              <dl>
                <Row label="Tranche">Tranche {pendingOffer.tranche_no}</Row>
                <Row label="Principal borrowed"><Money value={pendingOffer.principal_amount} /></Row>
                <Row label="Interest rate">{pendingOffer.monthly_rate != null ? `${Number(pendingOffer.monthly_rate).toFixed(2)}% per month (flat)` : `${Number(pendingOffer.annual_rate).toFixed(2)}% per year (legacy reducing balance)`}</Row>
                <Row label="Repayment period">{monthsLabel(pendingOffer.period_months)}</Row>
                <Row label="Monthly installment"><Money value={pendingOffer.installment_amount} /></Row>
                <Row label="Total interest"><Money value={pendingOffer.total_interest} /></Row>
                <Row label="Total to repay"><Money value={pendingOffer.total_repayable} /></Row>
                {pendingOffer.approved_at && (
                  <Row label="Approved by the manager on">{dateTime(pendingOffer.approved_at)}</Row>
                )}
              </dl>
              <p className="mt-3 rounded-lg bg-blue-50 p-3 text-xs text-blue-900">
                Interest is calculated on the <strong>reducing balance</strong>: each monthly payment
                pays the interest due on what you still owe, then reduces the principal. Paying early
                therefore reduces the interest you pay. Accepting these terms asks the accountant to
                release this tranche; declining sends them back for a revised offer.
              </p>

              <label className="mt-4 flex items-start gap-2 text-sm text-slate-800">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={acceptChecked}
                  disabled={termsBusy === pendingOffer.terms_id}
                  onChange={(e) => setAcceptChecked(e.target.checked)}
                />
                <span>
                  I have read and I accept these loan terms, including the{' '}
                  <Money value={pendingOffer.total_repayable} /> total repayable over{' '}
                  {monthsLabel(pendingOffer.period_months)}.
                </span>
              </label>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  className="btn-primary"
                  disabled={!acceptChecked || termsBusy === pendingOffer.terms_id}
                  onClick={() => void acceptTerms(pendingOffer)}
                >
                  {termsBusy === pendingOffer.terms_id ? 'Recording…' : 'Accept terms'}
                </button>
                <button
                  className="btn-outline"
                  disabled={termsBusy === pendingOffer.terms_id}
                  onClick={() => {
                    setAcceptChecked(false)
                    setDeclineFor(declineFor ? '' : pendingOffer.terms_id)
                    setDeclineReason('')
                  }}
                >
                  {declineFor ? 'Cancel' : 'Ask for different terms'}
                </button>
              </div>

              {declineFor === pendingOffer.terms_id && (
                <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
                  <label className="block text-sm font-medium text-amber-900" htmlFor="decline-reason">
                    What would you like the accountant to change?
                  </label>
                  <textarea
                    id="decline-reason"
                    className="input mt-1 w-full"
                    rows={3}
                    value={declineReason}
                    onChange={(e) => setDeclineReason(e.target.value)}
                    placeholder="For example: the monthly installment is more than I can afford."
                  />
                  <button
                    className="btn-outline mt-2"
                    disabled={declineReason.trim().length < 3 || termsBusy === pendingOffer.terms_id}
                    onClick={() => void declineTerms(pendingOffer)}
                  >
                    {termsBusy === pendingOffer.terms_id ? 'Sending…' : 'Send request'}
                  </button>
                </div>
              )}
            </>
          )}
        </Card>
      )}

      {terms.length > 0 && !awaitingTerms && (
        <Card
          title="Loan terms"
          hint="The terms approved for each tranche of your loan."
        >
          <ul className="space-y-3">
            {terms.map((t) => (
              <li key={t.terms_id} className="rounded-lg border border-slate-200 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium text-navy">Tranche {t.tranche_no}</p>
                  <Badge tone={STATUS_TONE[t.status] ?? 'slate'}>
                    {TERMS_STATUS_LABEL[t.status] ?? t.status}
                  </Badge>
                </div>
                <dl className="mt-2">
                  <Row label="Principal"><Money value={t.principal_amount} /></Row>
                  <Row label="Interest rate">{t.monthly_rate != null ? `${Number(t.monthly_rate).toFixed(2)}% per month (flat)` : `${Number(t.annual_rate).toFixed(2)}% per year (legacy reducing balance)`}</Row>
                  <Row label="Repayment period">{monthsLabel(t.period_months)}</Row>
                  <Row label="Monthly installment"><Money value={t.installment_amount} /></Row>
                  <Row label="Total to repay"><Money value={t.total_repayable} /></Row>
                  {t.accepted_at && <Row label="Accepted on">{dateTime(t.accepted_at)}</Row>}
                </dl>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card
        title={draft ? 'What you have entered so far' : 'Details you submitted'}
        hint={draft ? 'Not sent to Ogeeseous Microfinance Co. Ltd. Edit any of it from the wizard.' : undefined}
      >
        <dl>
          <Row label="Full name">{profile?.full_name ?? '—'}</Row>
          <Row label="University">{universityName(profile?.university)}</Row>
          <Row label="Registration number">{profile?.registration_number ?? '—'}</Row>
          <Row label="Programme">{app.programme ?? '—'}</Row>
          <Row label="Year of study">{app.year_of_study ?? '—'}</Row>
          <Row label="Education level">
            {app.education_level
              ? EDUCATION_LABELS[app.education_level] ?? app.education_level
              : <span className="text-slate-400">Not given</span>}
          </Row>
          <Row label="NIDA number">
            {app.nida_number ? (
              <span className="font-mono">
                {app.nida_number.replace(/(\d{8})(\d{5})(\d{5})(\d{2})/, '$1-$2-$3-$4')}
              </span>
            ) : (
              <span className="text-slate-400">Not given</span>
            )}
          </Row>
          <Row label="Phone">{profile?.phone ?? '—'}</Row>
          <Row label="Address">{profile?.address ?? '—'}</Row>
          <Row label="Amount requested"><Money value={app.amount} /></Row>
          <Row label="Purpose">{purposeText(app.purpose, app.purpose_other)}</Row>
          <Row label="Repayment period">{app.repayment_period_months ? `${app.repayment_period_months} months` : '—'}</Row>
          {/* Financial rows only when the application actually carries figures. Migration 037
              stopped asking, so a new application has nothing to show here and four dashes would
              read as data we failed to collect rather than as a question we no longer ask. */}
          {(app.monthly_income !== null ||
            app.monthly_expenses !== null ||
            !!app.income_source ||
            app.has_financial_support === true) && (
            <>
              <Row label="Monthly income"><Money value={app.monthly_income} /></Row>
              <Row label="Source of income">{app.income_source ?? '—'}</Row>
              <Row label="Monthly expenses"><Money value={app.monthly_expenses} /></Row>
              <Row label="Financial support">
                {app.has_financial_support ? `${tzs(app.support_amount)} from ${app.support_source ?? '—'}` : 'None'}
              </Row>
            </>
          )}
          <Row label="Guarantor">
            {app.guarantor_full_name ? (
              <>
                {app.guarantor_full_name} ({app.guarantor_relationship}) · {app.guarantor_phone} · ID{' '}
                {app.guarantor_national_id}
                {app.guarantor_registration_number && <> · Reg {app.guarantor_registration_number}</>}
              </>
            ) : (
              'None'
            )}
          </Row>
        </dl>
      </Card>

      <Card title="Documents you uploaded">
        {docs.length === 0 ? (
          <p className="text-sm text-slate-600">No documents are attached to this application.</p>
        ) : (
          <ul className="space-y-2">
            {docs.map((d) => (
              <li key={d.doc_type} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span>
                  {APP_DOC_LABELS[d.doc_type as AppDocType] ?? d.doc_type}{' '}
                  <span className="text-xs text-slate-500">uploaded {dateTime(d.uploaded_at)}</span>
                </span>
                <button
                  className="btn-outline px-2 py-1 text-xs"
                  disabled={docBusy === d.doc_type}
                  onClick={() => void viewDoc(d)}
                >
                  {docBusy === d.doc_type ? 'Opening…' : 'View'}
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-slate-500">
          Each View creates a link that expires after a minute. There is no permanent link to your
          documents anywhere in this system.
        </p>
      </Card>

      <Card title="History" hint="Every change of status, and who made it.">
        {history.length === 0 ? (
          <p className="text-sm text-slate-600">Nothing has happened to this application yet.</p>
        ) : (
          <ol className="space-y-3">
            {history.map((h, i) => (
              <li key={i} className="border-l-2 border-slate-200 pl-3 text-sm">
                <p className="font-medium text-navy">
                  {h.from_status ? `${STATUS_LABEL[h.from_status] ?? h.from_status} → ` : ''}
                  {STATUS_LABEL[h.to_status] ?? h.to_status}
                </p>
                <p className="text-xs text-slate-500">
                  {dateTime(h.created_at)}
                  {h.actor_role === 'STUDENT' ? ' · by you' : h.actor_name ? ` · by ${h.actor_name}` : ''}
                </p>
                {h.note && <p className="mt-1 text-slate-600">{h.note}</p>}
              </li>
            ))}
          </ol>
        )}
      </Card>

      <div className="card">
        {qr ? (
          <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
            <img
              src={qr}
              alt="QR code that verifies this application"
              className="h-[150px] w-[150px] rounded-lg border"
            />
            <div>
              <p className="text-sm text-slate-600">
                Anyone who scans this, or opens the public tracking page with your application number
                and phone number, can confirm that this application is genuine — without seeing your
                documents, your full name or your registration number.
              </p>
              <button
                className="btn-blue mt-3"
                disabled={busy || draft}
                onClick={() => void download()}
              >
                {draft ? 'Submit your application first' : busy ? 'Preparing PDF…' : 'Download application PDF'}
              </button>
            </div>
          </div>
        ) : (
          <div>
            <p className="text-sm text-slate-600">
              {draft
                ? 'Your QR code and PDF appear once the application has been submitted.'
                : 'The QR code could not be generated on this device. The PDF still works.'}
            </p>
            <button className="btn-blue mt-3" disabled={busy || draft} onClick={() => void download()}>
              {draft ? 'Submit your application first' : busy ? 'Preparing PDF…' : 'Download application PDF'}
            </button>
          </div>
        )}
        {pdfError && (
          <p role="alert" className="mt-3 text-sm text-red-600">
            {pdfError}
          </p>
        )}
      </div>
    </div>
  )
}