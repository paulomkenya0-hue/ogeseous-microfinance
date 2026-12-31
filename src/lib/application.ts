/**
 * Everything about the loan application that is a RULE rather than a VIEW, kept in one pure module
 * so it can be unit-tested and so the wizard, the student's tracking page, the public tracking page
 * and the admin pages cannot drift apart on what a status or a document type means.
 *
 * The database is the authority for what is actually permitted (loan_policy(), the status CHECK
 * constraint, required_document_types()). This file mirrors that vocabulary for rendering only —
 * if the two ever disagree, the database wins and the page shows the error the database gave.
 */

/** Mirrors the status CHECK constraint installed by migration 027. */
export const APPLICATION_STATUSES = [
  'DRAFT',
  'PENDING_LOAN_OFFICER',
  'RETURNED_TO_LOAN_OFFICER',
  'ACTION_REQUIRED',
  'PENDING_MANAGER',
  'PENDING_ACCOUNTANT',
  'RETURNED_TO_ACCOUNTANT',
  'PENDING_TERMS_APPROVAL',
  'TERMS_APPROVED',
  'TERMS_ACCEPTED',
  'DISBURSED',
  'PAID_OFF',
  'CLOSED',
  'REJECTED',
  // Historical statuses. 027 backfills them, but they are kept in the vocabulary so an
  // un-migrated row renders its real state rather than a raw code.
  'SUBMITTED',
  'UNDER_REVIEW',
  'APPROVED',
  'COMPLETED',
] as const

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number]

// ---------------------------------------------------------------------------------------
// Which university a student says they attend decides how step 1 behaves.
//
// Ruaha Catholic University is the only institution Ogeeseous Microfinance Co. Ltd holds a register for
// (public.rucu_students). Its students are found by registration number and last name, and their
// name, registration number, programme and year of study are then read-only because they come from
// the register rather than from the keyboard.
//
// The other two have no register with Ogeeseous Microfinance Co. Ltd, so their students enter their own details and staff
// confirm them during review. That is a weaker claim on purpose, and it is recorded as
// SELF_DECLARED, which is why the confirmed panel words the two differently.
//
// RUCU is missing from DECLARABLE_UNIVERSITIES on purpose. It used to appear in the declaration
// dropdown, which meant a student could claim to be an RUCU student and type their own name and
// registration number — writing RUCU details into their profile with the register never consulted.
// declare_application_student() refuses RUCU as well (migration 017), because a rule only a form can
// break is not a rule.
// ---------------------------------------------------------------------------------------
export const DECLARABLE_UNIVERSITIES = ['MKWAWA', 'IU'] as const

/**
 * True when this university must go through the RUCU register lookup.
 *
 * Compared loosely and trimmed, because the value arrives from a <select> that a browser and a
 * restored profile can both fill in inconsistently. RUCU is the only answer that is true; an empty
 * value is false, and the wizard treats that as "nothing chosen yet" rather than as a branch.
 */
export const needsRegisterLookup = (university: string | null | undefined): boolean =>
  (university ?? '').trim().toUpperCase() === 'RUCU'

/**
 * NOT_APPLIED is deliberately absent from the list above, and that is not an oversight: it is not a
 * stored status, it is the absence of a row. Storing it would mean every student who had signed up
 * but not yet applied owned an application, and every query counting applications would be wrong.
 */
export const NOT_APPLIED = 'NOT_APPLIED'

export const STATUS_LABEL: Record<string, string> = {
  NOT_APPLIED: 'Not applied yet',
  DRAFT: 'Draft — not submitted',
  SUBMITTED: 'Submitted',
  UNDER_REVIEW: 'Under review',
  PENDING_LOAN_OFFICER: 'With the loan officer',
  RETURNED_TO_LOAN_OFFICER: 'Returned to the loan officer',
  ACTION_REQUIRED: 'Action required',
  PENDING_MANAGER: 'With the manager',
  PENDING_ACCOUNTANT: 'With the accountant — preparing terms',
  RETURNED_TO_ACCOUNTANT: 'Terms returned to the accountant',
  PENDING_TERMS_APPROVAL: 'Terms awaiting manager approval',
  TERMS_APPROVED: 'Terms awaiting your acceptance',
  TERMS_ACCEPTED: 'Terms accepted — ready to disburse',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  DISBURSED: 'Disbursed',
  PAID_OFF: 'Paid off — awaiting final reconciliation',
  COMPLETED: 'Completed',
  CLOSED: 'Closed and reconciled',
}

/** One line a student can read on their dashboard without having to ask the office. */
export const STATUS_EXPLAIN: Record<string, string> = {
  NOT_APPLIED: 'You have not started an application yet.',
  DRAFT: 'Saved but NOT submitted. Ogeeseous Microfinance Co. Ltd cannot see it and it is not being reviewed.',
  SUBMITTED: 'Received. It is in the queue for a loan officer.',
  UNDER_REVIEW: 'A loan officer is assessing your application. Nothing is needed from you right now.',
  PENDING_LOAN_OFFICER: 'A loan officer is assessing your application. Nothing is needed from you right now.',
  RETURNED_TO_LOAN_OFFICER: 'The manager sent this back to the loan officer for a fresh assessment.',
  ACTION_REQUIRED: 'Ogeeseous Microfinance Co. Ltd needs something from you before this can move on. See the note below.',
  PENDING_MANAGER: 'The loan officer has forwarded it. A manager is considering it now.',
  PENDING_ACCOUNTANT: 'The manager approved it. The accountant is preparing your loan terms.',
  RETURNED_TO_ACCOUNTANT: 'The manager asked the accountant to correct the loan terms.',
  PENDING_TERMS_APPROVAL: 'The accountant has prepared your terms and the manager is reviewing them.',
  TERMS_APPROVED: 'Your loan terms are ready. Open your application to read them and accept or decline them.',
  TERMS_ACCEPTED: 'You accepted the terms. The accountant will disburse the money.',
  APPROVED: 'Approved and waiting for disbursement. Ogeeseous Microfinance Co. Ltd will contact you.',
  REJECTED: 'Not approved. The reason is shown below.',
  DISBURSED: 'The money has been sent. See your loan for the repayment schedule.',
  PAID_OFF: 'Every installment is paid. The accountant is doing the final reconciliation.',
  COMPLETED: 'Fully repaid and closed.',
  CLOSED: 'Fully repaid, reconciled and closed. The file is complete.',
}

// ---------------------------------------------------------------------------------------
// Student verification, migration 042.
//
// The application status on its own says "With the manager" for two very different files: one
// whose student has already been verified and one the loan officer has just forwarded and nobody
// has looked at yet. The second is the one the accountant will be blocked on, so it is named
// exactly rather than folded into the same generic label.
//
// `student_verification_status` is a column added by 042 and is NULL on every application that
// predates it. Every helper below therefore takes a nullable value and treats NULL as "fall back
// to the plain status label", which is what the database does too.
// ---------------------------------------------------------------------------------------
export const STUDENT_VERIFICATION_LABEL: Record<string, string> = {
  AWAITING: 'Awaiting student verification',
  VERIFIED: 'Student verified',
  REJECTED: 'Student verification refused',
}

export const STUDENT_VERIFICATION_EXPLAIN: Record<string, string> = {
  AWAITING:
    'The loan officer has approved this application. A manager must now check the student’s identity and supporting documents before it can go any further.',
  VERIFIED:
    'A manager has confirmed this student’s identity. The application can move on to the next approval stage.',
  REJECTED:
    'A manager refused to verify this student. The application has been sent back to the student with the reason, and no money can be disbursed until verification is completed.',
}

export const isAwaitingStudentVerification = (
  status: string | null | undefined,
  verification: string | null | undefined,
): boolean => status === 'PENDING_MANAGER' && verification !== 'VERIFIED' && verification !== 'REJECTED'

/**
 * The label an application carries wherever it is listed.
 *
 * Only PENDING_MANAGER is ever rewritten, and only when verification is genuinely outstanding.
 * Everything else keeps the status label it has always had, so no saved view, export or muscle
 * memory changes meaning.
 */
export function statusLabel(
  status: string | null | undefined,
  verification?: string | null,
): string {
  const s = status ?? ''
  if (isAwaitingStudentVerification(s, verification)) return STUDENT_VERIFICATION_LABEL.AWAITING
  return STATUS_LABEL[s] ?? s
}

/**
 * The one-line explanation that goes with {@link statusLabel}.
 *
 * PENDING_MANAGER is answered from the verification explanation rather than from the plain
 * status text for every one of its three states, because those three sentences are what the
 * stage actually means: waiting for the identity check, cleared for the credit decision, or
 * refused. Anything else keeps the explanation it has always had.
 */
export function statusExplain(
  status: string | null | undefined,
  verification?: string | null,
): string {
  const s = status ?? ''
  if (s === 'PENDING_MANAGER') {
    const state =
      verification === 'REJECTED' ? 'REJECTED' : verification === 'VERIFIED' ? 'VERIFIED' : 'AWAITING'
    return STUDENT_VERIFICATION_EXPLAIN[state]
  }
  return STATUS_EXPLAIN[s] ?? ''
}

/** Mirrors the purpose CHECK constraint from migration 014. */
export const PURPOSES = [
  'TUITION_FEES',
  'ACCOMMODATION',
  'FOOD_LIVING',
  'BOOKS_AND_MATERIALS',
  'BUSINESS',
  'OTHER',
] as const

export const PURPOSE_LABELS: Record<string, string> = {
  TUITION_FEES: 'Education — tuition fees',
  ACCOMMODATION: 'Accommodation',
  FOOD_LIVING: 'Food and living costs',
  BOOKS_AND_MATERIALS: 'Books and learning materials',
  BUSINESS: 'Business',
  OTHER: 'Other',
}

export const purposeText = (code: string | null | undefined, other: string | null | undefined): string =>
  code === 'OTHER' ? other?.trim() || 'Other' : PURPOSE_LABELS[code ?? ''] ?? code ?? '—'

// ---------------------------------------------------------------------------------------
// Education level — asked on step 1, migration 037.
//
// The list below mirrors the CHECK constraint `student_profiles_education_level_check` exactly,
// the same relationship PURPOSES has with loan_applications_purpose_check: the database is the
// authority and this is what the dropdown offers. If they ever disagree the database wins and the
// form shows the error the database gave.
//
// OTHER carries the wording "Not a university student" because that is what it is for. This
// application exists to lend to university students, so an applicant who is not one is a real and
// expected case that must be answerable without lying — the loan officer reads the answer, not a
// field left blank.
// ---------------------------------------------------------------------------------------
export const EDUCATION_LEVELS = [
  'FORM_SIX',
  'CERTIFICATE',
  'DIPLOMA',
  'BACHELOR',
  'MASTERS',
  'DOCTORATE',
  'OTHER',
] as const

export type EducationLevel = (typeof EDUCATION_LEVELS)[number]

export const EDUCATION_LABELS: Record<string, string> = {
  FORM_SIX: 'Form Six (Advanced Level)',
  CERTIFICATE: 'Certificate',
  DIPLOMA: 'Diploma',
  BACHELOR: "Bachelor's Degree",
  MASTERS: "Master's Degree",
  DOCTORATE: 'Doctorate / PhD',
  OTHER: 'Other / Not a university student',
}

/** The stored value is always 20 digits; hyphens and spaces are stripped before counting. */
export const NIDA_DIGITS = 20

/**
 * How many of the 20 digits have been entered, capped at 20.
 *
 * Counted after every non-digit is removed, so a student who pastes
 * "19981234-56789-01234-56" is shown 20/20 rather than 23/23. The cap matters: the input itself
 * refuses a 21st digit, and a counter that could read "21/20" would be reporting a state the form
 * cannot be in.
 */
export const nidaCount = (v: string | null | undefined): number =>
  Math.min(digits(v).length, NIDA_DIGITS)

/** The `15/20` counter shown beside the NIDA field. */
export const nidaCounter = (v: string | null | undefined): string =>
  `${nidaCount(v)}/${NIDA_DIGITS}`

/**
 * The message shown when the NIDA number cannot be submitted, or null when it is complete.
 *
 * "Fewer than 20" and "more than 20" are separate sentences because they need different fixes,
 * and both are preferred to a single "invalid NIDA" that says nothing about what to do. The
 * database enforces the same rule — validate_application_submission() and the CHECK constraints
 * — so this is the readable half of a check that exists in two places on purpose.
 */
export function nidaError(v: string | null | undefined): string | null {
  const n = digits(v).length
  if (n === 0) return `Enter your ${NIDA_DIGITS}-digit National Identification Number (NIDA)`
  if (n < NIDA_DIGITS)
    return `Your NIDA number must be ${NIDA_DIGITS} digits — you have entered ${n}. Check your card and complete the number.`
  if (n > NIDA_DIGITS)
    return `Your NIDA number must be ${NIDA_DIGITS} digits — you have entered ${n}. Remove the extra digits.`
  return null
}

/**
 * Keep only the first 20 digits of what was typed.
 *
 * Used by the input's onChange so a 21st digit can never enter the state at all, rather than
 * being accepted and then rejected on submit. Digits are dropped from the end; the value is never
 * re-formatted or padded, so a number that starts with zero keeps its leading zero.
 */
export const clampNida = (v: string): string => digits(v).slice(0, NIDA_DIGITS)

export const APP_DOC_TYPES = ['STUDENT_ID', 'NATIONAL_ID', 'GUARANTOR_ID', 'OTHER'] as const
export type AppDocType = (typeof APP_DOC_TYPES)[number]

/**
 * The four types are unchanged by the 037 upgrade — the database CHECK on loan_documents.doc_type
 * and required_document_types() both still hold exactly this list, and AdminSettings.validate()
 * refuses anything outside it. What the upgrade changed is how precisely each one is described,
 * because a student who uploads the wrong thing discovers it at the last step.
 */
export const APP_DOC_LABELS: Record<AppDocType, string> = {
  STUDENT_ID: 'Student ID',
  NATIONAL_ID: 'National ID (NIDA)',
  GUARANTOR_ID: 'Guarantor ID',
  OTHER: 'Other supporting document',
}

export const APP_DOC_HINTS: Record<AppDocType, string> = {
  STUDENT_ID: 'The student identity card issued by your university. Both sides in one photo if the card has printing on the back.',
  NATIONAL_ID: 'Your NIDA National Identification Card, both sides in one photo. The 20-digit number you entered on step 1 must match it.',
  GUARANTOR_ID: 'The National Identification Card of the guarantor you named — the same person whose full name and phone number you entered.',
  OTHER: 'Anything else you think we should see, for example a bursary letter or a fee structure. Optional unless your loan officer asks for it.',
}

export const missingDocuments = (required: readonly string[], attached: readonly string[]): AppDocType[] =>
  APP_DOC_TYPES.filter((t) => required.includes(t) && !attached.includes(t))

/**
 * Statuses in which an application still belongs to the student rather than to staff: a draft being
 * filled in, or one that needs something from them. Mirrors the partial unique index
 * one_open_application_per_student from migration 027, which is what guarantees a student cannot
 * hold two in-progress applications at once. DISBURSED, PAID_OFF, CLOSED and REJECTED are outside it.
 */
export const OPEN_STATUSES = [
  'DRAFT',
  'PENDING_LOAN_OFFICER',
  'RETURNED_TO_LOAN_OFFICER',
  'ACTION_REQUIRED',
  'PENDING_MANAGER',
  'PENDING_ACCOUNTANT',
  'RETURNED_TO_ACCOUNTANT',
  'PENDING_TERMS_APPROVAL',
  'TERMS_APPROVED',
  'TERMS_ACCEPTED',
] as const

/** The statuses each role can act on. Kept here so a page offers only what the database allows. */
export const LOAN_OFFICER_ACTION_STATUSES = ['PENDING_LOAN_OFFICER', 'RETURNED_TO_LOAN_OFFICER'] as const
export const MANAGER_ACTION_STATUSES = ['PENDING_MANAGER'] as const
export const ACCOUNTANT_TERMS_STATUSES = ['PENDING_ACCOUNTANT', 'RETURNED_TO_ACCOUNTANT'] as const
export const MANAGER_TERMS_STATUSES = ['PENDING_TERMS_APPROVAL'] as const
export const STUDENT_TERMS_STATUSES = ['TERMS_APPROVED'] as const
export const ACCOUNTANT_DISBURSE_STATUSES = ['TERMS_ACCEPTED'] as const

// ---------------------------------------------------------------------------------------
// Starting another application — the rule the server enforces, stated once.
//
// Two independent conditions, both in the database rather than in a form:
//
//   * the partial unique index `one_open_application_per_student` (027) refuses a second
//     application while one is in OPEN_STATUSES, so only a terminal file frees the student;
//   * the trigger `block_application_with_live_loan()` (028) refuses while the student holds a
//     loan in one of LIVE_LOAN_STATUSES on ANY application — on insert the new row is by
//     definition a different application, so every live loan counts.
//
// The wizard and the student dashboard each used to answer this for themselves, and each got it
// wrong in a different direction: the dashboard offered "Apply again" to a rejected student who
// still owed money, and the wizard promised "You can start a new application" for a file whose
// loan had not been settled. Both now ask this, so the button a student is shown is the button
// the server will accept.
// ---------------------------------------------------------------------------------------

/** Loan states that block a new application. Mirrors block_application_with_live_loan(). */
export const LIVE_LOAN_STATUSES = ['ACTIVE', 'DEFAULTED', 'PAID_OFF'] as const

/**
 * Application statuses from which a new application can be opened — the complement of
 * OPEN_STATUSES for the states a file actually ends in. DISBURSED and PAID_OFF are deliberately
 * absent: they are not open, but a loan in those states blocks the next application anyway, so
 * listing them here would offer a button that is refused.
 */
export const TERMINAL_APPLICATION_STATUSES = ['REJECTED', 'CLOSED'] as const

export const isTerminalApplication = (status: string | null | undefined): boolean =>
  (TERMINAL_APPLICATION_STATUSES as readonly string[]).includes(status ?? '')

/**
 * Whether a student may open a new application right now.
 *
 * Returns false rather than throwing when it cannot tell: a page that has not finished loading
 * the loan history must not offer a button on the strength of an empty array, which is why
 * `historyError` and an unknown account both refuse.
 */
export function canStartNewApplication(input: {
  accountActive?: boolean | null
  /** The student's current application status, or NOT_APPLIED / null when they have none. */
  status?: string | null
  /** Every loan the student has had, across all applications. */
  loans?: readonly { status: string | null | undefined }[]
  /** True when the loan history could not be read, so "no live loan" is unproven. */
  historyError?: boolean
}): boolean {
  if (input.accountActive !== true) return false
  if (input.historyError) return false
  const status = input.status ?? ''
  if (status !== '' && (OPEN_STATUSES as readonly string[]).includes(status)) return false
  const live = (input.loans ?? []).some((l) =>
    (LIVE_LOAN_STATUSES as readonly string[]).includes(l.status ?? ''),
  )
  return !live
}

/**
 * Whether an application at `status` is waiting on `role` — the "Needs your action" marker in the
 * staff queue, and the same answer the detail page reaches by computing each gate separately.
 *
 * A SUPER_ADMIN gets the UNION of the three, not an unconditional true. It used to return true for
 * every status, so a super admin saw "Needs your action" on closed files and rejected applications
 * where there is nothing at all to do — the marker stopped meaning anything.
 *
 * COLLECTION_OFFICER and MARKETING_OFFICER return false: neither has a decision to make on an
 * application, which is also why neither is offered the Applications section.
 */
export function isMyTurn(role: string | null | undefined, status: string | null | undefined): boolean {
  const officer = isOneOf(LOAN_OFFICER_ACTION_STATUSES, status)
  const manager = isOneOf(MANAGER_ACTION_STATUSES, status) || isOneOf(MANAGER_TERMS_STATUSES, status)
  const accountant =
    isOneOf(ACCOUNTANT_TERMS_STATUSES, status) || status === 'TERMS_ACCEPTED' || status === 'PAID_OFF'

  if (role === 'SUPER_ADMIN') return officer || manager || accountant
  if (role === 'LOAN_OFFICER') return officer
  if (role === 'MANAGER') return manager
  if (role === 'ACCOUNTANT') return accountant
  return false
}


/** Mirrors the loan_terms status CHECK from migration 027. */
export const TERMS_STATUS_LABEL: Record<string, string> = {
  DRAFT_TERMS: 'Draft terms',
  PENDING_MANAGER_TERMS: 'Awaiting manager approval',
  APPROVED_TERMS: 'Approved — awaiting student acceptance',
  ACCEPTED_BY_STUDENT: 'Accepted by the student',
  DISBURSED: 'Disbursed',
  VOIDED: 'Voided',
}

/** Mirrors the repayments status CHECK from migration 027. */
export const REPAYMENT_STATUS_LABEL: Record<string, string> = {
  PENDING_VERIFICATION: 'Awaiting verification',
  VERIFIED: 'Verified',
  REJECTED: 'Rejected',
  REVERSED: 'Reversed',
}

/** "1 month", not "1 months". Used anywhere a term is shown. */
export const monthsLabel = (months: number | null | undefined): string =>
  months === null || months === undefined ? '—' : `${months} month${months === 1 ? '' : 's'}`

/**
 * True when a status is one of a role's allowed statuses. The status lists above are typed as
 * literal tuples, so this keeps a page from having to cast a plain string to `never` merely to ask
 * the question. It is still only a rendering convenience — the RPC decides for real.
 */
export const isOneOf = (list: readonly string[], value: string | null | undefined): boolean =>
  value !== null && value !== undefined && list.includes(value)


// ---------------------------------------------------------------------------------------
// The wizard's shape.
//
// Six steps and a submitted screen. Migration 037 removed the seventh, "Financial": the
// application no longer asks what a student earns, so there is nothing to collect on it and a
// step that asks for nothing is a step that only delays the submit. The columns it used to fill
// are still on loan_applications and staff still see every historical figure — what changed is
// that no new applicant is asked and submission no longer depends on it.
//
// Step 1 also carries the education level and the NIDA number, which is why it is not labelled
// after the register lookup alone. They are identity, they are answered before anything else, and
// they are the same two fields a returning student is sent back to when they are missing.
//
// Contact stays second, before Loan Details: the number collected there is what proves ownership
// on the public tracking page, so it is asked for as soon as the student has given their name and
// university rather than after they have entered an amount and a purpose.
// ---------------------------------------------------------------------------------------
export const WIZARD_STEPS = [
  'student',
  'contact',
  'loan',
  'guarantor',
  'documents',
  'review',
] as const

export type WizardStep = (typeof WIZARD_STEPS)[number]

export const STEP_LABELS: Record<WizardStep, string> = {
  student: 'Student',
  contact: 'Contact',
  loan: 'Loan Details',
  guarantor: 'Guarantor',
  documents: 'Documents',
  review: 'Review',
}

/**
 * The progress indicator as a student is meant to read it: the six steps, then Submitted.
 *
 * Submitted is not a WizardStep — there is nothing to go back to and nothing to edit — so it is a
 * separate item appended here rather than an entry in WIZARD_STEPS, where nextStep() would happily
 * navigate to it and prevStep() would walk back out of it.
 */
export const PROGRESS_ITEMS: { key: string; label: string }[] = [
  ...WIZARD_STEPS.map((key) => ({ key, label: STEP_LABELS[key] })),
  { key: 'submitted', label: 'Submitted' },
]

export const stepNumber = (key: WizardStep): number => WIZARD_STEPS.indexOf(key) + 1

export const nextStep = (key: WizardStep): WizardStep | null => {
  const i = WIZARD_STEPS.indexOf(key)
  return i >= 0 && i < WIZARD_STEPS.length - 1 ? WIZARD_STEPS[i + 1] : null
}

export const prevStep = (key: WizardStep): WizardStep | null => {
  const i = WIZARD_STEPS.indexOf(key)
  return i > 0 ? WIZARD_STEPS[i - 1] : null
}

/**
 * What the wizard needs to know about a stored draft in order to decide which step a returning
 * student should land on. Split out from the page so the decision is testable — this is the logic
 * that decides whether someone who saved three steps ago is asked to re-enter anything.
 */
export type DraftFacts = {
  student_confirmed_at: string | null
  // Identity, asked on step 1. Migration 037 made both a condition of submitting, so they are
  // facts about the draft rather than merely profile fields — a returning student who has
  // confirmed but never answered them must be sent back to step 1, not on to the loan form.
  education_level: string | null
  nida_number: string | null
  amount: number | null
  purpose: string | null
  purpose_other: string | null
  repayment_period_months: number | null
  // Guarantor. Migration 041 stopped collecting a registration number — a guarantor is not
  // necessarily a student — but the column is still on the table, so the field stays on this
  // type and keeps rendering for applications that recorded one. It is never a condition of
  // anything: see guarantorStepDone().
  guarantor_full_name: string | null
  guarantor_relationship: string | null
  guarantor_phone: string | null
  guarantor_national_id: string | null
  guarantor_address: string | null
  /** Historical only. Not collected since migration 041; never required. */
  guarantor_registration_number: string | null
  // Contact lives on student_profiles, not on the application. All five are required now: the
  // emergency contact was optional until 037 and is validated as a condition of submitting.
  phone: string | null
  address: string | null
  emergency_contact_name: string | null
  emergency_contact_relationship: string | null
  emergency_contact_phone: string | null
}

export const digits = (v: string | null | undefined): string => (v ?? '').replace(/\D/g, '')
const present = (v: string | null | undefined, min: number): boolean => (v ?? '').trim().length >= min
const has = (v: number | null | undefined): boolean => typeof v === 'number' && Number.isFinite(v)

/**
 * Step 1 is complete when the record has been confirmed AND the two identity answers are in.
 *
 * Confirmation alone is not enough any more. save_application_identity() is the only thing that
 * writes education_level and nida_number, and validate_application_submission() refuses a
 * submission without both, so a student who confirmed before migration 037 has a confirmed record
 * and an application that will not submit. Landing them on step 2 would hide the problem until the
 * last step; landing them on step 1 puts the two empty fields in front of them.
 */
export function identityStepDone(d: DraftFacts): boolean {
  return (
    present(d.student_confirmed_at, 1) &&
    (EDUCATION_LEVELS as readonly string[]).includes((d.education_level ?? '').trim().toUpperCase()) &&
    // One rule, one place: nidaError() is the same twenty-digit check the input enforces on
    // every keystroke and validate_application_submission() enforces on the server.
    nidaError(d.nida_number) === null
  )
}

/**
 * The loan step is complete when the server would accept save_application_loan().
 *
 * The amount must be strictly positive, not merely a number. A draft created at step 1 has
 * amount = NULL until step 3, and "0" is not a valid loan either: save_application_loan() refuses
 * both, and migration 025 keeps the table's CHECK (amount > 0). Treating zero as complete here
 * would send a returning student past the step that is supposed to ask for the amount and only
 * fail at submit.
 */
export function loanStepDone(d: DraftFacts): boolean {
  return (
    has(d.amount) && (d.amount ?? 0) > 0 &&
    present(d.purpose, 2) &&
    has(d.repayment_period_months) && (d.repayment_period_months ?? 0) > 0 &&
    (d.purpose !== 'OTHER' || present(d.purpose_other, 3))
  )
}

/**
 * The contact step is complete when every one of the five fields the server demands is in.
 *
 * The emergency contact used to be a niceness: contactStepDone() checked only phone and address
 * while save_application_contact() accepted three blank emergency fields. Migration 037 requires
 * all three, at save time and again at submit, so the mirror here has to require them too —
 * otherwise the wizard would call a step finished and the server would refuse it, which is the
 * exact disagreement this module exists to prevent.
 */
export function contactStepDone(d: DraftFacts): boolean {
  return (
    digits(d.phone).length >= 9 &&
    present(d.address, 3) &&
    present(d.emergency_contact_name, 3) &&
    present(d.emergency_contact_relationship, 2) &&
    digits(d.emergency_contact_phone).length >= 9
  )
}

/**
 * The guarantor step is complete when the server would accept save_application_guarantor().
 *
 * There is no registration number in this list any more. Migration 041 removed the field from the
 * form, from the save function and from submit validation, because a guarantor is not necessarily
 * a university student and cannot be assumed to have one — asking for it turned every non-student
 * guarantor into a validation error with no honest answer.
 *
 * guarantor_registration_number is still on DraftFacts and still read from the database: an
 * application that recorded one before 041 keeps it and keeps showing it. It is simply no longer
 * a condition of anything.
 */
export function guarantorStepDone(d: DraftFacts, required: boolean): boolean {
  if (!required) return true
  return (
    present(d.guarantor_full_name, 3) &&
    present(d.guarantor_relationship, 2) &&
    digits(d.guarantor_phone).length >= 9 &&
    present(d.guarantor_national_id, 5) &&
    present(d.guarantor_address, 5)
  )
}

export function documentsStepDone(attached: readonly string[], required: readonly string[]): boolean {
  return missingDocuments(required, attached).length === 0
}

/**
 * Where to open the wizard for a returning student: the first step they have not finished.
 *
 * The checks run in STEP ORDER, not in the order they were written. They used to ask about the
 * loan before the contact details, so a student missing both landed on step 3, saved, and was
 * taken to step 4 — never seeing step 2 at all. "The first step they have not finished" means the
 * earliest one, and the earliest one is the one to return to.
 *
 * A student who has never confirmed their record always lands on step 1, whatever else is stored,
 * because nothing downstream of it can be trusted without it.
 */
export function resumeStep(
  d: DraftFacts,
  attached: readonly string[],
  opts: { guarantorRequired: boolean; requiredDocs: readonly string[] },
): WizardStep {
  if (!identityStepDone(d)) return 'student'
  if (!contactStepDone(d)) return 'contact'
  if (!loanStepDone(d)) return 'loan'
  if (!guarantorStepDone(d, opts.guarantorRequired)) return 'guarantor'
  if (!documentsStepDone(attached, opts.requiredDocs)) return 'documents'
  return 'review'
}

/**
 * Whether a submitted application can still be edited here. A DRAFT is the student's own work; an
 * ACTION_REQUIRED application is one staff have sent back for a correction. Anything else belongs
 * to staff: a student who could still write to a PENDING_MANAGER application could change the
 * numbers an officer was halfway through assessing. The database enforces the same rule.
 */
export const isEditable = (status: string | null | undefined): boolean =>
  status === 'DRAFT' || status === 'ACTION_REQUIRED'

/**
 * The statuses a loan officer may act on, mirroring forward_application_to_manager() and
 * loan_officer_reject_application(). Kept in the client purely so buttons are not offered; the
 * database refuses regardless.
 */
export const REVIEWABLE: readonly string[] = [...LOAN_OFFICER_ACTION_STATUSES]


/** A mask for a public page: initials only, never a full name. */
export function maskInitials(fullName: string | null | undefined): string {
  const parts = (fullName ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '—'
  const first = parts[0][0] ?? ''
  const last = parts.length > 1 ? parts[parts.length - 1][0] ?? '' : ''
  return (first + last).toUpperCase() || '—'
}