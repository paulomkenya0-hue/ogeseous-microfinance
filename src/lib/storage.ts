import { supabase } from './supabase'
import type { AppDocType } from './application'

export const BUCKET = 'verification-documents'

/**
 * The bucket's own allowlist, mirrored from the migration 011 UPDATE on storage.buckets so the
 * browser can reject a wrong file before spending the user's bandwidth. It is a convenience, not
 * the control: the server enforces the same list and the 5MB cap, and this constant must be kept
 * in step with it.
 */
export const MAX_BYTES = 5 * 1024 * 1024
export const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']

const EXT_FOR_TYPE: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'application/pdf': 'pdf',
}

export type DocKind = 'certificate' | 'id' | 'passport'

export const DOC_LABELS: Record<DocKind, string> = {
  certificate: 'Form Four certificate',
  id: 'Identity document',
  passport: 'Passport photo',
}

/**
 * Returns a reason string if the file cannot be used, or null if it is fine. The old code only
 * checked size, and took the extension straight from the filename — so "passport.php.exe" and a
 * 400MB archive both went through, and the extension is what the bucket stores.
 */
export function fileProblem(f: File | null | undefined): string | null {
  if (!f) return 'This file is required'
  if (f.size > MAX_BYTES) return `Must be ${MAX_BYTES / 1024 / 1024}MB or smaller`
  if (f.size === 0) return 'This file is empty'
  if (!ALLOWED_TYPES.includes(f.type)) return 'Use a JPEG, PNG, WebP, HEIC image or a PDF'
  return null
}

/**
 * Uploads into the caller's own folder, which is what satisfies the storage policies.
 * The path is built entirely from values we control — the kind, a timestamp and an extension
 * derived from the MIME type — so nothing the user typed in a filename reaches the object key.
 */
export async function uploadVerificationFile(userId: string, kind: DocKind, file: File): Promise<string> {
  const problem = fileProblem(file)
  if (problem) throw new Error(problem)

  const ext = EXT_FOR_TYPE[file.type] ?? 'bin'
  const path = `${userId}/${kind}-${Date.now()}.${ext}`
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, {
    upsert: false,
    contentType: file.type,
    cacheControl: '3600',
  })
  if (error) throw new Error(error.message)
  return path
}

/**
 * Best-effort cleanup after a failed submission. Without it, a student who uploads three files
 * and then hits the "you already have a request pending" error is left with documents in the
 * bucket that nothing will ever reference.
 */
/**
 * Keeps only the paths that lie inside this user's own folder.
 *
 * The storage policies already prevent one student deleting another's documents, but this function
 * deletes, and `paths` arrives from the caller. A caller that ever assembled that list from
 * somewhere other than its own upload results should not be able to ask for someone else's
 * documents to disappear — so the paths are filtered here too, and the filter is unit-tested.
 */
export function ownPaths(userId: string, paths: string[]): string[] {
  const prefix = `${userId}/`
  return paths.filter((p) => p.startsWith(prefix))
}

export async function discardUploads(userId: string, paths: string[]): Promise<void> {
  const mine = ownPaths(userId, paths)
  if (mine.length === 0) return

  try {
    await supabase.storage.from(BUCKET).remove(mine)
  } catch {
    // Deliberately swallowed: this is a courtesy cleanup, and the user's real error matters more.
  }
}

// ---------------------------------------------------------------------------------------
// Loan application documents
// ---------------------------------------------------------------------------------------

/**
 * Uploads a wizard document into the student's own folder.
 *
 * Same bucket and same allowlist as the old verification uploads — no new bucket, so no new bucket
 * policy to keep in step. The path is built the same way: a folder named after the caller's id,
 * a fixed prefix, a timestamp and an extension derived from the MIME type. Nothing the user typed
 * in a filename reaches the object key, so a crafted filename cannot escape the folder or change
 * the stored content type.
 *
 * The application id is in the filename purely so a human reading the bucket can tell whose file is
 * whose. The server does not trust it: attach_application_document() re-checks that the object
 * exists in the caller's own folder before it records anything.
 */
export async function uploadApplicationDocument(
  userId: string,
  applicationId: string,
  docType: AppDocType,
  file: File,
): Promise<string> {
  const problem = fileProblem(file)
  if (problem) throw new Error(problem)

  const ext = EXT_FOR_TYPE[file.type] ?? 'bin'
  const path = `${userId}/app-${docType.toLowerCase()}-${applicationId.slice(0, 8)}-${Date.now()}.${ext}`
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, {
    upsert: false,
    contentType: file.type,
    cacheControl: '3600',
  })
  if (error) throw new Error(error.message)
  return path
}

/**
 * A short-lived read URL for a document, for the student themself or for a staff reviewer.
 *
 * Never a public URL: the bucket is private, and that is deliberate. A permanent link to somebody's
 * National ID is a link that ends up in a chat group a year later, so the URL is minted on demand
 * and expires. Sixty seconds is enough to open it and is short enough that a leaked one is useless.
 *
 * Access is decided by the storage policies — the student's own folder, or migration 014's
 * "application reviewers read documents" for staff. A refusal here is a real refusal, so the caller
 * is told rather than shown a broken link.
 */
export async function signedDocumentUrl(path: string, seconds = 60): Promise<string> {
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, seconds)
  if (error) throw new Error(error.message)
  if (!data?.signedUrl) throw new Error('That document could not be opened.')
  return data.signedUrl
}

/** Opens a signed URL in a new tab. Used by the student and the admin detail page alike. */
export async function openDocument(path: string): Promise<void> {
  const url = await signedDocumentUrl(path)
  window.open(url, '_blank', 'noopener,noreferrer')
}

// ---------------------------------------------------------------------------------------
// Payment proofs (migration 030)
//
// Disbursements and non-cash repayments require evidence. The bucket is private and the storage
// policy only accepts an object inside the uploader's own uid folder, so the path is built from
// values this module controls, never from a typed filename.
// ---------------------------------------------------------------------------------------

export const PAYMENT_PROOF_BUCKET = 'payment-proofs'

export async function uploadPaymentProof(
  userId: string,
  reference: string,
  file: File,
): Promise<string> {
  const problem = fileProblem(file)
  if (problem) throw new Error(problem)

  const ext = EXT_FOR_TYPE[file.type] ?? 'bin'
  const safe = reference.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 24) || 'proof'
  const path = `${userId}/proof-${safe}-${Date.now()}.${ext}`
  const { error } = await supabase.storage.from(PAYMENT_PROOF_BUCKET).upload(path, file, {
    upsert: false,
    contentType: file.type,
    cacheControl: '3600',
  })
  if (error) throw new Error(error.message)
  return path
}

export async function openPaymentProof(path: string): Promise<void> {
  const { data, error } = await supabase.storage.from(PAYMENT_PROOF_BUCKET).createSignedUrl(path, 60)
  if (error) throw new Error(error.message)
  if (!data?.signedUrl) throw new Error('That proof of payment could not be opened.')
  window.open(data.signedUrl, '_blank', 'noopener,noreferrer')
}


// ---------------------------------------------------------------------------------------
// Collateral photographs (migration 038, Module 10)
//
// Staff, not students, upload these: the record is made by a manager and so is its evidence.
// The path's first segment is the APPLICATION id rather than the uploader's uid, because that is
// what the storage policy and save_application_collateral() both check — a photograph attached to
// one application cannot be pointed at another.
// ---------------------------------------------------------------------------------------

export const COLLATERAL_BUCKET = 'collateral-photos'

/** The first path segment must be a uuid, or the path is not one this module will touch. */
export function isApplicationPath(path: string): boolean {
  return /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\//.test(path)
}

export async function uploadCollateralPhoto(applicationId: string, file: File): Promise<string> {
  const problem = fileProblem(file)
  if (problem) throw new Error(problem)

  const ext = EXT_FOR_TYPE[file.type] ?? 'bin'
  const path = `${applicationId}/collateral-${Date.now()}.${ext}`
  const { error } = await supabase.storage.from(COLLATERAL_BUCKET).upload(path, file, {
    upsert: false,
    contentType: file.type,
    cacheControl: '3600',
  })
  if (error) throw new Error(error.message)
  return path
}

export async function openCollateralPhoto(path: string): Promise<void> {
  const { data, error } = await supabase.storage.from(COLLATERAL_BUCKET).createSignedUrl(path, 60)
  if (error) throw new Error(error.message)
  if (!data?.signedUrl) throw new Error('That photograph could not be opened.')
  window.open(data.signedUrl, '_blank', 'noopener,noreferrer')
}

/**
 * Best-effort removal of a photograph after its record has been deleted.
 *
 * The row is gone by then, so a failure here leaves an unreferenced object in a private bucket —
 * visible only to staff, and tidy-able by hand — rather than a row pointing at nothing. Guarded
 * on the path shape because `paths` arrives from the caller.
 */
export async function discardCollateralPhoto(path: string): Promise<void> {
  if (!isApplicationPath(path)) return
  try {
    await supabase.storage.from(COLLATERAL_BUCKET).remove([path])
  } catch {
    // Deliberately swallowed; the record is already gone either way.
  }
}


/**
 * Deletes one object the caller owns, quietly.
 *
 * Only ever called on a path this session uploaded, and ownPaths() is applied again here because a
 * caller that ever assembled the list from somewhere else must not be able to delete another
 * student's documents. Failing to tidy up an orphaned object is harmless; deleting somebody else's
 * is not, so the failure is swallowed rather than surfaced.
 */
export async function discardOwnObjects(userId: string, paths: string[]): Promise<void> {
  const mine = ownPaths(userId, paths)
  if (mine.length === 0) return
  try {
    await supabase.storage.from(BUCKET).remove(mine)
  } catch {
    // Best effort. The superseded object simply stays in the bucket unreferenced.
  }
}
