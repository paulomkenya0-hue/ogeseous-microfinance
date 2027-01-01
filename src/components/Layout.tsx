import { useState } from 'react'
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom'
import { site } from '../config/site'
import { useAuth } from '../auth/AuthContext'
import { usePublicContact } from '../lib/publicSettings'

/**
 * The wordmark, split from the one string that is the source of truth (`site.proseName`) so the
 * lockup and the sentence can never disagree about how the institution is spelled.
 *
 * The mark is the favicon — a single letter on a civic-blue tile — not `logo.jpg`. That file is a
 * general-services poster (crown, globe, agro-finance and trucking icons) that is unreadable at
 * 36px and advertises lending this student-loan service does not do; see docs/ui-redesign.
 */
export function Logo({ light = false }: { light?: boolean }) {
  const [first, ...rest] = site.proseName.split(' ')
  return (
    <Link to="/" className="flex shrink-0 items-center gap-2" aria-label={site.name}>
      <img src="/logo-mark.webp" alt="" className="h-12 w-16 shrink-0 rounded-lg bg-white object-contain p-1" />
      <span className="leading-tight">
        <span
          className={`block text-[15px] font-extrabold tracking-tight ${
            light ? 'text-white' : 'text-navy'
          }`}
        >
          {first}
        </span>
        <span
          className={`block text-[10px] font-semibold uppercase tracking-[0.14em] ${
            light ? 'text-gold-300' : 'text-slate-500'
          }`}
        >
          {rest.join(' ')}
        </span>
      </span>
    </Link>
  )
}

const links: [string, string][] = [
  ['/', 'Home'],
  ['/about', 'About'],
  ['/how-it-works', 'How It Works'],
  ['/register', 'Apply'],
  ['/track', 'Track Application'],
  ['/contact', 'Contact'],
]

const footerLinks: [string, string][] = [
  ...links,
  ['/verify', 'Verify Application'],
  ['/privacy', 'Privacy Policy'],
  ['/terms', 'Terms & Conditions'],
]

export default function Layout() {
  const [open, setOpen] = useState(false)
  const { session, role, signOut } = useAuth()
  const nav = useNavigate()
  // Read from app_settings so the footer can be corrected at /admin/settings instead of with a
  // redeploy. Falls back to the build-time copy while the read is in flight or unavailable.
  const contact = usePublicContact()

  /**
   * The old expression was `role === 'STUDENT' ? '/student/dashboard' : '/admin'`, which sent
   * signed-in users whose role had not loaded yet to /admin — and ProtectedRoute then bounced
   * them straight back. Send them nowhere useful until the role is actually known.
   */
  const home = !session ? '/login' : role === 'STUDENT' ? '/dashboard' : role ? '/admin' : '/'

  const signOutAndGo = async () => {
    await signOut()
    nav('/')
  }

  const close = () => setOpen(false)

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-white focus:px-4 focus:py-2 focus:shadow"
      >
        Skip to content
      </a>

      {/* Single-line sticky bar. The desktop nav is `whitespace-nowrap` and switches to the
          drawer at lg rather than md: eight items (Home … Register) need 1024px before they fit
          on one line without a wrapping label. */}
      <header className="sticky top-0 z-30 border-b border-line bg-white/95 shadow-sm backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-2.5">
          <Logo />
          <nav
            className="hidden items-center gap-0.5 whitespace-nowrap text-sm lg:flex"
            aria-label="Main"
          >
            {links.map(([to, l]) => (
              <NavLink
                key={to}
                to={to}
                end
                className={({ isActive }) =>
                  `relative rounded-md px-2.5 py-2 transition ${
                    isActive
                      ? 'font-semibold text-navy after:absolute after:inset-x-2.5 after:-bottom-0.5 after:h-0.5 after:rounded-full after:bg-brand'
                      : 'text-slate-600 hover:bg-brand-50 hover:text-brand-700'
                  }`
                }
              >
                {l}
              </NavLink>
            ))}
            {session ? (
              <>
                <Link className="btn-blue btn-sm ml-2" to={home}>
                  Dashboard
                </Link>
                <button className="btn-outline btn-sm" onClick={() => void signOutAndGo()}>
                  Sign out
                </button>
              </>
            ) : (
              <>
                <Link className="btn-outline btn-sm ml-2" to="/login">
                  Login
                </Link>
                <Link className="btn-primary btn-sm" to="/register">
                  Register
                </Link>
              </>
            )}
          </nav>
          <button
            className="rounded-lg border border-slate-200 p-2 text-navy transition hover:bg-slate-50 lg:hidden"
            aria-expanded={open}
            aria-controls="mobile-menu"
            aria-label={open ? 'Close menu' : 'Open menu'}
            onClick={() => setOpen(!open)}
          >
            <span aria-hidden="true" className="text-lg leading-none">
              {open ? '✕' : '☰'}
            </span>
          </button>
        </div>

        {open && (
          <nav
            id="mobile-menu"
            className="space-y-1 border-t border-line bg-white px-4 py-3 lg:hidden"
            aria-label="Mobile"
          >
            {links.map(([to, l]) => (
              <Link
                key={to}
                to={to}
                onClick={close}
                className="block rounded-lg px-3 py-3 text-slate-700 transition hover:bg-slate-100 hover:text-navy"
              >
                {l}
              </Link>
            ))}
            <div className="flex gap-2 pt-2">
              {session ? (
                <>
                  <Link className="btn-blue flex-1" to={home} onClick={close}>
                    Dashboard
                  </Link>
                  <button className="btn-outline flex-1" onClick={() => void signOutAndGo()}>
                    Sign out
                  </button>
                </>
              ) : (
                <>
                  <Link className="btn-outline flex-1" to="/login" onClick={close}>
                    Login
                  </Link>
                  <Link className="btn-primary flex-1" to="/register" onClick={close}>
                    Register
                  </Link>
                </>
              )}
            </div>
          </nav>
        )}
      </header>

      <main id="main" className="flex-1">
        <Outlet />
      </main>

      <footer className="border-t border-line bg-navy text-slate-200">
        {/* One champagne-gold hairline instead of gold borders around every block: hierarchy,
            not decoration. */}
        <div
          aria-hidden="true"
          className="h-0.5 bg-gradient-to-r from-gold-500 via-gold-300 to-transparent"
        />
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <Logo light />
            <p className="mt-3 max-w-xs text-sm leading-relaxed text-slate-300">{site.tagline}</p>
            <p className="mt-3 max-w-xs text-xs leading-relaxed text-slate-400">
              Student loans for Ruaha Catholic University, Mkwawa University College and Iringa
              University, subject to confirmation of student status.
            </p>
          </div>

          {/* Structured channels. Each row keeps its label even when the value is missing, so the
              block reads as a directory with two gaps rather than as one apologetic sentence. The
              values come from app_settings and can be filled in at /admin/settings without a
              redeploy. */}
          <div className="text-sm">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-gold-300">
              Contact &amp; support
            </p>
            <dl className="space-y-2">
              {(
                [
                  ['Phone', contact.phone],
                  ['Email', contact.email],
                  ['Office', contact.address],
                  ['Working hours', contact.hours],
                ] as [string, string][]
              ).map(([k, v]) => (
                <div key={k} className="flex gap-2">
                  <dt className="w-24 shrink-0 text-slate-400">{k}</dt>
                  <dd className="min-w-0 break-words text-slate-200">
                    {v ? (
                      k === 'Phone' ? (
                        <a className="hover:text-white" href={`tel:${v.replace(/\s/g, '')}`}>
                          {v}
                        </a>
                      ) : k === 'Email' ? (
                        <a className="hover:text-white" href={`mailto:${v}`}>
                          {v}
                        </a>
                      ) : (
                        v
                      )
                    ) : (
                      <span className="text-gold-300">Not published yet</span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 text-xs leading-relaxed text-slate-400">
              Prefer a form?{' '}
              <Link className="text-slate-200 underline underline-offset-2 hover:text-white" to="/contact">
                Write to us
              </Link>{' '}
              and we reply during working hours.
            </p>
          </div>

          <div className="text-sm">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-gold-300">
              Track &amp; verify
            </p>
            <ul className="space-y-2">
              {[
                ['/register', 'Apply for a loan'],
                ['/track', 'Track an application'],
                ['/verify', 'Verify a printed application'],
                ['/how-it-works', 'How it works'],
              ].map(([to, l]) => (
                <li key={to}>
                  <Link className="text-slate-300 hover:text-white" to={to}>
                    {l}
                  </Link>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs leading-relaxed text-slate-400">
              Tracking needs your application number plus the phone number on your account. It never
              displays your name, amount or documents, and repeated attempts are rate-limited.
            </p>
          </div>

          <div className="text-sm">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-gold-300">Site</p>
            <ul className="grid grid-cols-2 gap-2">
              {footerLinks.map(([to, l]) => (
                <li key={to}>
                  <Link className="text-slate-300 hover:text-white" to={to}>
                    {l}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="border-t border-white/10 py-4">
          <div className="mx-auto flex max-w-6xl flex-col gap-1 px-4 text-center text-xs text-slate-400 sm:flex-row sm:items-center sm:justify-between sm:text-left">
            <p>
              {site.copyright} · {site.developer}
            </p>
            <p>
              A private microfinance institution — not a government portal. Applying is not
              approval; every application is reviewed by a member of staff.
            </p>
          </div>
        </div>
      </footer>
    </div>
  )
}
