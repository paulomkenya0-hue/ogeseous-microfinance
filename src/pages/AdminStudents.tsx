import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import Papa from 'papaparse'
import { supabase } from '../lib/supabase'
import { useAdminList } from '../lib/useAdminList'
import { describeError } from '../lib/api'
import { askReason, Badge, Card, Empty, ErrorNote, LoadingBlock, PageHeader, Pager, STATUS_TONE, Table } from '../components/ui'
import { universityName } from '../config/site'

const PAGE_SIZE = 25

type Req = {
  id: string
  university: string
  method: string
  registration_number: string
  form_four_index_number: string
  full_name_provided: string
  status: string
  created_at: string
  rejection_reason: string | null
}

/**
 * One student account and its own verification answer.
 *
 * Read directly from student_profiles rather than through an RPC: is_admin() = MANAGER /
 * SUPER_ADMIN can read the table, and this page is only reachable by those two roles. The
 * columns are the ones the workflow writes — never the NIDA number or the address, which a
 * manager does not need to see to know whether a student has been verified.
 */
type ProfileRow = {
  user_id: string
  full_name: string
  university: string | null
  registration_number: string | null
  verification_status: string
  verified_at: string | null
}

export default function AdminStudents() {
  const [busyId, setBusyId] = useState<string | null>(null)
  const [actionError, setActionError] = useState('')

  const list = useAdminList<Req>(
    (from, to) =>
      supabase
        .from('verification_requests')
        .select('id,university,method,registration_number,form_four_index_number,full_name_provided,status,created_at,rejection_reason', {
          count: 'exact',
        })
        .order('created_at', { ascending: false })
        .range(from, to),
    PAGE_SIZE,
  )

  // The verification answer itself, so a manager can see at a glance who has been confirmed and
  // who has not, without opening an application. Loaded once: the list is small, and a search
  // box over a server-side page would hide rows the manager is looking for.
  const [profiles, setProfiles] = useState<ProfileRow[] | null>(null)
  const [profilesError, setProfilesError] = useState('')
  const [profileQuery, setProfileQuery] = useState('')

  useEffect(() => {
    let active = true
    void (async () => {
      const { data, error } = await supabase
        .from('student_profiles')
        .select(
          'user_id,full_name,university,registration_number,verification_status,verified_at',
        )
        .order('full_name')
        .limit(500)
      if (!active) return
      if (error) setProfilesError(describeError(error))
      else setProfiles((data ?? []) as ProfileRow[])
    })()
    return () => {
      active = false
    }
  }, [])

  const matchingProfiles = (profiles ?? []).filter((p) => {
    const q = profileQuery.trim().toLowerCase()
    if (!q) return true
    return (
      p.full_name.toLowerCase().includes(q) ||
      (p.registration_number ?? '').toLowerCase().includes(q) ||
      universityName(p.university).toLowerCase().includes(q)
    )
  })

  const review = async (id: string, decision: 'VERIFIED' | 'REJECTED') => {
    setActionError('')
    const reason =
      decision === 'REJECTED'
        ? askReason('Reason for rejection (this is shown to the student):')
        : undefined
    if (decision === 'REJECTED' && reason === null) return

    setBusyId(id)
    const { error } = await supabase.rpc('review_verification', {
      p_request_id: id,
      p_decision: decision,
      p_reason: reason ?? null,
    })
    setBusyId(null)

    if (error) {
      // 011 refuses to re-decide a request that has already been reviewed, so this message is
      // worth reading rather than a generic failure.
      setActionError(describeError(error))
      return
    }
    list.reload()
  }

  const [importMsg, setImportMsg] = useState('')
  const [importErr, setImportErr] = useState('')
  const [importing, setImporting] = useState(false)

  const onFile = (file: File) => {
    setImportMsg('')
    setImportErr('')
    setImporting(true)

    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: true,
      complete: async (res) => {
        const headers = res.meta.fields ?? []
        if (!headers.includes('registration_number')) {
          setImporting(false)
          setImportErr('CSV is missing registration_number.')
          return
        }
        const rows = res.data.map((r) => {
          const first = (r.first_name ?? '').trim()
          const middle = (r.middle_name ?? '').trim()
          const last = (r.last_name ?? '').trim()
          const full = (r.full_name ?? '').trim() || [first, middle, last].filter(Boolean).join(' ')
          return {
            ...r,
            registration_number: (r.registration_number ?? '').trim(),
            form_four_index_number: (r.form_four_index_number ?? '').trim(),
            last_name: last || full.split(/\s+/).slice(-1)[0] || '',
            full_name: full,
          }
        }).filter((r) => r.registration_number && r.last_name && r.full_name)
        if (!rows.length) {
          setImporting(false)
          setImportErr('No usable rows: registration_number and student name are required.')
          return
        }
        let imported = 0
        try {
          for (let offset = 0; offset < rows.length; offset += 200) {
            const { data, error } = await supabase.rpc('import_rucu_students', { p_rows: rows.slice(offset, offset + 200) })
            if (error) throw error
            imported += Number(data ?? 0)
            setImportMsg(`Imported ${imported} / ${rows.length} records…`)
          }
          setImportMsg(`Imported or updated ${imported} record(s); skipped ${res.data.length - rows.length} incomplete row(s).`)
        } catch (error) {
          setImportErr(`Import stopped after ${imported} records: ${describeError(error)}`)
        } finally {
          setImporting(false)
        }
      },
      error: () => {
        setImporting(false)
        setImportErr('That file could not be read as CSV.')
      },
    })
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Students"
        subtitle="The RUCU register, every student account and its verification answer. Verification is confirmed either automatically by a register match or by a manager on an application — never by the student themselves."
      />

      <Card
        title="Verification status"
        hint="A manager's decision on an application is recorded here. Applications still waiting for that decision are on the dashboard."
        actions={
          <Link className="btn-outline btn-sm" to="/admin">
            Verification queue
          </Link>
        }
      >
        <ErrorNote error={profilesError} onRetry={() => setProfilesError('')} />

        <input
          className="input mb-3 max-w-sm"
          placeholder="Search by name, registration number or university"
          value={profileQuery}
          onChange={(e) => setProfileQuery(e.target.value)}
          autoComplete="off"
        />

        {profiles === null ? (
          <div className="space-y-2" role="status" aria-label="Loading students">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton h-9 w-full" />
            ))}
          </div>
        ) : matchingProfiles.length === 0 ? (
          <Empty>No student matches that search.</Empty>
        ) : (
          <>
            <Table head={['Student', 'University', 'Reg no.', 'Verified', 'When']}>
              {matchingProfiles.map((p) => (
                <tr key={p.user_id} className="border-b last:border-0">
                  <td className="py-2 pr-3 font-medium text-navy">{p.full_name}</td>
                  <td className="py-2 pr-3">{universityName(p.university)}</td>
                  <td className="py-2 pr-3 font-mono text-xs">{p.registration_number ?? '—'}</td>
                  <td className="py-2 pr-3">
                    <Badge tone={STATUS_TONE[p.verification_status] ?? 'slate'}>
                      {p.verification_status === 'VERIFIED'
                        ? 'Verified'
                        : p.verification_status.replace(/_/g, ' ').toLowerCase()}
                    </Badge>
                  </td>
                  <td className="py-2 pr-3 text-xs text-slate-500">
                    {p.verified_at ? new Date(p.verified_at).toLocaleDateString() : '—'}
                  </td>
                </tr>
              ))}
            </Table>
            <p className="mt-3 text-xs text-slate-500">
              Showing {matchingProfiles.length} of {profiles.length} student
              {profiles.length === 1 ? '' : 's'}.
            </p>
          </>
        )}
      </Card>

      <Card
        title="RUCU student register"
        hint="CSV: registration_number and student name required. Form Four index may be blank and supplied later. Existing registrations are updated."
      >
        <input
          type="file"
          accept=".csv,text/csv"
          className="input"
          disabled={importing}
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void onFile(f)
            e.target.value = ''
          }}
        />
        {importing && <p className="mt-2 text-sm text-slate-500">Importing…</p>}
        {importMsg && <p className="mt-2 text-sm text-green-700">{importMsg}</p>}
        <ErrorNote error={importErr} />
      </Card>

      <Card
        title="Verification requests"
        hint="Approving a request sets the student's status to VERIFIED. Identity details then become staff-managed and can no longer be edited by the student."
      >
        <ErrorNote error={list.error || actionError} onRetry={list.reload} />

        {list.loading ? (
          <LoadingBlock label="Loading" />
        ) : list.rows.length === 0 ? (
          <Empty>No verification requests yet.</Empty>
        ) : (
          <>
            <Table
              head={['Student', 'University', 'Reg no.', 'Method', 'Status', 'Submitted', 'Action']}
            >
              {list.rows.map((r) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="py-2 pr-3">{r.full_name_provided}</td>
                  <td className="py-2 pr-3">{universityName(r.university)}</td>
                  <td className="py-2 pr-3 font-mono text-xs">{r.registration_number}</td>
                  <td className="py-2 pr-3">{r.method === 'RUCU_AUTO' ? 'Auto-matched' : 'Manual'}</td>
                  <td className="py-2 pr-3">
                    <Badge tone={STATUS_TONE[r.status]}>{r.status}</Badge>
                    {r.rejection_reason && (
                      <p className="mt-1 text-xs text-slate-500">{r.rejection_reason}</p>
                    )}
                  </td>
                  <td className="py-2 pr-3 text-xs text-slate-500">
                    {new Date(r.created_at).toLocaleDateString()}
                  </td>
                  <td className="py-2 pr-3">
                    {r.status === 'PENDING' ? (
                      <div className="flex gap-2">
                        <button
                          className="btn-primary px-3 py-1 text-xs"
                          disabled={busyId === r.id}
                          onClick={() => void review(r.id, 'VERIFIED')}
                        >
                          Approve
                        </button>
                        <button
                          className="btn-danger btn-sm"
                          disabled={busyId === r.id}
                          onClick={() => void review(r.id, 'REJECTED')}
                        >
                          Reject
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-500">Reviewed</span>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
            {list.pageable && (
              <Pager page={list.page} count={list.count} pageSize={PAGE_SIZE} onPage={list.setPage} />
            )}
          </>
        )}
      </Card>
    </div>
  )
}