import { useEffect, useState } from 'react'
import { supabase, configured } from './supabase'
import { site } from '../config/site'

/**
 * The institution's contact details, read from `app_settings` through `public_setting()`
 * (migrations 037/038) rather than from `site.contact`.
 *
 * `site.contact` is compiled into the bundle, so correcting an address there means a redeploy,
 * and it is empty today. The same four values live in `app_settings`, where a manager edits them
 * at /admin/settings, and `public_setting()` is the narrow read door that lets a page show them
 * without opening the whole settings table — which also holds interest rates and loan caps.
 *
 * The build-time copy is not thrown away: it is the fallback for a failed request, an unconfigured
 * environment (this repo ships without a `.env`, so `configured` is false in local development) and
 * a value nobody has filled in yet. Nothing here invents a phone number that was never entered.
 */
export type PublicContact = {
  phone: string
  email: string
  address: string
  hours: string
}

/** Build-time copy. Empty strings, exactly as site.ts ships them. */
export const FALLBACK_CONTACT: PublicContact = {
  phone: site.contact.phone,
  email: site.contact.email,
  address: site.contact.address,
  hours: site.contact.hours,
}

/** app_settings key for each field. Mirrors the allowlist in public_setting(). */
const KEYS: Record<keyof PublicContact, string> = {
  phone: 'institution_phone',
  email: 'institution_email',
  address: 'institution_address',
  hours: 'institution_hours',
}

/**
 * Sixty seconds, not forever: a manager who fixes the phone number and then opens the public
 * page should see the new number, and five tiny RPC calls once a minute is nothing.
 */
const TTL_MS = 60_000

let cached: PublicContact | null = null
let cachedAt = 0
let inflight: Promise<PublicContact> | null = null

export async function loadPublicContact(): Promise<PublicContact> {
  if (cached && Date.now() - cachedAt < TTL_MS) return cached
  if (inflight) return inflight

  const pending = (async (): Promise<PublicContact> => {
    if (!configured) return FALLBACK_CONTACT

    const fields = Object.keys(KEYS) as (keyof PublicContact)[]
    const results = await Promise.all(
      fields.map((f) => supabase.rpc('public_setting', { p_key: KEYS[f], p_default: '' })),
    )

    // Each key is read on its own, so one failure degrades one field instead of the whole block.
    // A refusal is not an error here: an empty value renders as "not yet published", which is the
    // truth when nobody has filled the setting in.
    const out: PublicContact = { ...FALLBACK_CONTACT }
    fields.forEach((f, i) => {
      const r = results[i]
      const value = r.error ? '' : String(r.data ?? '').trim()
      if (value) out[f] = value
    })
    return out
  })()

  inflight = pending
  try {
    const value = await pending
    // Cached only on success, so a network blip does not pin the fallback for a minute.
    cached = value
    cachedAt = Date.now()
    return value
  } finally {
    if (inflight === pending) inflight = null
  }
}

/** Drops the memo. Called after a settings save so the next render shows the new value. */
export function resetPublicContact(): void {
  cached = null
  cachedAt = 0
}

/**
 * Same values, synchronously, for the first paint. Returns the memo when there is one and the
 * build-time copy otherwise — never a blank footer while the RPC is in flight.
 */
export function peekPublicContact(): PublicContact {
  return cached ?? FALLBACK_CONTACT
}

export function usePublicContact(): PublicContact {
  const [contact, setContact] = useState<PublicContact>(peekPublicContact)

  useEffect(() => {
    let alive = true
    void loadPublicContact()
      .then((c) => {
        if (alive) setContact(c)
      })
      .catch(() => {
        // Keep whatever is already on screen. A contact block that quietly keeps its fallback is
        // better than one that flashes an error at a visitor.
      })
    return () => {
      alive = false
    }
  }, [])

  return contact
}
