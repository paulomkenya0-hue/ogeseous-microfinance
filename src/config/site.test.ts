import { describe, expect, it } from 'vitest'
import {
  ADMIN_SECTIONS,
  STAFF_ROLES,
  adminSectionsFor,
  canManageCollections,
  canOpenSection,
  canSeeFinancials,
  canSeeVerification,
  canVerifyRepayments,
  isSuperAdmin,
  type Role,
} from './site'

/**
 * These lists are UX, not security: Row Level Security and the SECURITY DEFINER functions are the
 * real control. They still get tested, because a list that disagrees with the database does not
 * fail loudly — it shows a page that renders an empty table, or a link that bounces to /admin with
 * no explanation. Each predicate below names the SQL function whose role check it mirrors.
 */

const ALL_ROLES: readonly Role[] = ['STUDENT', ...STAFF_ROLES]

describe('the admin navigation', () => {
  it('offers every section to a super admin and none to a student', () => {
    expect(adminSectionsFor('SUPER_ADMIN')).toHaveLength(ADMIN_SECTIONS.length)
    expect(adminSectionsFor('STUDENT')).toHaveLength(0)
    expect(adminSectionsFor(null)).toHaveLength(0)
    expect(adminSectionsFor(undefined)).toHaveLength(0)
  })

  it('never offers a section to a role outside the staff vocabulary', () => {
    // A label typo would produce a section nobody can ever open — a dead sidebar entry that a
    // guard would then redirect away from.
    const known = new Set<string>(STAFF_ROLES)
    for (const section of ADMIN_SECTIONS) {
      for (const role of section.roles) expect(known.has(role)).toBe(true)
    }
    // And no label twice: canOpenSection() answers on the first match, so a duplicate would hide
    // the second one's roles entirely.
    const labels = ADMIN_SECTIONS.map((s) => s.label)
    expect(new Set(labels).size).toBe(labels.length)
  })

  it('keeps a collections officer out of the application file', () => {
    // `staff read applications` covers them, but reading a row and reviewing a file are different
    // things: the detail page carries the student's identity and documents. AdminLoans asks this
    // same question before it draws a link into that file.
    expect(canOpenSection('COLLECTION_OFFICER', 'Applications')).toBe(false)
    expect(canOpenSection('COLLECTION_OFFICER', 'Loans')).toBe(true)
    expect(canOpenSection('COLLECTION_OFFICER', 'Collections')).toBe(true)
    // The route guard and the sidebar read the same list, so a refused route lands on a section
    // this role does have rather than bouncing back to the index.
    const sections = adminSectionsFor('COLLECTION_OFFICER')
    expect(sections.some((s) => s.label === 'Applications')).toBe(false)
    expect(sections.length).toBeGreaterThan(0)
  })

  it('keeps a marketing officer to their own work', () => {
    expect(adminSectionsFor('MARKETING_OFFICER').map((s) => s.label)).toEqual([
      'Dashboard',
      'Marketing',
    ])
  })

  it('answers false for an unknown label and for no role at all', () => {
    expect(canOpenSection('MANAGER', 'Not a section')).toBe(false)
    expect(canOpenSection(null, 'Settings')).toBe(false)
    expect(canOpenSection(undefined, 'Settings')).toBe(false)
    expect(canOpenSection('STUDENT', 'Settings')).toBe(false)
    expect(canOpenSection('MANAGER', 'Settings')).toBe(true)
  })

  it('lets a loan officer reach the file but not the money reports', () => {
    expect(canOpenSection('LOAN_OFFICER', 'Applications')).toBe(true)
    // get_dashboard_stats() is ACCOUNTANT / MANAGER / SUPER_ADMIN, which is why Reports is.
    expect(canOpenSection('LOAN_OFFICER', 'Reports')).toBe(false)
    expect(canOpenSection('LOAN_OFFICER', 'Repayments')).toBe(false)
  })
})

describe('the role predicates mirror the SQL functions they gate', () => {
  it('canSeeFinancials matches get_dashboard_stats()', () => {
    const allowed: Role[] = ['ACCOUNTANT', 'MANAGER', 'SUPER_ADMIN']
    for (const role of ALL_ROLES) {
      expect(canSeeFinancials(role)).toBe(allowed.includes(role))
    }
  })

  it('canManageCollections matches the four arrears functions', () => {
    // list_arrears() and mark_loan_defaulted() (013), log_reminder() and queue_sms_reminder() (039).
    const allowed: Role[] = ['ACCOUNTANT', 'COLLECTION_OFFICER', 'MANAGER', 'SUPER_ADMIN']
    for (const role of ALL_ROLES) {
      expect(canManageCollections(role)).toBe(allowed.includes(role))
    }
    // The deny-list this replaced would have answered true for any role added later.
    expect(canManageCollections('STUDENT')).toBe(false)
  })

  it('canSeeVerification matches list_applications_awaiting_verification()', () => {
    const allowed: Role[] = ['MANAGER', 'SUPER_ADMIN']
    for (const role of ALL_ROLES) {
      expect(canSeeVerification(role)).toBe(allowed.includes(role))
    }
  })

  it('canVerifyRepayments matches verify_repayment(), narrower than its own section', () => {
    const allowed: Role[] = ['ACCOUNTANT', 'MANAGER', 'SUPER_ADMIN']
    for (const role of ALL_ROLES) {
      expect(canVerifyRepayments(role)).toBe(allowed.includes(role))
    }
    // A collections officer may open Repayments and submit a payment, but may not sign one off —
    // so the verification queue is hidden for them rather than shown with buttons that refuse.
    expect(canOpenSection('COLLECTION_OFFICER', 'Repayments')).toBe(true)
    expect(canVerifyRepayments('COLLECTION_OFFICER')).toBe(false)
  })

  it('isSuperAdmin is exactly one role', () => {
    for (const role of ALL_ROLES) {
      expect(isSuperAdmin(role)).toBe(role === 'SUPER_ADMIN')
    }
    expect(isSuperAdmin(null)).toBe(false)
    expect(isSuperAdmin(undefined)).toBe(false)
  })
})
