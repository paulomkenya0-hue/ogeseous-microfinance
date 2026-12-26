import Papa from 'papaparse'

/**
 * CSV export for the reports page.
 *
 * Papaparse is already a dependency (the register import on /admin/students reads with it), so
 * exporting is the same library in the other direction rather than a hand-rolled joiner — which
 * is what makes a value containing a comma, a quote or a newline come out correct instead of
 * quietly corrupting the column.
 */

/** Serialises rows to CSV. `fields` fixes the column order; without it Papaparse uses the keys. */
export function toCsv(rows: readonly Record<string, unknown>[], fields?: string[]): string {
  if (rows.length === 0) return fields ? fields.join(',') : ''
  // `newline` is pinned rather than left to Papaparse's default (\r\n): the output is compared in
  // tests and read by other tools, and one predictable line ending beats two that are both valid.
  return Papa.unparse(rows as Record<string, unknown>[], {
    newline: '\n',
    ...(fields ? { columns: fields } : {}),
  })
}

/**
 * A filename that survives a Windows filesystem and still reads.
 *
 * Everything that is not a letter, a digit, a dot, a dash or an underscore becomes a dash, runs
 * collapse, and the result is lowercased so two exports of the same report differ only by date.
 * An empty result is not an error: it falls back to a name rather than producing a file called
 * ".csv" that no file manager will reopen.
 */
export function safeFileName(name: string): string {
  const base = name
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    // Leading dots would make ".csv" the whole extension and the file a hidden one on POSIX;
    // trailing dots and dashes are stripped by Windows instead of being kept.
    .replace(/^[.-]+|[.-]+$/g, '')
    .toLowerCase()
  return base || 'export'
}

/** Today as YYYY-MM-DD, in local time — the date the person taking the export is looking at. */
export function dateStamp(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * Hands the file to the browser.
 *
 * The BOM is deliberate: without it Excel reads UTF-8 as the system code page and turns a name
 * with a diacritic into mojibake. The object URL is revoked after the click has had a chance to
 * start the download — revoking synchronously cancels it in some browsers.
 */
export function downloadCsv(
  name: string,
  rows: readonly Record<string, unknown>[],
  fields?: string[],
): void {
  const csv = toCsv(rows, fields)
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)

  const link = document.createElement('a')
  link.href = url
  link.download = `${safeFileName(name)}-${dateStamp()}.csv`
  document.body.appendChild(link)
  link.click()
  link.remove()

  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
