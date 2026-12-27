import type { ReactNode } from 'react'
import { tzs } from '../lib/api'

export const Card = ({
  title,
  hint,
  actions,
  className = '',
  children,
}: {
  title?: string
  hint?: ReactNode
  actions?: ReactNode
  className?: string
  children: ReactNode
}) => (
  <section className={`card ${className}`}>
    {title && (
      <header className="mb-4 flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold tracking-tight text-navy">{title}</h2>
          {hint && <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{hint}</p>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </header>
    )}
    {children}
  </section>
)

/**
 * The heading every page opens with.
 *
 * A title, one sentence saying what the page is for, and the actions that belong to the whole
 * page rather than to any one card. Giving every screen the same opening means a reader always
 * knows where they are before they start reading rows, which matters most on the pages where a
 * wrong read costs money.
 */
export const PageHeader = ({
  title,
  subtitle,
  actions,
}: {
  title: string
  subtitle?: ReactNode
  actions?: ReactNode
}) => (
  <header className="mb-5 flex flex-wrap items-end justify-between gap-3 border-b border-slate-200 pb-4">
    <div className="min-w-0">
      <h1 className="text-xl font-bold tracking-tight text-navy sm:text-2xl">{title}</h1>
      {subtitle && <p className="mt-1 max-w-2xl text-sm leading-relaxed text-slate-600">{subtitle}</p>}
    </div>
    {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
  </header>
)

/**
 * Errors are shown, not swallowed. A blank table is indistinguishable from an empty one, and in
 * this system that difference is a collections officer believing the portfolio is clear.
 */
export const ErrorNote = ({ error, onRetry }: { error: string; onRetry?: () => void }) =>
  error ? (
    <div
      role="alert"
      className="mb-3 flex items-start justify-between gap-3 rounded-lg bg-red-50 p-3 text-sm text-red-800"
    >
      <span>{error}</span>
      {onRetry && (
        <button className="btn-outline shrink-0 px-2 py-1 text-xs" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  ) : null

export const Empty = ({ children }: { children: ReactNode }) => (
  <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-sm text-slate-600">
    {children}
  </p>
)

/**
 * What a table looks like while it is being fetched.
 *
 * A spinner says "something is happening"; a skeleton says "this is where the rows will be",
 * which is the more useful answer — the reader's eye stays where the content is going to appear
 * and the page does not jump when it arrives. The label stays in an aria-live region so a screen
 * reader is told the same thing the skeleton shows.
 */
export const LoadingBlock = ({ rows = 4, label = 'Loading' }: { rows?: number; label?: string }) => (
  <div className="space-y-2" role="status" aria-label={label}>
    <span className="sr-only">{label}…</span>
    {Array.from({ length: rows }, (_, i) => (
      <div key={i} className="skeleton h-9" style={{ width: `${100 - (i % 3) * 8}%` }} />
    ))}
  </div>
)

export const TONE = {
  slate: 'bg-slate-100 text-slate-700',
  amber: 'bg-amber-100 text-amber-800',
  green: 'bg-green-100 text-green-800',
  red: 'bg-red-100 text-red-700',
  blue: 'bg-blue-100 text-blue-800',
  navy: 'bg-navy/10 text-navy',
} as const

export type Tone = keyof typeof TONE

export const Badge = ({ tone = 'slate', children }: { tone?: Tone; children: ReactNode }) => (
  <span
    className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium leading-5 ring-1 ring-inset ring-black/5 ${TONE[tone]}`}
  >
    {children}
  </span>
)

export const STATUS_TONE: Record<string, Tone> = {
  NOT_STARTED: 'slate',
  NOT_APPLIED: 'slate',
  DRAFT: 'slate',
  PENDING: 'amber',
  PENDING_VERIFICATION: 'amber',
  SUBMITTED: 'amber',
  UNDER_REVIEW: 'blue',
  PENDING_LOAN_OFFICER: 'amber',
  RETURNED_TO_LOAN_OFFICER: 'amber',
  ACTION_REQUIRED: 'amber',
  PENDING_MANAGER: 'blue',
  PENDING_ACCOUNTANT: 'blue',
  RETURNED_TO_ACCOUNTANT: 'amber',
  PENDING_TERMS_APPROVAL: 'blue',
  TERMS_APPROVED: 'amber',
  TERMS_ACCEPTED: 'green',
  VERIFIED: 'green',
  APPROVED: 'green',
  ACTIVE: 'green',
  PARTIAL: 'amber',
  PAID: 'green',
  COMPLETED: 'navy',
  REJECTED: 'red',
  DEFAULTED: 'red',
  SUSPENDED: 'red',
  REVERSED: 'red',
  VOIDED: 'red',
  PAID_OFF: 'green',
  CLOSED: 'navy',
  DISBURSED: 'navy',
}


/**
 * The wizard's progress indicator.
 *
 * A horizontal strip of numbered steps. Two details that are easy to get wrong and matter:
 *
 *   - `aria-current="step"` on the active step, so a screen reader announces where you are rather
 *     than reading seven items with no relationship between them;
 *   - completed steps are links, not decoration. A student who has finished documents and wants to
 *     check their guarantor details can go back, and going back must not silently discard what they
 *     already saved.
 */
export function Stepper({
  labels,
  current,
  onGo,
}: {
  labels: { key: string; label: string }[]
  current: string
  onGo?: (key: string) => void
}) {
  const here = labels.findIndex((s) => s.key === current)
  return (
    <nav aria-label="Application progress" className="overflow-x-auto">
      <ol className="flex min-w-max items-center gap-1 text-xs">
        {labels.map((s, i) => {
          const done = here > i
          const active = s.key === current
          const inner = (
            <>
              <span
                className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border text-[11px] font-semibold tabular-nums transition ${
                  active
                    ? 'border-brand bg-brand text-white shadow-sm ring-4 ring-brand/15'
                    : done
                      ? 'border-green-600 bg-green-600 text-white'
                      : 'border-slate-300 bg-white text-slate-500'
                }`}
              >
                {i + 1}
              </span>
              <span
                className={
                  active
                    ? 'font-semibold text-navy'
                    : done
                      ? 'text-green-700'
                      : 'text-slate-500'
                }
              >
                {s.label}
              </span>
            </>
          )
          return (
            <li key={s.key} className="flex items-center gap-1">
              {i > 0 && <span aria-hidden="true" className="px-1 text-slate-300">›</span>}
              {done && onGo ? (
                <button type="button" onClick={() => onGo(s.key)} className="flex items-center gap-1.5 hover:underline">
                  {inner}
                </button>
              ) : (
                <span
                  className="flex items-center gap-1.5"
                  aria-current={active ? 'step' : undefined}
                >
                  {inner}
                </span>
              )}
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

/** Money always goes through this so a reversed or negative figure is impossible to misread. */
export const Money = ({ value }: { value: number | string | null | undefined }) => (
  <span className="tabular-nums">{tzs(value)}</span>
)

export const Table = ({
  head,
  children,
}: {
  head: string[]
  children: ReactNode
}) => (
  // overflow-x-auto rather than a responsive card layout: a financial table with six columns
  // squeezed onto a phone is harder to read than the same table scrolled sideways, and the
  // figures must never be truncated.
  <div className="-mx-1 overflow-x-auto px-1">
    <table className="w-full min-w-full border-collapse text-left text-sm">
      <thead>
        <tr className="border-b border-slate-200">
          {head.map((h) => (
            <th
              key={h}
              scope="col"
              className="whitespace-nowrap py-2.5 pr-3 text-xs font-semibold uppercase tracking-wide text-slate-500"
            >
              {h}
            </th>
          ))}
        </tr>
      </thead>
      {/* No divide-y here: every page already draws its own row rule (border-b last:border-0),
          and a second one would double every line in the table. */}
      <tbody>{children}</tbody>
    </table>
  </div>
)

export const Pager = ({
  page,
  count,
  pageSize,
  onPage,
}: {
  page: number
  count: number
  pageSize: number
  onPage: (p: number) => void
}) => {
  const last = Math.max(0, Math.ceil(count / pageSize) - 1)
  if (last === 0) return null
  const from = page * pageSize + 1
  const to = Math.min((page + 1) * pageSize, count)
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500">
      <span className="tabular-nums">
        Showing {from}–{to} of {count}
      </span>
      <div className="flex gap-2">
        <button
          className="btn-outline btn-sm"
          aria-label="Previous page"
          disabled={page === 0}
          onClick={() => onPage(page - 1)}
        >
          ← Previous
        </button>
        <button
          className="btn-outline btn-sm"
          aria-label="Next page"
          disabled={page === last}
          onClick={() => onPage(page + 1)}
        >
          Next →
        </button>
      </div>
    </div>
  )
}

/**
 * Confirmation for an irreversible or money-moving action.
 *
 * The reason is required, not optional. review_verification and reverse_repayment both refuse an
 * empty one, because a reversal with no stated cause is indistinguishable from a quiet removal of
 * an inconvenient entry.
 */
export function askReason(question: string, minLength = 3): string | null {
  const answer = window.prompt(question)
  if (answer === null) return null // cancelled
  const trimmed = answer.trim()
  if (trimmed.length < minLength) {
    window.alert(`Please give at least ${minLength} characters. This is kept in the audit log.`)
    return null
  }
  return trimmed
}

/** Confirmation for an action that moves money or destroys a record. */
export function confirmAction(question: string): boolean {
  return window.confirm(question)
}

export const date = (v: string | null | undefined): string =>
  v ? new Date(v).toLocaleDateString() : '—'

export const dateTime = (v: string | null | undefined): string =>
  v ? new Date(v).toLocaleString() : '—'

/** One label/value pair in a definition list. Used by the wizard's review page. */
export const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="border-b border-slate-100 py-2 last:border-0 sm:flex sm:gap-3">
    <dt className="text-sm font-medium text-slate-600 sm:w-48 sm:shrink-0">{label}</dt>
    <dd className="text-sm text-navy">{children}</dd>
  </div>
)

/**
 * A value the student can see but not change.
 *
 * Used for the fields that come out of the RUCU register. This is the point of the whole step-1
 * lookup: a student who cannot edit the name on the application cannot make the application say
 * something the register does not. The hint says so, because an uneditable field with no
 * explanation reads as a broken form.
 */
export const ReadOnly = ({
  label,
  value,
  hint,
}: {
  label: string
  value: string | null | undefined
  hint?: string
}) => (
  <div>
    <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
    <dd className="mt-0.5 text-sm font-medium text-navy">
      {value?.trim() ? value : <span className="text-slate-400">Not in the register</span>}
    </dd>
    {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
  </div>
)