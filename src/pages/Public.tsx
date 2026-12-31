import { useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { site } from '../config/site'
import { usePublicContact } from '../lib/publicSettings'
import { isEmail, isPhone } from '../lib/validate'

const Sec = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="mx-auto max-w-6xl px-4 py-14 md:py-16">
    <h2 className="text-2xl font-bold tracking-tight text-navy sm:text-3xl">{title}</h2>
    {/* One champagne-gold rule under every section heading: the luxury accent, at a size that
        never competes with the heading it belongs to. */}
    <span
      aria-hidden="true"
      className="mt-3 mb-7 block h-0.5 w-12 rounded-full bg-gradient-to-r from-gold-500 to-gold-300"
    />
    {children}
  </section>
)

/**
 * "Why choose us", written as four claims a reader can check against the product rather than
 * four adjectives. Each line maps to something the system demonstrably does.
 */
const FEATURES: [string, string][] = [
  [
    'Apply from your phone',
    'Register once and complete a six-step application online. You can stop and come back — nothing is sent until you submit.',
  ],
  [
    'Verified, not self-declared',
    'RUCU students are matched against the university register, so the name, programme and registration number on your file are the register’s own.',
  ],
  [
    'Terms shown before you accept',
    'Amount, repayment period and every installment date are displayed before you accept, and again on your loan page afterwards.',
  ],
  [
    'Trackable with your number',
    'Each application gets a number such as OGS-2026-000184 that you can follow from your account or from the public tracking page.',
  ],
]

/**
 * The public description of the process. It must match what the wizard actually asks for, because
 * this is what a student reads before deciding to spend twenty minutes on the form. It used to say
 * "Register, Verify, Apply, Track", which promised a separate verification upload that is now step 1
 * of the application itself — and a student who read it would have gone looking for a page that no
 * longer exists.
 *
 * Step 01 says plainly that there is no email confirmation step, because a student who expects one
 * will otherwise sit and wait for an email that is never coming. Step 02 explains who corrects a
 * read-only field, because "you cannot edit this" without a route to a fix reads as a dead end.
 */
const STEPS: [string, string, string][] = [
  [
    '01',
    'Create an account',
    'Register once with your name, phone number and a 4-digit PIN. There is no email address to give and no confirmation email or SMS to wait for — sign in straight away, and we confirm your details when we review the application.',
  ],
  [
    '02',
    'Find your student record',
    'Enter your registration number and last name. RUCU students are matched against the register and their name, programme and year come back read-only. Students of Mkwawa University College and Iringa University enter their own details, which staff confirm. If a read-only detail is wrong, staff correct it for you — you cannot edit it yourself, by design.',
  ],
  [
    '03',
    'Apply',
    'A six-step form: your record, your contact details, the loan you need, a guarantor, your documents, and a final review. You can stop and come back — nothing reaches Ogeseous Microfinance Co. Ltd until you submit.',
  ],
  [
    '04',
    'Track',
    'You are given an application number such as OGS-2026-000184. Follow it from your account, or from the public tracking page with that number and your phone number. The public page shows status only — never your name, amount or documents — and repeated attempts are rate-limited.',
  ],
]

export function Home() {
  return (
    <>
      {/* --------------------------------------------------------------------------------
          Hero. The civic-blue banner carries the headline, and the right column is a glass
          portal preview instead of a poster graphic: the product, at a glance, with a sample
          application number a student will recognise from their own receipt.
          -------------------------------------------------------------------------------- */}
      <section className="relative overflow-hidden bg-gradient-to-br from-navy-900 via-brand-700 to-brand text-white">
        {/* Two soft light shapes give the banner depth without an image asset, and without
            competing with the headline for attention. Hidden on small screens where the copy
            already fills the width — and where a 400px blur costs paint time for nothing. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 hidden h-96 w-96 rounded-full bg-white/10 blur-2xl md:block"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-32 left-1/4 hidden h-80 w-80 rounded-full bg-gold-500/25 blur-3xl md:block"
        />

        <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 md:grid-cols-2 md:py-20">
          <div>
            <p className="flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.18em] text-gold-300">
              <span aria-hidden="true" className="h-px w-8 bg-gold-500" />
              {site.tagline}
            </p>

            {/* White on the dark end of the banner: 11.9:1. The gradient never gets lighter than
                #0072bb, where white still holds 5.10:1. */}
            <h1 className="mt-4 text-4xl font-extrabold leading-[1.06] tracking-tight text-white md:text-5xl">
              Student Loans for a Brighter Future
            </h1>

            {/* brand-50 (#eaf4fb), not white/90: the alpha blend drops below 4.5:1 over the
                lightest part of the gradient, the solid token does not. */}
            <p className="mt-4 max-w-lg text-base leading-relaxed text-brand-50">
              Ogeseous Microfinance Co. Ltd provides student-focused financial support designed to
              help eligible university students pursue their education.
            </p>

            <div className="mt-7 flex flex-wrap gap-3">
              <Link to="/register" className="btn-gold">
                Apply for a Loan
              </Link>
              <Link to="/how-it-works" className="btn-ghost-light">
                How it works
              </Link>
            </div>

            {/* One clean line. `overflow-x-auto` keeps the three pills together on a 320px
                screen instead of letting them rag into three rows. */}
            <ul className="mt-7 flex gap-x-6 overflow-x-auto whitespace-nowrap text-sm text-brand-50">
              {['No collateral', 'Published repayment schedule', 'Track it with your number'].map(
                (t) => (
                  <li key={t} className="flex shrink-0 items-center gap-2">
                    <span aria-hidden="true" className="text-gold-300">
                      ✓
                    </span>
                    <span>{t}</span>
                  </li>
                ),
              )}
            </ul>

            <p className="mt-5 text-xs leading-relaxed text-brand-50">
              Applying is not approval — a member of staff reviews every application.
            </p>
          </div>

          {/* Glass portal preview. Sample data, labelled as such, so nothing here can be
              mistaken for a real student's file. */}
          <div className="card-glass text-navy">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-500">
                  Loan status · portal preview
                </p>
                <p className="mt-1 truncate font-mono text-lg font-bold tracking-tight text-navy">
                  OGS-2026-000184
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-700 ring-1 ring-brand/25">
                Under review
              </span>
            </div>

            <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              <div className="col-span-2">
                <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                  Student record · read-only
                </dt>
                <dd className="mt-1 flex items-center gap-1.5 font-semibold text-navy">
                  <span aria-hidden="true" className="text-accent-600">
                    ✓
                  </span>
                  Ruaha Catholic University (RUCU)
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                  Registration no.
                </dt>
                <dd className="mt-1 font-mono font-medium text-navy">RU/BAFIT/2024/007</dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                  Documents
                </dt>
                <dd className="mt-1 font-medium text-navy">2 of 3 received</dd>
              </div>
            </dl>

            <div className="mt-4 border-t border-slate-200 pt-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-500">Submitted 14 Jan 2026 · under review</span>
                <span className="font-semibold text-brand-700">Step 6 of 6</span>
              </div>
              <div
                className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200"
                role="img"
                aria-label="Application progress: step 6 of 6"
              >
                <div className="h-full w-full rounded-full bg-gradient-to-r from-brand-700 to-brand-500" />
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-slate-500">
                Sample preview — no real student data is shown.
              </p>
              <Link
                to="/track"
                className="text-xs font-semibold text-brand-700 underline underline-offset-2 hover:text-navy"
              >
                Track an application →
              </Link>
            </div>
          </div>
        </div>
      </section>

      <div id="why">
        <Sec title="Why Choose Ogeseous Microfinance Co. Ltd">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {FEATURES.map(([t, d]) => (
              <div
                className="card relative overflow-hidden transition duration-200 hover:-translate-y-0.5 hover:shadow-lift"
                key={t}
              >
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-brand to-gold-500"
                />
                <h3 className="mt-1 font-semibold text-navy">{t}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{d}</p>
              </div>
            ))}
          </div>
        </Sec>
      </div>

      {/* --------------------------------------------------------------------------------
          Trust strip. Monochrome on purpose: three institutions, one weight, no logos to go
          stale — the codes the students already know do the identifying. The disclaimer sits
          beside it rather than underneath, so the eligibility condition and the names it
          qualifies are read together.
          -------------------------------------------------------------------------------- */}
      <div className="border-y border-line bg-white">
        <section className="mx-auto max-w-6xl px-4 py-12">
          <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
            <div className="max-w-xl">
              <h2 className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">
                Supported universities
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-slate-600">
                <span className="font-semibold text-navy">Eligibility:</span> you must be a
                confirmed student of one of the institutions below and meet Ogeseous Microfinance
                Co. Ltd requirements. Applying is not approval — a member of staff reviews every
                application.
              </p>
            </div>
            <ul className="flex flex-wrap items-center gap-3">
              {site.universities.map((u) => (
                <li
                  key={u.code}
                  className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5"
                >
                  <span className="text-sm font-extrabold tracking-[0.1em] text-slate-700">
                    {u.code}
                  </span>
                  <span aria-hidden="true" className="h-6 w-px bg-slate-300" />
                  <span className="text-xs text-slate-500">{u.name}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>

      {/* --------------------------------------------------------------------------------
          01–04 timeline. One connecting rule behind the numerals on wide screens; below that
          it degrades to four stacked steps, because a horizontal line that runs off the edge
          of a phone is noise, not structure.
          -------------------------------------------------------------------------------- */}
      <div className="border-b border-line bg-white">
        <Sec title="How It Works">
          <ol className="relative grid gap-7 sm:grid-cols-2 lg:grid-cols-4">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-[18px] hidden h-px bg-gradient-to-r from-gold-300 via-line to-line lg:block"
            />
            {STEPS.map(([n, t, d]) => (
              <li className="relative" key={n}>
                <span className="relative z-10 inline-grid h-9 min-w-9 place-items-center rounded-lg bg-navy px-2 text-sm font-bold tabular-nums text-white ring-4 ring-gold-100">
                  {n}
                </span>
                <h3 className="mt-3 font-semibold text-navy">{t}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{d}</p>
              </li>
            ))}
          </ol>
        </Sec>
      </div>
    </>
  )
}

/**
 * Was `<Sec title="How It Works">…<Home /></Sec>`, which rendered the entire homepage — hero
 * banner and all — underneath its own heading.
 */
export function HowItWorks() {
  return (
    <Sec title="How It Works">
      <p className="mb-6 max-w-3xl text-slate-600">
        Four steps. Nothing here guarantees a loan — an application is always reviewed by a person,
        and a decision is recorded with a reason.
      </p>
      <ol className="grid gap-4 md:grid-cols-2">
        {STEPS.map(([n, t, d]) => (
          <li className="card transition duration-200 hover:-translate-y-0.5 hover:shadow-lift" key={n}>
            <span className="inline-grid h-9 min-w-9 place-items-center rounded-lg bg-navy px-2 text-sm font-bold tabular-nums text-white ring-4 ring-gold-100">
              {n}
            </span>
            <h3 className="mt-3 font-semibold text-navy">{t}</h3>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{d}</p>
          </li>
        ))}
      </ol>

      <div className="card mt-6">
        <h3 className="font-semibold text-navy">After your loan is disbursed</h3>
        <p className="mt-2 text-sm text-slate-600">
          Your loan is divided into monthly installments from the agreed term, each with its own due
          date. Sign in to see the schedule, what you have paid and what is still outstanding.
          Payments are applied to the oldest unpaid installment first. If you fall behind, contact
          Ogeseous Microfinance Co. Ltd before a payment is missed — your loan page shows exactly where you stand.
        </p>
      </div>
    </Sec>
  )
}

/**
 * Renders an empty contact field as an explicit gap rather than as a plausible-looking blank.
 * These are read from app_settings (Module 5), so a manager can fill them in at /admin/settings
 * without a redeploy — and until they do, the page still says so rather than implying an address
 * exists.
 */
const Info = () => {
  const contact = usePublicContact()
  const rows: [string, string][] = [
    ['Phone', contact.phone],
    ['Email', contact.email],
    ['Address', contact.address],
    ['Working hours', contact.hours],
  ]
  const missing = rows.filter(([, v]) => !v)

  return (
    <div className="mt-2">
      <dl className="grid gap-1 text-sm">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt className="inline font-medium">{k}: </dt>
            <dd className="inline text-slate-600">{v || <span className="italic text-amber-700">not yet published</span>}</dd>
          </div>
        ))}
      </dl>
      {missing.length > 0 && (
        <p className="mt-3 rounded-lg border border-gold-500/40 bg-gold-100 p-3 text-xs leading-relaxed text-navy">
          These details have not been published yet, so nothing is shown here rather than an address
          that might not reach us. They are confirmed with the office and then appear on this page
          without a redeploy.
        </p>
      )}
    </div>
  )
}

export function About() {
  const points: [string, string][] = [
    ['Our purpose', 'To provide student-focused financial support for eligible university students.'],
    [
      'Who we serve',
      'Students of Ruaha Catholic University, Mkwawa University College and Iringa University, subject to confirmation of student status.',
    ],
    ['Our process', 'Register once, then apply in six steps and track your application from your account or from the public tracking page.'],
    [
      'How we check identity',
      'RUCU students are matched against the university student register. Students at the other supported universities are checked by staff against the documents they upload.',
    ],
    [
      'What we never do',
      'We never allow a student to edit a name, university or registration number that came from the register, we never treat a completed form as a submitted application, and we never approve an application automatically.',
    ],
  ]

  return (
    <Sec title="About Ogeseous Microfinance Co. Ltd">
      <div className="space-y-4">
        {points.map(([t, d]) => (
          <div className="card" key={t}>
            <h3 className="font-semibold text-navy">{t}</h3>
            <p className="mt-1 text-slate-600">{d}</p>
          </div>
        ))}
        <div className="card">
          <h3 className="font-semibold text-navy">Contact information</h3>
          <Info />
        </div>
      </div>
    </Sec>
  )
}

export function Contact() {
  const [f, setF] = useState({ name: '', email: '', phone: '', subject: '', message: '' })
  const [err, setErr] = useState<Record<string, string>>({})
  const [sent, setSent] = useState(false)
  const contact = usePublicContact()

  /**
   * Opens the visitor's own mail client with the message pre-filled.
   *
   * The previous version validated the fields and then reported that sending was not configured.
   * That is honest but leaves a dead end; with a published address, a mailto link actually
   * delivers the enquiry. Nothing is invented — if no address is configured anywhere, the honest
   * notice is shown instead of a link to nowhere.
   */
  const canSend = Boolean(contact.email)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const next: Record<string, string> = {}
    if (f.name.trim().length < 2) next.name = 'Enter your full name'
    if (!isEmail(f.email)) next.email = 'Enter a valid email address'
    if (f.phone && !isPhone(f.phone)) next.phone = 'Enter a valid phone number'
    if (f.subject.trim().length < 3) next.subject = 'Enter a subject'
    if (f.message.trim().length < 10) next.message = 'Message must be at least 10 characters'
    setErr(next)
    if (Object.keys(next).length > 0) return

    if (!canSend) {
      setSent(true)
      return
    }

    const body = [
      `Name: ${f.name.trim()}`,
      `Email: ${f.email.trim()}`,
      f.phone.trim() ? `Phone: ${f.phone.trim()}` : '',
      '',
      f.message.trim(),
    ]
      .filter(Boolean)
      .join('\n')

    window.location.href = `mailto:${contact.email}?subject=${encodeURIComponent(
      `[Ogeseous Microfinance Co. Ltd website] ${f.subject.trim()}`,
    )}&body=${encodeURIComponent(body)}`
    setSent(true)
  }

  const field = (k: keyof typeof f, label: string, area = false) => (
    <label className="block text-sm font-medium">
      {label}
      {area ? (
        <textarea
          rows={5}
          className="input mt-1"
          value={f[k]}
          onChange={(e) => setF({ ...f, [k]: e.target.value })}
        />
      ) : (
        <input
          className="input mt-1"
          value={f[k]}
          onChange={(e) => setF({ ...f, [k]: e.target.value })}
        />
      )}
      {err[k] && (
        <span role="alert" className="text-xs text-red-600">
          {err[k]}
        </span>
      )}
    </label>
  )

  return (
    <Sec title="Contact Us">
      <div className="grid gap-6 md:grid-cols-2">
        <div className="card">
          <h3 className="font-semibold text-navy">Our details</h3>
          <Info />
        </div>
        <form onSubmit={submit} className="card space-y-3" noValidate>
          {field('name', 'Full Name')}
          {field('email', 'Email')}
          {field('phone', 'Phone')}
          {field('subject', 'Subject')}
          {field('message', 'Message', true)}
          <button className="btn-blue w-full">{canSend ? 'Send message' : 'Check message'}</button>
          {sent && (
            <p
              role="status"
              className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800"
            >
              {canSend
                ? 'Your mail application should now be open with the message filled in. It only reaches Ogeseous Microfinance Co. Ltd if you press send there.'
                : 'Your details are valid, but Ogeseous Microfinance Co. Ltd has not published an email address yet, so there is nowhere for this message to go. No message was delivered.'}
            </p>
          )}
        </form>
      </div>
    </Sec>
  )
}

/**
 * NOT a legal document, and it does not pretend to be one.
 *
 * Writing a privacy policy or terms of business from a codebase would be inventing legal text, so
 * this page states plainly that the official wording is still required, and lists what the system
 * demonstrably does — every line below corresponds to code, not to a policy intention. That gives
 * Ogeseous Microfinance Co. Ltd a starting draft to have reviewed rather than an empty page, and nothing misleading in
 * the meantime.
 */
export function Legal({ title }: { title: string }) {
  const isPrivacy = title.toLowerCase().includes('privacy')

  const facts: [string, string][] = isPrivacy
    ? [
        ['What is collected', 'Your account identifier — a phone number for students, an email address for staff — and the password hash that signs you in (both held by Supabase Auth, not by this application), your name, phone number and address, your education level and NIDA number, the guarantor details you enter on the application form, and the application documents you upload.'],
        ['Who can read your documents', 'You, and Ogeseous Microfinance Co. Ltd staff reviewing your application. Other students cannot, and neither can the public. The documents sit in a private storage bucket and are opened through links that expire after a minute — there is no permanent link to any of them.'],
        ['What is public', 'Nothing about your application is public by itself. Two things can be looked up without signing in: the /verify page, which needs the application number and the verification code on your printed copy; and the /track page, which needs the application number together with the phone number on your account. The tracking page shows a status, two dates, your initials and how many documents are still outstanding. It does not show the amount, your name, your registration number or your documents.'],
        ['What staff can change', 'Your verified name, university, registration number and Form Four index number, and your application status. You cannot change the identity fields yourself — that is deliberate, so that what appears on your application is what the register holds.'],
        ['How long records are kept', 'Loan records are retained as the institution\'s financial records. Application documents can be replaced where permitted; account closure requests are reviewed by management.'],
        ['Deleting your account', 'Students cannot delete their own accounts. Contact Ogeseous Microfinance Co. Ltd management to request account closure. Only authorized management may process a request, subject to financial record retention requirements.'],
        ['Every staff action is logged', 'Approvals, rejections, disbursements, repayments, reversals, role changes and account suspensions are written to an audit log with the acting staff member and the time.'],
      ]
    : [
        ['Who may apply', 'Students of Ruaha Catholic University, Mkwawa University College or Iringa University. RUCU students are matched against the student register; students of the other two are confirmed by staff from their documents during review.'],
        ['Approval is not automatic', 'Every application is reviewed by a person. Being a student does not entitle you to a loan, and nothing on the form is approved automatically.'],
        ['Nothing is submitted until you say so', 'What you type is saved as you go, but a draft is invisible to Ogeseous Microfinance Co. Ltd and cannot be reviewed. Review begins only when you submit on the last step, after confirming the information is true and correct.'],
        ['Amount and term', 'The permitted amount and the repayment periods are set by Ogeseous Microfinance Co. Ltd and displayed on the application form before you submit.'],
        ['Repayment', 'Your loan is divided into monthly installments from the agreed term, each with its own due date. Payments are applied to the oldest unpaid installment first.'],
        ['Interest', 'Whether interest is charged, at what rate and on which convention, is stated to you before you submit. If no rate is shown on your application, none is being charged.'],
        ['If you fall behind', 'Contact Ogeseous Microfinance Co. Ltd. A missed installment does not by itself cancel the loan, and agreeing a way forward is better than letting it sit.'],
        ['Corrections', 'A mistaken payment is reversed by a manager with a stated reason; the original entry is kept and shown as reversed. It is never deleted.'],
      ]

  return (
    <Sec title={title}>
      <div className="card border-amber-200 bg-amber-50">
        <p className="text-sm text-amber-900">
          <b>This is a draft summary, not the official document.</b> The {title.toLowerCase()} must be
          written and approved by Ogeseous Microfinance Co. Ltd, and — in Tanzania — reviewed against the
          applicable data protection and financial regulations. What follows describes what this
          system actually does, so that Ogeseous Microfinance Co. Ltd has something concrete to review. It has no legal
          standing and should not be relied on.
        </p>
      </div>

      <div className="mt-6 space-y-3">
        {facts.map(([t, d]) => (
          <div className="card" key={t}>
            <h3 className="font-semibold text-navy">{t}</h3>
            <p className="mt-1 text-sm text-slate-600">{d}</p>
          </div>
        ))}
      </div>

      <p className="mt-6 text-sm text-slate-600">
        <Link className="text-brand underline" to="/contact">
          Contact Ogeseous Microfinance Co. Ltd
        </Link>{' '}
        with any question about your account or your data.
      </p>
    </Sec>
  )
}