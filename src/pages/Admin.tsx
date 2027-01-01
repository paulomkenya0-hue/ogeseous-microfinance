import { lazy, Suspense, type ReactNode } from 'react'
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/AuthContext'
import { ROLE_LABELS, adminSectionsFor, canOpenSection } from '../config/site'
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

/**
 * The navigation and the route guards both read ADMIN_SECTIONS from config/site.ts.
 *
 * They used to be a second, hand-written copy here with their own comments about which migration
 * said what — and that copy had already drifted from the code beneath it: it claimed `staff read
 * applications` excluded accountants, which stopped being true when migration 030 widened the
 * policy, while the list above it offered Applications to accountants anyway. Two descriptions of
 * the same rule is one description too many, so the list now lives beside the role vocabulary it
 * is derived from and this file only renders it.
 */
const slug = (s: string) => s.toLowerCase().replace(/ /g, '-')

export default function AdminShell() {
  const { role, signOut } = useAuth()
  const nav = useNavigate()

  const items = adminSectionsFor(role)
  const out = () => nav('/')

  /**
   * A section this role may not open, rendered as a redirect rather than a blank page.
   *
   * The destination is this role's OWN first allowed section, never `/admin` unconditionally:
   * the index route is itself a gated section, so sending a refused reader there when the index
   * is what they were refused would bounce them straight back — a loop. `items` is filtered by
   * role, so `firstAllowed` is allowed by construction, and an empty list falls through to home.
   */
  const firstAllowed = items[0] ? `/admin/${slug(items[0].label)}` : '/'
  const guard = (label: string, element: ReactNode) =>
    canOpenSection(role, label) ? element : <Navigate to={firstAllowed} replace />

  return (
    <div className="flex min-h-[calc(100vh-64px)] flex-col md:flex-row">
      <aside className="border-b border-white/10 bg-navy text-sm text-slate-200 md:sticky md:top-16 md:h-[calc(100vh-64px)] md:w-60 md:shrink-0 md:overflow-y-auto md:border-b-0 md:border-r">
        <p className="hidden px-4 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wider text-slate-400 md:block">
          Workspace
        </p>
        <div className="hidden px-4 pt-2 md:block"><img src="/logo-mark.webp" alt="Ogeseous Microfinance" className="h-12 w-24 rounded-md bg-white object-contain p-1" /></div>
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
              {/* Two routes to one page. /admin is the canonical address; the sidebar links to
                  /admin/dashboard, which until now matched no route at all and fell through to
                  the catch-all below — so the Dashboard item never showed as active while you
                  were standing on it. Gating both means the section is protected whichever
                  address was typed, and the sidebar has a real URL to match. */}
              <Route index element={guard('Dashboard', <AdminDashboard />)} />
              <Route path="dashboard" element={guard('Dashboard', <AdminDashboard />)} />
              <Route path="students" element={guard('Students', <AdminStudents />)} />
              <Route path="applications" element={guard('Applications', <AdminLoanApplications />)} />
              {/* One application, in full, with its documents and its history. Same role gate as
                  the list, and the same reason: the detail page reads loan_documents and the
                  files in storage, both of which carry that gate in RLS too. */}
              <Route
                path="applications/:id"
                element={guard('Applications', <AdminApplicationDetail />)}
              />
              <Route path="loan-applications" element={<Navigate to="/admin/applications" replace />} />
              <Route path="loans" element={guard('Loans', <AdminLoans />)} />
              <Route path="repayments" element={guard('Repayments', <AdminRepayments />)} />
              <Route path="collections" element={guard('Collections', <AdminCollections />)} />
              <Route path="marketing" element={guard('Marketing', <AdminMarketing />)} />
              <Route path="reports" element={guard('Reports', <AdminReports />)} />
              <Route path="audit-log" element={guard('Audit Log', <AdminAuditLog />)} />
              <Route path="settings" element={guard('Settings', <AdminSettings />)} />
              {/* An old bookmarked URL, or a section this role has never been offered. */}
              <Route path="*" element={<Navigate to="/admin" replace />} />
            </Routes>
          </Suspense>
        </div>
      </div>
    </div>
  )
}