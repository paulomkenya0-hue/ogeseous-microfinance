import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase, configured } from '../lib/supabase'
import { describeError } from '../lib/api'
import type { Role } from '../config/site'

/**
 * role is deliberately a three-state value:
 *
 *   undefined  the lookup has not settled yet  -> show a loading state
 *   null       settled, and there is no usable role -> deny, do not pretend to be loading
 *   a Role     settled
 *
 * The original context collapsed "still asking" and "asked, and the answer was no" into a single
 * null, so ProtectedRoute sent anyone whose role had not arrived yet to /login. On a slow
 * connection that logged people out mid-session.
 */
type AuthValue = {
  session: Session | null
  role: Role | null | undefined
  loading: boolean
  error: string
  recovery: boolean
  refresh: () => Promise<void>
  signOut: () => Promise<void>
  clearRecovery: () => void
}

const AuthContext = createContext<AuthValue>({
  session: null,
  role: undefined,
  loading: true,
  error: '',
  recovery: false,
  refresh: async () => {},
  signOut: async () => {},
  clearRecovery: () => {},
})

export const useAuth = () => useContext(AuthContext)

// ---------------------------------------------------------------------------------------
// Module 7 — inactivity timeout.
//
// A shared computer in a university library must not leave the next person looking at somebody
// else's loan. The length comes from app_settings through public_setting('session_timeout_minutes'),
// so a manager changes it at /admin/settings for every role at once; 15 minutes is the fallback
// for an unconfigured environment, a failed read and a value nobody has set yet.
//
// What counts as activity is deliberately narrow: pressing, typing, scrolling, touching. Mouse
// movement is NOT activity — a cursor parked on the page while somebody reads or walks away
// should still time out, which is the whole point of the control.
// ---------------------------------------------------------------------------------------
const DEFAULT_TIMEOUT_MINUTES = 15
const WARN_BEFORE_MS = 60_000
const TICK_MS = 1_000
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const
const MIN_TIMEOUT_MINUTES = 1
const MAX_TIMEOUT_MINUTES = 720

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [role, setRole] = useState<Role | null | undefined>(undefined)
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState('')
  const [recovery, setRecovery] = useState(false)

  const [idleWarning, setIdleWarning] = useState(false)
  const [secondsLeft, setSecondsLeft] = useState(0)
  const lastActiveAt = useRef(Date.now())
  const warningShown = useRef(false)
  const signingOut = useRef(false)
  const timeoutMs = useRef(DEFAULT_TIMEOUT_MINUTES * 60_000)

  /**
   * Role and account status come from public.users, not from the JWT, so that suspending someone
   * takes effect on their next request rather than when their token happens to expire.
   */
  const loadRole = useCallback(async (s: Session | null) => {
    if (!s) {
      setRole(null)
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      const { data, error: err } = await supabase
        .from('users')
        .select('role,status')
        .eq('id', s.user.id)
        .maybeSingle()
      if (err) throw new Error(err.message)
      setRole(data && data.status === 'ACTIVE' ? (data.role as Role) : null)
    } catch (e) {
      // Leave the role undefined. That is what makes ProtectedRoute offer a retry instead of
      // bouncing a signed-in user to the login page because one query failed.
      setRole(undefined)
      setError(describeError(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!configured) {
      setLoading(false)
      return
    }

    let active = true
    supabase.auth.getSession().then(({ data, error: err }) => {
      if (!active) return
      if (err) {
        setError(describeError(err))
        setLoading(false)
        return
      }
      setSession(data.session)
      void loadRole(data.session)
    })

    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') {
        setRecovery(true)
        return
      }
      setSession(s)
      // Deferred deliberately: calling another Supabase client method directly inside this
      // callback can deadlock against the auth client's own lock.
      setTimeout(() => void loadRole(s), 0)
    })

    return () => {
      active = false
      sub.subscription.unsubscribe()
    }
  }, [configured, loadRole])

  const signOut = useCallback(async () => {
    await supabase.auth.signOut()
    setRole(null)
    setRecovery(false)
  }, [])

  /**
   * How long an idle session survives. Read once per session rather than on every render: the
   * value is configuration, not state, and a manager changing it should affect the next session
   * rather than quietly stretching or shrinking the one already open.
   */
  useEffect(() => {
    timeoutMs.current = DEFAULT_TIMEOUT_MINUTES * 60_000
    if (!session || !configured) return

    let alive = true
    void supabase
      .rpc('public_setting', { p_key: 'session_timeout_minutes', p_default: String(DEFAULT_TIMEOUT_MINUTES) })
      .then(({ data }) => {
        if (!alive) return
        const minutes = Number(String(data ?? '').trim())
        if (Number.isFinite(minutes) && minutes >= MIN_TIMEOUT_MINUTES && minutes <= MAX_TIMEOUT_MINUTES) {
          timeoutMs.current = Math.round(minutes) * 60_000
        }
        // Anything else keeps the default. set_setting() refuses out-of-range values, so this is
        // a missing or hand-edited row, not a decision — and the fallback is a safe one.
      })
    return () => {
      alive = false
    }
  }, [session])

  /**
   * The clock itself: start it when a session appears, reset it on real activity, warn inside the
   * last minute, sign out when it runs out.
   *
   * The tick runs every second but only writes state while the warning is on screen, so a quiet
   * session costs nothing — no re-render of the app tree for someone who is simply reading.
   */
  useEffect(() => {
    if (!session) {
      setIdleWarning(false)
      return
    }

    lastActiveAt.current = Date.now()
    warningShown.current = false
    setIdleWarning(false)

    const markActive = () => {
      lastActiveAt.current = Date.now()
      if (warningShown.current) {
        warningShown.current = false
        setIdleWarning(false)
      }
    }

    const tick = () => {
      const remaining = timeoutMs.current - (Date.now() - lastActiveAt.current)
      if (remaining <= 0) {
        // Deduplicated: without this the interval would call signOut() once a second until the
        // auth state change lands and unmounts the effect.
        if (!signingOut.current) {
          signingOut.current = true
          void signOut().finally(() => {
            signingOut.current = false
          })
        }
        return
      }

      const warn = remaining <= WARN_BEFORE_MS
      if (warn !== warningShown.current) {
        warningShown.current = warn
        setIdleWarning(warn)
        if (warn) setSecondsLeft(Math.ceil(remaining / 1000))
      } else if (warn) {
        const secs = Math.ceil(remaining / 1000)
        setSecondsLeft((s) => (s === secs ? s : secs))
      }
    }

    ACTIVITY_EVENTS.forEach((event) => window.addEventListener(event, markActive, { passive: true }))
    const interval = window.setInterval(tick, TICK_MS)

    return () => {
      ACTIVITY_EVENTS.forEach((event) => window.removeEventListener(event, markActive))
      window.clearInterval(interval)
    }
  }, [session, signOut])

  const value = useMemo<AuthValue>(
    () => ({
      session,
      role,
      loading,
      error,
      recovery,
      refresh: () => loadRole(session),
      signOut,
      clearRecovery: () => setRecovery(false),
    }),
    [session, role, loading, error, recovery, loadRole, signOut],
  )

  return (
    <AuthContext.Provider value={value}>
      {children}

      {session && idleWarning && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="idle-warning-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy/60 p-4"
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-2xl">
            <h2 id="idle-warning-title" className="text-lg font-semibold text-navy">
              You are about to be signed out
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              You have not used OGESEOUS MICROFINANCE CO. LTD for a while. To protect your account
              this session ends in <b>{secondsLeft}</b> seconds. Anything you have not saved is
              kept — you can sign back in and carry on where you left off.
            </p>
            <div className="mt-5 flex flex-col gap-2 sm:flex-row">
              <button
                className="btn-blue flex-1"
                onClick={() => {
                  lastActiveAt.current = Date.now()
                  warningShown.current = false
                  setIdleWarning(false)
                }}
              >
                Stay signed in
              </button>
              <button className="btn-outline flex-1" onClick={() => void signOut()}>
                Sign out now
              </button>
            </div>
          </div>
        </div>
      )}
    </AuthContext.Provider>
  )
}
