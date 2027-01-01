/**
 * Brand, navigation and copy. Anything here is compiled into the JavaScript bundle, so it is not a
 * secret and can be changed without a new migration.
 *
 * NOTHING INVENTED. The original file said that and then shipped empty contact details, which the
 * site rendered as "To be provided by Ogeseous Microfinance Co. Ltd" in the footer, the About page and the Contact
 * page. Those blanks are still visible to the public — fill them in before launch.
 *
 * The same values also live in the `app_settings` table (migration 011), where a manager can edit
 * them from /admin/settings without a redeploy. The database copy is authoritative for anything a
 * manager may need to correct at short notice; this file is the fallback and the build-time copy.
 */
export const site = {
  name: 'OGESEOUS MICROFINANCE CO. LTD',
  /** How the institution is named in a sentence, as opposed to the logo lockup above. */
  proseName: 'Ogeseous Microfinance Co. Ltd',
  tagline: 'Accessible finance. Clear terms.',
  /**
   * The original poster asset: a general-services advert (crown, globe, agro-finance and
   * trucking icons) that is unreadable at navbar size and advertises lending this student-loan
   * service does not do. Nothing renders it any more — the navbar and footer use /favicon.svg and
   * the hero shows a portal preview. Kept as the slot for a real wordmark: drop the file into
   * public/ and point this at it when one exists.
   */
  logoUrl: '/logo.webp' as string,
  copyright: '© Paulo Mkenya',
  developer: 'Developed by Paulo Mkenya',

  // TODO(OGESEOUS): all four are still empty and render as placeholders in the footer and on
  // /about and /contact. Fill them in, or set them in /admin/settings.
  contact: {
    phone: '0622833881',
    email: 'ogesaanthony664@gmail.com',
    address: 'ILALA-IRINGA',
    hours: '24/7',
  },

  universities: [
    { name: 'Ruaha Catholic University', code: 'RUCU' },
    { name: 'Mkwawa University College', code: 'MKWAWA' },
    { name: 'Iringa University', code: 'IU' },
    { name: 'Other / not listed', code: 'OTHER' },
  ],
} as const

export const UNIVERSITY_CODES = site.universities.map((u) => u.code)

export const universityName = (code: string | null | undefined): string =>
  site.universities.find((u) => u.code === code)?.name ?? (code ?? '—')

/** Matches the `user_role` enum in the database. Keep the two in step. */
export const STAFF_ROLES = [
  'LOAN_OFFICER',
  'ACCOUNTANT',
  'COLLECTION_OFFICER',
  'MARKETING_OFFICER',
  'MANAGER',
  'SUPER_ADMIN',
] as const

export type StaffRole = (typeof STAFF_ROLES)[number]
export type Role = 'STUDENT' | StaffRole

export const ROLE_LABELS: Record<Role, string> = {
  STUDENT: 'Student',
  LOAN_OFFICER: 'Loan Officer',
  ACCOUNTANT: 'Accountant',
  COLLECTION_OFFICER: 'Collections Officer',
  MARKETING_OFFICER: 'Marketing Officer',
  MANAGER: 'Manager',
  SUPER_ADMIN: 'Super Admin',
}

/**
 * Which admin sections each role is offered.
 *
 * The real control is Row Level Security plus the SECURITY DEFINER functions; this list decides
 * only what a reader is shown, so that a page a role cannot use is an obvious absence rather than
 * an empty table, a bounced link or an RPC error with a Retry button. Admin.tsx renders the
 * sidebar and guards every route from it, and AdminLoans asks the same question before it draws a
 * link into the application file — one list, so the sidebar, the route and the link cannot
 * disagree.
 *
 * Read against the policies rather than guessed at:
 *
 *   * `staff read applications` was widened by migration 030 to LOAN_OFFICER, ACCOUNTANT,
 *     COLLECTION_OFFICER, MANAGER and SUPER_ADMIN: an accountant needs the file to prepare terms,
 *     and collections needs it to chase arrears.
 *   * COLLECTION_OFFICER is still deliberately absent from **Applications**. Reading a row and
 *     reviewing a file are different things — the detail page carries the student's identity and
 *     supporting documents, and a collections queue is served by Loans and Collections. The link
 *     into that file is hidden for them too, so nobody is shown a door that bounces them.
 *   * MARKETING_OFFICER sees none of it: their work is referral codes, and migration 003 gives
 *     them a purpose-built stats function instead.
 *   * Students, `verification_requests` and `rucu_students` are is_admin() = MANAGER / SUPER_ADMIN.
 *   * `get_dashboard_stats()` is ACCOUNTANT / MANAGER / SUPER_ADMIN, which is why Reports is.
 *   * `audit_logs` is readable by is_admin(); setting changes are MANAGER and up; role assignment
 *     is SUPER_ADMIN only, and AdminSettings hides that panel for anyone else.
 */
export type AdminSection = { label: string; roles: readonly StaffRole[] }

export const ADMIN_SECTIONS: readonly AdminSection[] = [
  {
    label: 'Dashboard',
    roles: ['LOAN_OFFICER', 'ACCOUNTANT', 'COLLECTION_OFFICER', 'MARKETING_OFFICER', 'MANAGER', 'SUPER_ADMIN'],
  },
  { label: 'Students', roles: ['MANAGER', 'SUPER_ADMIN'] },
  { label: 'Applications', roles: ['LOAN_OFFICER', 'ACCOUNTANT', 'MANAGER', 'SUPER_ADMIN'] },
  { label: 'Loans', roles: ['LOAN_OFFICER', 'ACCOUNTANT', 'COLLECTION_OFFICER', 'MANAGER', 'SUPER_ADMIN'] },
  { label: 'Repayments', roles: ['ACCOUNTANT', 'COLLECTION_OFFICER', 'MANAGER', 'SUPER_ADMIN'] },
  { label: 'Collections', roles: ['ACCOUNTANT', 'COLLECTION_OFFICER', 'MANAGER', 'SUPER_ADMIN'] },
  { label: 'Marketing', roles: ['MARKETING_OFFICER', 'MANAGER', 'SUPER_ADMIN'] },
  { label: 'Reports', roles: ['ACCOUNTANT', 'MANAGER', 'SUPER_ADMIN'] },
  { label: 'Audit Log', roles: ['MANAGER', 'SUPER_ADMIN'] },
  { label: 'Settings', roles: ['MANAGER', 'SUPER_ADMIN'] },
]

/** The sections this role is offered, in navigation order. */
export const adminSectionsFor = (role: Role | null | undefined): readonly AdminSection[] =>
  role ? ADMIN_SECTIONS.filter((s) => (s.roles as readonly string[]).includes(role)) : []

/** Whether this role is offered a named section. Answers false for an unknown label. */
export const canOpenSection = (role: Role | null | undefined, label: string): boolean => {
  if (!role) return false
  const section = ADMIN_SECTIONS.find((s) => s.label === label)
  return !!section && (section.roles as readonly string[]).includes(role)
}

/** Who may read the portfolio figures. Mirrors get_dashboard_stats()'s own role check. */
export const canSeeFinancials = (role: Role | null | undefined) =>
  role === 'ACCOUNTANT' || role === 'MANAGER' || role === 'SUPER_ADMIN'

/**
 * Who may work the arrears queue — read it, flag a loan defaulted, and log or queue a reminder.
 *
 * One predicate for all four because the database uses one set for all four: `list_arrears()`
 * (013), `mark_loan_defaulted()` (013), `log_reminder()` (039) and `queue_sms_reminder()` (039)
 * each check the same four roles. The collections page used to derive this from a deny-list
 * ("not a loan officer and not a marketing officer"), which is the same set today only because
 * there happen to be six roles — adding a seventh would have silently granted it access.
 */
export const canManageCollections = (role: Role | null | undefined) =>
  role === 'ACCOUNTANT' || role === 'COLLECTION_OFFICER' || role === 'MANAGER' || role === 'SUPER_ADMIN'

/** Who may read the student-verification queue. Mirrors list_applications_awaiting_verification(). */
export const canSeeVerification = (role: Role | null | undefined) =>
  role === 'MANAGER' || role === 'SUPER_ADMIN'

/**
 * Who may verify or reverse a repayment.
 *
 * Mirrors `list_pending_repayments()`, `verify_repayment()` and `reverse_repayment()` — the three
 * functions behind the Repayments page — which all check the same three roles. It is deliberately
 * narrower than the Repayments *section* (which also admits COLLECTION_OFFICER, who may read the
 * history and record a payment but may not sign off on one), so the verification queue is hidden
 * rather than shown with a Retry button that always fails.
 */
export const canVerifyRepayments = (role: Role | null | undefined) =>
  role === 'ACCOUNTANT' || role === 'MANAGER' || role === 'SUPER_ADMIN'

export const isSuperAdmin = (role: Role | null | undefined) => role === 'SUPER_ADMIN'
