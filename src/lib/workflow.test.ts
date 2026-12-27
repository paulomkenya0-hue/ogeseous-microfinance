import { describe, expect, it } from 'vitest'
import {
  VERIFICATION_DECISIONS,
  VERIFICATION_DECISION_LABELS,
  VERIFIABLE_STATUSES,
  approvalBlockReason,
  canApproveApplication,
  canSeeVerificationQueue,
  canVerifyApplicationInStatus,
  canVerifyStudent,
  disbursementBlockReason,
  verificationRefusal,
  verificationState,
  type ApplicationGate,
} from './workflow'

/**
 * The verification stage, migration 042 — the rules, as pure functions.
 *
 * Every one of these mirrors a check inside a PostgreSQL function: manager_verify_student(),
 * manager_decide_application(), student_verification_state(), disburse_tranche(). The database
 * refuses regardless of what these say; what is tested here is that the page does not offer a
 * button that is going to be refused, and that the message it shows is the message the server
 * would have shown.
 */

const managerAtPending: ApplicationGate = {
  role: 'MANAGER',
  status: 'PENDING_MANAGER',
  verification: 'AWAITING',
  profileVerified: false,
}

describe('who may verify a student', () => {
  it('allows only a manager or a super admin', () => {
    expect(canVerifyStudent('MANAGER')).toBe(true)
    expect(canVerifyStudent('SUPER_ADMIN')).toBe(true)
    expect(canVerifyStudent('ACCOUNTANT')).toBe(false)
    expect(canVerifyStudent('STUDENT')).toBe(false)
    expect(canVerifyStudent('LOAN_OFFICER')).toBe(false)
    expect(canVerifyStudent(null)).toBe(false)
    expect(canVerifyStudent(undefined)).toBe(false)
  })

  it('refuses an accountant and a student by name, not with a generic message', () => {
    expect(verificationRefusal('ACCOUNTANT')).toContain('Accountants cannot verify students')
    expect(verificationRefusal('ACCOUNTANT')).toContain('manager must review')
    expect(verificationRefusal('STUDENT')).toContain('cannot verify your own application')
    expect(verificationRefusal('LOAN_OFFICER')).toContain('Only a manager')
  })

  it('names all three decisions the manager may record', () => {
    expect([...VERIFICATION_DECISIONS]).toEqual(['VERIFY', 'REJECT', 'REQUEST_INFO'])
    expect(VERIFICATION_DECISION_LABELS.VERIFY).toBe('Verify student')
    expect(VERIFICATION_DECISION_LABELS.REJECT).toBe('Reject verification')
    expect(VERIFICATION_DECISION_LABELS.REQUEST_INFO).toBe('Request more information')
  })
})

describe('the verification state of an application', () => {
  it('is verified when the profile is verified and nothing is refused', () => {
    expect(verificationState({ applicationVerification: null, profileVerified: true })).toBe('VERIFIED')
    expect(verificationState({ applicationVerification: 'VERIFIED', profileVerified: true })).toBe('VERIFIED')
  })

  it('falls back to the profile so a pre-migration application keeps behaving as it did', () => {
    // NULL is every application that predates 042. A student the RUCU register matched must not
    // be put back in front of the manager because a column did not exist yet.
    expect(verificationState({ applicationVerification: null, profileVerified: true })).toBe('VERIFIED')
    expect(verificationState({ profileVerified: true })).toBe('VERIFIED')
  })

  it('is awaiting when nobody has answered', () => {
    expect(verificationState({ applicationVerification: 'AWAITING', profileVerified: false })).toBe('AWAITING')
    expect(verificationState({ applicationVerification: null, profileVerified: false })).toBe('AWAITING')
    expect(verificationState({})).toBe('AWAITING')
  })

  it('lets a refusal win over an earlier verification, for that application only', () => {
    // The application is blocked; the profile's own status is untouched, which is what keeps a
    // RUCU-verified student verified while this particular file is refused.
    expect(verificationState({ applicationVerification: 'REJECTED', profileVerified: true })).toBe('REJECTED')
    expect(verificationState({ applicationVerification: 'REJECTED', profileVerified: false })).toBe('REJECTED')
  })
})

describe('the manager cannot approve an unverified student', () => {
  it('allows approval only for a manager, at the manager stage, once verified', () => {
    expect(canApproveApplication(managerAtPending)).toBe(false)
    expect(canApproveApplication({ ...managerAtPending, verification: 'VERIFIED', profileVerified: true })).toBe(true)
    expect(canApproveApplication({ ...managerAtPending, verification: null, profileVerified: true })).toBe(true)
  })

  it('refuses every other role and every other stage', () => {
    expect(canApproveApplication({ ...managerAtPending, role: 'ACCOUNTANT' })).toBe(false)
    expect(canApproveApplication({ ...managerAtPending, role: 'STUDENT' })).toBe(false)
    expect(canApproveApplication({ ...managerAtPending, role: null })).toBe(false)
    expect(canApproveApplication({ ...managerAtPending, status: 'PENDING_LOAN_OFFICER', verification: 'VERIFIED', profileVerified: true })).toBe(false)
    expect(canApproveApplication({ ...managerAtPending, status: 'DRAFT', verification: 'VERIFIED', profileVerified: true })).toBe(false)
  })

  it('says why approval is unavailable rather than just disabling the button', () => {
    expect(approvalBlockReason(managerAtPending)).toContain('Verify the student first')
    expect(approvalBlockReason({ ...managerAtPending, role: 'ACCOUNTANT' })).toContain('Only a manager')
    expect(approvalBlockReason({ ...managerAtPending, status: 'DRAFT' })).toContain('not waiting for a manager')
    expect(
      approvalBlockReason({ ...managerAtPending, verification: 'REJECTED', profileVerified: true }),
    ).toContain('refused')
    // A reason is only absent when approval is actually allowed.
    expect(
      approvalBlockReason({ ...managerAtPending, verification: 'VERIFIED', profileVerified: true }),
    ).not.toContain('Verify the student first')
  })
})

describe('the accountant cannot disburse an unverified student', () => {
  const ready = {
    role: 'ACCOUNTANT',
    applicationStatus: 'TERMS_ACCEPTED',
    termsStatus: 'ACCEPTED_BY_STUDENT',
    accountActive: true,
    verification: 'VERIFIED' as string | null,
    profileVerified: true,
  }

  it('allows the disbursement when every gate is satisfied', () => {
    expect(disbursementBlockReason(ready)).toBeNull()
    // Pre-migration application: NULL column, verified profile. Still allowed — nothing that
    // could be disbursed before this migration is blocked by it.
    expect(disbursementBlockReason({ ...ready, verification: null })).toBeNull()
    expect(disbursementBlockReason({ ...ready, verification: null, profileVerified: false })).toContain(
      'has not been verified',
    )
  })

  it('refuses with a message that names the fix when verification is outstanding', () => {
    const blocked = disbursementBlockReason({ ...ready, verification: 'AWAITING', profileVerified: false })
    expect(blocked).toContain('has not been verified')
    expect(blocked).toContain('manager must verify')
  })

  it('refuses a manager-refused verification with its own message', () => {
    const blocked = disbursementBlockReason({ ...ready, verification: 'REJECTED', profileVerified: true })
    expect(blocked).toContain('refused verification')
  })

  it('refuses anyone who is not an accountant, and says so', () => {
    expect(disbursementBlockReason({ ...ready, role: 'MANAGER' })).toContain('Only an accountant')
    expect(disbursementBlockReason({ ...ready, role: 'STUDENT' })).toContain('Only an accountant')
    expect(disbursementBlockReason({ ...ready, role: null })).toContain('Only an accountant')
  })

  it('refuses the wrong stage, the wrong terms, a suspended account and a repeat payment', () => {
    expect(disbursementBlockReason({ ...ready, applicationStatus: 'PENDING_MANAGER' })).toContain(
      'PENDING_MANAGER',
    )
    expect(disbursementBlockReason({ ...ready, termsStatus: 'PENDING_MANAGER_TERMS' })).toContain(
      'PENDING_MANAGER_TERMS',
    )
    expect(disbursementBlockReason({ ...ready, accountActive: false })).toContain('suspended')
    expect(disbursementBlockReason({ ...ready, alreadyDisbursed: true })).toContain('already been disbursed')
  })
})

describe('which applications a manager may verify', () => {
  it('covers every stage a manager can still help with', () => {
    for (const s of VERIFIABLE_STATUSES) expect(canVerifyApplicationInStatus(s)).toBe(true)
  })

  it('refuses the terminal stages, so an in-flight file is recoverable but a closed one is not', () => {
    expect(canVerifyApplicationInStatus('DRAFT')).toBe(false)
    expect(canVerifyApplicationInStatus('REJECTED')).toBe(false)
    expect(canVerifyApplicationInStatus('DISBURSED')).toBe(false)
    expect(canVerifyApplicationInStatus('PAID_OFF')).toBe(false)
    expect(canVerifyApplicationInStatus('CLOSED')).toBe(false)
    expect(canVerifyApplicationInStatus(null)).toBe(false)
    expect(canVerifyApplicationInStatus(undefined)).toBe(false)
  })

  it('limits the queue to managers and super admins', () => {
    expect(canSeeVerificationQueue('MANAGER')).toBe(true)
    expect(canSeeVerificationQueue('SUPER_ADMIN')).toBe(true)
    expect(canSeeVerificationQueue('ACCOUNTANT')).toBe(false)
    expect(canSeeVerificationQueue('LOAN_OFFICER')).toBe(false)
    expect(canSeeVerificationQueue('STUDENT')).toBe(false)
    expect(canSeeVerificationQueue(null)).toBe(false)
  })
})
