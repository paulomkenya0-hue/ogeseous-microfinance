import { useState } from 'react'
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom'
import { site } from '../config/site'
import { useAuth } from '../auth/AuthContext'
import { usePublicContact } from '../lib/publicSettings'

export function Logo({ light = false }: { light?: boolean }) {
  return (
    <Link to="/" className="flex items-center gap-2" aria-label={site.name}>
      {site.logoUrl ? (
        <img src={site.logoUrl} alt="" className="h-9" />
      ) : (
        <span
          className="grid h-9 w-9 place-items-center rounded-lg border-2 border-dashed border-slate-400 text-[9px] text-slate-400"
          title="Logo placeholder — set site.logoUrl in src/config/site.ts"
        >
          LOGO
        </span>
      )}
      <span className={`text-sm font-extrabold tracking-wide ${light ? 'text-white' : 'text-navy'}`}>
        {site.name}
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

      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 shadow-sm backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <Logo />
          <nav className="hidden items-center gap-1 text-sm md:flex" aria-label="Main">
            {links.map(([to, l]) => (
              <NavLink
                key={to}
                to={to}
                end
                className={({ isActive }) =>
                  `relative rounded-md px-3 py-2 transition ${
                    isActive
                      ? 'font-semibold text-navy after:absolute after:inset-x-3 after:-bottom-0.5 after:h-0.5 after:rounded-full after:bg-brand'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-navy'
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
            className="rounded-lg border border-slate-200 p-2 text-navy transition hover:bg-slate-50 md:hidden"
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
            className="space-y-1 border-t border-slate-200 bg-white px-4 py-3 md:hidden"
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

      <footer className="border-t border-slate-200 bg-navy text-slate-200">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 md:grid-cols-3">
          <div>
            <Logo light />
            <p className="mt-3 max-w-xs text-sm leading-relaxed text-slate-300">{site.tagline}</p>
          </div>
          <div className="text-sm">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
              Contact
            </p>
            {contact.email && (
              <p className="text-slate-300">
                <a className="hover:text-white" href={`mailto:${contact.email}`}>
                  {contact.email}
                </a>
              </p>
            )}
            {contact.phone && (
              <p className="mt-1 text-slate-300">
                <a className="hover:text-white" href={`tel:${contact.phone.replace(/\s/g, '')}`}>
                  {contact.phone}
                </a>
              </p>
            )}
            {!contact.email && !contact.phone && (
              <p className="text-slate-400">Contact details are being updated.</p>
            )}
          </div>
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
              Site
            </p>
            <ul className="grid grid-cols-2 gap-2 text-sm">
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
        <p className="border-t border-white/10 py-4 text-center text-xs text-slate-400">
          {site.copyright} · {site.developer}
        </p>
      </footer>
    </div>
  )
}
