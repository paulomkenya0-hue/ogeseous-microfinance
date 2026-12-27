/**
 * Payment methods and proof of payment — the rules a disbursement has to satisfy.
 *
 * Kept as a pure module for the same reason as lib/application.ts: the rule has to be stated
 * exactly once, be unit-testable, and be shared by the disbursement form, the loan pages and the
 * tests. The database is still the authority — migration 043 enforces every line below inside
 * disburse_tranche(), which is the only place that actually moves money. What lives here is the
 * readable half of that check: it tells the accountant before the button is pressed what the
 * server is going to say, and it can never be the reason something is allowed.
 *
 * THE RULE
 * ========
 *   CASH          proof optional     reference optional
 *   MOBILE_MONEY  proof optional     reference required
 *   BANK_TRANSFER proof REQUIRED     reference required
 *   CHEQUE        proof REQUIRED     reference required
 *
 * CHEQUE is not in the three-method list the brief set out; it is the fourth channel the
 * disbursements.channel CHECK already allows. Where the brief is silent on an existing payment
 * method, the safer financial control is the one that is kept, so a cheque is treated exactly
 * like the bank transfer it is.
 */

export const PAYMENT_METHODS = ['CASH', 'MOBILE_MONEY', 'BANK_TRANSFER', 'CHEQUE'] as const

export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  MOBILE_MONEY: 'Mobile money',
  BANK_TRANSFER: 'Bank transfer',
  CHEQUE: 'Cheque',
}

/** Any value outside the list is not a payment method and is refused rather than guessed at. */
export const isPaymentMethod = (v: string | null | undefined): v is PaymentMethod =>
  !!v && (PAYMENT_METHODS as readonly string[]).includes(v.trim().toUpperCase())

export const paymentMethodLabel = (v: string | null | undefined): string => {
  if (!v) return '—'
  const key = v.trim().toUpperCase()
  return isPaymentMethod(key) ? PAYMENT_METHOD_LABELS[key] : v
}

/**
 * Whether this payment method must have a proof of payment attached before it can be recorded.
 *
 * Mirrors public.disbursement_proof_required() from migration 043. If the two ever disagree the
 * database wins and the accountant sees the server's message.
 */
export function proofRequiredFor(method: string | null | undefined): boolean {
  if (!isPaymentMethod(method)) return false
  return method === 'BANK_TRANSFER' || method === 'CHEQUE'
}

/** Why the attachment is required, shown next to the file input rather than after a refusal. */
export function proofRequirementReason(method: string | null | undefined): string {
  if (!proofRequiredFor(method)) return ''
  return 'Required for bank transfers: this attachment is the evidence that the money left the account. The disbursement cannot be recorded without it.'
}

/**
 * Whether this payment method needs a transaction reference.
 *
 * Cash has no reference to give. Everything else does, because a mobile-money transaction, a
 * bank transfer and a cheque each identify one real-world payment, and the reference is what
 * makes the duplicate check in disburse_tranche() able to work. This matches migration 032 and
 * has not been widened or narrowed by 043.
 */
export function referenceRequiredFor(method: string | null | undefined): boolean {
  if (!isPaymentMethod(method)) return false
  return method !== 'CASH'
}

export type DisbursementInput = {
  method: string | null | undefined
  reference: string | null | undefined
  proof: unknown
  confirmed: boolean
}

/**
 * Everything that must be true before the RPC is called, in the order the accountant meets it.
 *
 * Returns the first problem as a sentence, or null when the disbursement may be sent. The server
 * checks all of this again; this exists so the failure is a message under the field rather than a
 * red banner after a round trip.
 */
export function validateDisbursement(input: DisbursementInput): string | null {
  const method = (input.method ?? '').trim().toUpperCase()

  if (!isPaymentMethod(method)) {
    return 'Choose how the money is being paid: cash, mobile money, bank transfer or cheque.'
  }

  const reference = (input.reference ?? '').trim()
  if (referenceRequiredFor(method) && reference === '') {
    return `Enter the transaction reference for this ${paymentMethodLabel(method).toLowerCase()} payment.`
  }
  if (reference.length > 120) {
    return 'The transaction reference is too long (120 characters maximum).'
  }

  const hasProof = input.proof !== null && input.proof !== undefined && input.proof !== false
  if (proofRequiredFor(method) && !hasProof) {
    return `Attach proof of payment. ${proofRequirementReason(method)}`
  }

  if (!input.confirmed) {
    return 'Confirm that the money has actually been paid before recording this disbursement.'
  }

  return null
}

/** A short sentence for the summary line under the form. */
export function disbursementSummary(method: string | null | undefined): string {
  const proof = proofRequiredFor(method) ? 'proof of payment required' : 'proof of payment optional'
  const ref = referenceRequiredFor(method) ? 'reference required' : 'no reference'
  return `${paymentMethodLabel(method)} · ${ref} · ${proof}`
}
