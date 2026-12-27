import { lazy, Suspense } from 'react'
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { ROLE_LABELS, type Role } from '../config/site'
import { LoadingBlock } from '../components/ui'

/**
 * Every admin page is its own chunk. None of this is needed by a student, and none of it is
 * needed by an admin who only ever opens one tab.
 */
const AdminDashboard = lazy(() => import('./AdminDashboard'))
const AdminStudents = lazy(() => import('./AdminStudents'))
const AdminMarketing = lazy(() => import('./AdminMarketing'))
const AdminLoanApplications = lazy(() => import('./AdminLoanApplications'))
const AdminApplicationDetail = lazy(() => import('./AdminApplicationDetail'))
const AdminLoans = lazy(() => import('./AdminLoans'))
const AdminRepayments = lazy(() => import('./AdminRepayments'))
const AdminCollections = lazy(() => import('./AdminCollections'))
const AdminReports = lazy(() => import('./AdminReports'))
const AdminSettings = lazy(() => import('./AdminSettings'))
const AdminAuditLog = lazy(() => import('./AdminAuditLog'))

const Loading = () => (
  <div className="p-6">
    <LoadingBlock rows={4} label="Loading the section" />
  </div>
)

type Item = { label: string; roles: Role[] }

/**
 * Mirrors the Row Level Security policies in migrations 001-008, which are the real control.
 * The old navigation showed all nine links to every role, so an accountant's "Loan
 * Applications" page silently rendered an empty table — `staff read applications` covers
 * LOAN_OFFICER, MANAGER and SUPER_ADMIN only, and no accountant row can be read.
 * Hiding the link turns a silent wrong answer into an obvious absence.
 */
const NAV: Item[] = [
  { label: 'Dashboard', roles: ['LOAN_OFFICER', 'ACCOUNTANT', 'COLLECTION_OFFICER', 'MARKETING_OFFICER', 'MANAGER', 'SUPER_ADMIN'] },
  // verification_requests and rcu_students are readable by is_admin() = MANAGER / SUPER_ADMIN.
  { label: 'Students', roles: ['MANAGER', 'SUPER_ADMIN'] },
  { label: 'Applications', roles: ['LOAN_OFFICER', 'ACCOUNTANT', 'MANAGER', 'SUPER_ADMIN'] },
  { label: 'Loans', roles: ['LOAN_OFFICER', 'ACCOUNTANT', 'COLLECTION_OFFICER', 'MANAGER', 'SUPER_ADMIN'] },
  { label: 'Repayments', roles: ['ACCOUNTANT', 'COLLECTION_OFFICER', 'MANAGER', 'SUPER_ADMIN'] },
  { label: 'Collections', roles: ['ACCOUNTANT', 'COLLECTION_OFFICER', 'MANAGER', 'SUPER_ADMIN'] },
  { label: 'Marketing', roles: ['MARKETING_OFFICER', 'MANAGER', 'SUPER_ADMIN'] },
  // get_dashboard_stats() is ACCOUNTANT / MANAGER / SUPER_ADMIN.
  { label: 'Reports', roles: ['ACCOUNTANT', 'MANAGER', 'SUPER_ADMIN'] },
  // audit_logs is readable by is_admin(); setting changes are MANAGER and up; role assignment
  // is SUPER_ADMIN only, and AdminSettings hides that panel for anyone else.
  { label: 'Audit Log', roles: ['MANAGER', 'SUPER_ADMIN'] },
  { label: 'Settings', roles: ['MANAGER', 'SUPER_ADMIN'] },
]

const slug = (s: string) => s.toLowerCase().replace(/ /g, '-')

export default function AdminShell() {
  const { role, signOut } = useAuth()
  const nav = useNavigate()

  const items = NAV.filter((i) => role && i.roles.includes(role))
  const allowed = (label: string) => items.some((i) => i.label === label)
  const out = () => nav('/')

  return (
    <div className="flex min-h-[calc(100vh-64px)] flex-col md:flex-row">
      <aside className="border-b border-white/10 bg-navy text-sm text-slate-200 md:sticky md:top-16 md:h-[calc(100vh-64px)] md:w-60 md:shrink-0 md:overflow-y-auto md:border-b-0 md:border-r">
        <p className="hidden px-4 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wider text-slate-400 md:block">
          Workspace
        </p>
        <nav
          className="flex gap-1 overflow-x-auto px-2 py-2 md:flex-col md:overflow-x-visible"
          aria-label="Admin"
        >
          {items.map((i) => (
            <NavLink
              key={i.label}
              to={`/admin/${slug(i.label)}`}
              end={i.label === 'Dashboard'}
              className={({ isActive }) =>
                `relative whitespace-nowrap rounded-lg px-3 py-2.5 transition ${
                  isActive
                    ? 'bg-white/15 font-semibold text-white shadow-inner-top'
                    : 'text-slate-200 hover:bg-white/10 hover:text-white'
                }`
              }
            >
              {i.label}
            </NavLink>
          ))}
        </nav>
        <p className="hidden px-4 pb-4 pt-2 text-[11px] leading-relaxed text-slate-400 md:block">
          Signed in as {role ? ROLE_LABELS[role] : '—'}
        </p>
      </aside>

      <div className="min-w-0 flex-1">
        <div className="sticky top-16 z-10 flex items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 py-3 text-sm backdrop-blur">
          <span className="truncate text-slate-600">
            Signed in as <b className="text-navy">{role ? ROLE_LABELS[role] : '—'}</b>
          </span>
          <button
            className="btn-outline btn-sm"
            onClick={async () => {
              await signOut()
              out()
            }}
          >
            Sign out
          </button>
        </div>

        <div className="p-4 md:p-6 lg:p-8">
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route index element={<AdminDashboard />} />
              <Route path="students" element={allowed('Students') ? <AdminStudents /> : <Navigate to="/admin" replace />} />
              <Route path="applications" element={allowed('Applications') ? <AdminLoanApplications /> : <Navigate to="/admin" replace />} />
              {/* One application, in full, with its documents and its history. Same role gate as the
                  list: reviewing applications is LOAN_OFFICER and up, and the detail page reads
                  loan_documents and the documents in storage, both of which carry that same gate. */}
              <Route path="applications/:id" element={allowed('Applications') ? <AdminApplicationDetail /> : <Navigate to="/admin" replace />} />
              <Route path="loan-applications" element={<Navigate to="/admin/applications" replace />} />
              <Route path="loans" element={allowed('Loans') ? <AdminLoans /> : <Navigate to="/admin" replace />} />
              <Route path="repayments" element={allowed('Repayments') ? <AdminRepayments /> : <Navigate to="/admin" replace />} />
              <Route path="collections" element={allowed('Collections') ? <AdminCollections /> : <Navigate to="/admin" replace />} />
              <Route path="marketing" element={allowed('Marketing') ? <AdminMarketing /> : <Navigate to="/admin" replace />} />
              <Route path="reports" element={allowed('Reports') ? <AdminReports /> : <Navigate to="/admin" replace />} />
              <Route path="audit-log" element={allowed('Audit Log') ? <AdminAuditLog /> : <Navigate to="/admin" replace />} />
              <Route path="settings" element={allowed('Settings') ? <AdminSettings /> : <Navigate to="/admin" replace />} />
              {/* An old bookmarked URL, or a marketing officer landing on /admin/dashboard. */}
              <Route path="*" element={<Navigate to="/admin" replace />} />
            </Routes>
          </Suspense>
        </div>
      </div>
    </div>
  )
}