import { describe, expect, it } from 'vitest'
import { dateStamp, safeFileName, toCsv } from './csv'

describe('toCsv', () => {
  it('uses the given fields as the column order', () => {
    const rows = [{ student: 'Amina', phone: '0712345678', outstanding: 150000 }]
    expect(toCsv(rows, ['student', 'phone', 'outstanding'])).toBe(
      'student,phone,outstanding\nAmina,0712345678,150000',
    )
  })

  it('quotes a value that contains a comma instead of splitting the column', () => {
    const rows = [{ name: 'Kimaro, Joseph', university: 'RUCU' }]
    expect(toCsv(rows, ['name', 'university'])).toBe('name,university\n"Kimaro, Joseph",RUCU')
  })

  it('quotes a value that contains a newline', () => {
    const rows = [{ note: 'line one\nline two' }]
    expect(toCsv(rows, ['note'])).toBe('note\n"line one\nline two"')
  })

  it('escapes a quote by doubling it', () => {
    const rows = [{ note: 'he said "no"' }]
    expect(toCsv(rows, ['note'])).toBe('note\n"he said ""no"""')
  })

  it('renders null and undefined as empty cells rather than the words', () => {
    const rows = [{ phone: null, email: undefined }]
    expect(toCsv(rows, ['phone', 'email'])).toBe('phone,email\n,')
  })

  it('serialises numbers without quotes so the column stays numeric in a spreadsheet', () => {
    const rows = [{ outstanding: 250000.5 }]
    expect(toCsv(rows, ['outstanding'])).toBe('outstanding\n250000.5')
  })

  it('returns just the header for an empty result set', () => {
    expect(toCsv([], ['a', 'b'])).toBe('a,b')
  })

  it('returns an empty string when there is neither data nor a column list', () => {
    expect(toCsv([])).toBe('')
  })
})

describe('safeFileName', () => {
  it('keeps a plain report name readable', () => {
    expect(safeFileName('Portfolio ageing')).toBe('portfolio-ageing')
  })

  it('strips path separators and other characters a filesystem rejects', () => {
    expect(safeFileName('arrears/report: 2026?')).toBe('arrears-report-2026')
  })

  it('collapses runs of replaced characters', () => {
    expect(safeFileName('a  /\\ b')).toBe('a-b')
  })

  it('trims the dashes left at either end', () => {
    expect(safeFileName('  ---report---  ')).toBe('report')
  })

  it('falls back to a usable name rather than an empty one', () => {
    expect(safeFileName('   ')).toBe('export')
    expect(safeFileName('///')).toBe('export')
  })

  it('never produces a name that starts with a dot or a dash', () => {
    expect(safeFileName('.hidden')).toBe('hidden')
    expect(safeFileName('---report')).toBe('report')
  })
})

describe('dateStamp', () => {
  it('is zero-padded and local', () => {
    expect(dateStamp(new Date(2026, 0, 5))).toBe('2026-01-05')
    expect(dateStamp(new Date(2026, 11, 31))).toBe('2026-12-31')
  })
})
