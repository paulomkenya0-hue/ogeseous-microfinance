/**
 * Who may do what at each stage of the loan workflow — the rules, stated as pure functions.
 *
 * Everything here mirrors a check that exists in a PostgreSQL function: manager_verify_student()
 * and manager_decide_application() from migration 042, disburse_tranche() from migration 043.
 * The database is the authority and refuses regardless of what this file says. What lives here
 * exists so a page does not offer a button that is going to be refused, and so the rule can be
 * tested without a database.
 *
 * Nothing in this module is a permission. A caller cannot grant itself anything by importing it.
 */

/** Roles that may decide a student's identity. Mirrors manager_verify_student(). */
export const VERIFICATION_ROLES = ['MANAGER', 'SUPER_ADMIN'] as const

/** The three decisions a manager may record. Mirrors the same function's argument check. */
export const VERIFICATION_DECISIONS = ['VERIFY', 'REJECT', 'REQUEST_INFO'] as const
export type VerificationDecision = (typeof VERIFICATION_DECISIONS)[number]

export const VERIFICATION_DECISION_LABELS: Record<VerificationDecision, string> = {
  VERIFY: 'Verify student',
  REJECT: 'Reject verification',
  REQUEST_INFO: 'Request more information',
}

/**
 * Whether this role may verify a student.
 *
 * An accountant may not, and neither may a student — least of all their own application. Both
 * refusals are made by name in the database so the answer does not depend on this list.
 */
export function canVerifyStudent(role: string | null | undefined): boolean {
  return !!role && (VERIFICATION_ROLES as readonly string[]).includes(role)
}

/** The sentence shown when verification is not this role's to make. */
export function verificationRefusal(role: string | null | undefined): string {
  if (role === 'ACCOUNTANT')
    return 'Accountants cannot verify students. A manager must review the student’s identity and supporting documents first.'
  if (role === 'STUDENT') return 'You cannot verify your own application. A manager reviews every student’s identity.'
  return 'Only a manager or super admin can verify a student.'
}

/**
 * The effective verification state of an application, mirroring public.student_verification_state().
 *
 *   'REJECTED' a manager refused verification for this application. Nothing proceeds.
 *   'VERIFIED' the student profile is verified and no refusal is on file.
 *   'AWAITING' everything else, including a NULL column on an application that predates 042.
 *
 * The fallback to the profile is what keeps a pre-migration application behaving exactly as it
 * did before: NULL never turns a verified student into an unverified one.
 */
export function verificationState(input: {
  applicationVerification?: string | null
  profileVerified?: boolean | null
}): 'VERIFIED' | 'REJECTED' | 'AWAITING' {
  if (input.applicationVerification === 'REJECTED') return 'REJECTED'
  if (input.profileVerified) return 'VERIFIED'
  return 'AWAITING'
}

export type ApplicationGate = {
  role: string | null | undefined
  status: string | null | undefined
  verification?: string | null
  profileVerified?: boolean | null
}

/**
 * verificationState() reads { applicationVerification, profileVerified }; a gate carries the same
 * two answers under its own names. Mapping them here rather than at each call site is what stops
 * the gate functions from silently asking the question with a field that does not exist — which
 * would answer "nobody has looked yet" for every application, verified or not.
 */
const gateState = (g: { verification?: string | null; profileVerified?: boolean | null }) =>
  verificationState({ applicationVerification: g.verification, profileVerified: g.profileVerified })

/** Whether the manager's "Approve for terms" is available. Mirrors manager_decide_application(). */
export function canApproveApplication(g: ApplicationGate): boolean {
  if (g.role !== 'MANAGER' && g.role !== 'SUPER_ADMIN') return false
  if (g.status !== 'PENDING_MANAGER') return false
  return gateState(g) === 'VERIFIED'
}

/** Why approval is unavailable, for the button's tooltip and the note beside it. Empty when it is. */
export function approvalBlockReason(g: ApplicationGate): string {
  if (g.role !== 'MANAGER' && g.role !== 'SUPER_ADMIN') return 'Only a manager can decide this application.'
  if (g.status !== 'PENDING_MANAGER') return 'This application is not waiting for a manager.'
  const state = gateState(g)
  if (state === 'REJECTED')
    return 'Verification was refused for this student. Clear the refusal before approving.'
  if (state !== 'VERIFIED')
    return 'Verify the student first: review the identity and supporting documents, then record your verification decision.'
  return ''
}

export type DisbursementGate = {
  role: string | null | undefined
  applicationStatus: string | null | undefined
  termsStatus: string | null | undefined
  accountActive?: boolean | null
  verification?: string | null
  profileVerified?: boolean | null
  alreadyDisbursed?: boolean
}

/**
 * Whether the accountant's disbursement form may be shown at all, and if not, why.
 *
 * Mirrors, in order, the checks disburse_tranche() makes: role, application state, terms state,
 * the student's account, then verification. Returning the reason rather than a boolean is what
 * lets the page say "the student has not been verified yet" instead of hiding the form with no
 * explanation — the accountant's actual complaint was a message with no way to act on it.
 */
export function disbursementBlockReason(d: DisbursementGate): string | null {
  if (d.role !== 'ACCOUNTANT' && d.role !== 'SUPER_ADMIN')
    return 'Only an accountant can disburse loan money.'

  if (d.alreadyDisbursed) return 'These terms have already been disbursed.'

  if (d.applicationStatus !== 'TERMS_ACCEPTED')
    return `This application is ${d.applicationStatus ?? 'not ready'} and is not ready for disbursement.`

  if (d.termsStatus !== 'ACCEPTED_BY_STUDENT')
    return `These terms are ${d.termsStatus ?? 'not ready'} and have not been accepted by the student.`

  if (d.accountActive === false) return 'The student’s account is suspended, so this cannot be disbursed.'

  const state = gateState(d)
  if (state === 'REJECTED')
    return 'A manager refused verification for this student, so this cannot be disbursed.'
  if (state !== 'VERIFIED')
    return 'The student has not been verified yet, so this cannot be disbursed. A manager must verify the student first.'

  return null
}

/** Statuses a loan officer may act on. Mirrors forward/loan_officer_reject. */
export const LOAN_OFFICER_STATUSES = ['PENDING_LOAN_OFFICER', 'RETURNED_TO_LOAN_OFFICER'] as const

/** Statuses a manager may decide, before verification is taken into account. */
export const MANAGER_STATUSES = ['PENDING_MANAGER'] as const

/**
 * The statuses an application may be verified in.
 *
 * Deliberately wider than MANAGER_STATUSES: an application that reached the accountant before
 * migration 042 exists and must be recoverable, otherwise the only fix for the accountant's
 * refusal would be a manual database change. A draft, a rejection, a disbursed loan and a closed
 * file are terminal and are refused by the server.
 */
export const VERIFIABLE_STATUSES = [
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

export const canVerifyApplicationInStatus = (status: string | null | undefined): boolean =>
  !!status && (VERIFIABLE_STATUSES as readonly string[]).includes(status)

/**
 * Whether a role is allowed to see the student verification queue on the dashboard.
 * Mirrors list_applications_awaiting_verification().
 */
export const canSeeVerificationQueue = (role: string | null | undefined): boolean =>
  role === 'MANAGER' || role === 'SUPER_ADMIN'
