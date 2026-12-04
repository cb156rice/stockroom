// The extractions list (data/extractions.csv in the private repo) and the last Check (data/preview.json).
import { parseCsv } from './csv'

export const COLUMNS = [
  'RowID', 'SourcePDF', 'ScanDate', 'Location', 'Name', 'NetID',
  'DryIceCode', 'DryIceQty', 'LN2Code', 'LN2Qty',
  'Status', 'RoutedAt', 'Notes', 'IssueID', 'IssuedBy',
] as const
export type Column = typeof COLUMNS[number]
export type Row = Record<Column, string>

export const EXTRACTIONS = 'data/extractions.csv'
export const PREVIEW = 'data/preview.json'

export function parseRows(text: string): Row[] {
  const [header, ...rows] = parseCsv(text)
  if (!header) return []
  return rows.map(r => Object.fromEntries(COLUMNS.map(c => [c, (r[header.indexOf(c)] ?? '').trim()])) as Row)
}

const cell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
export function toCsv(rows: Row[]): string {
  return [COLUMNS.join(','), ...rows.map(r => COLUMNS.map(c => cell(r[c] ?? '')).join(','))].join('\n') + '\n'
}

export const isWaiting = (r: Row) => !r.Status
export const NEEDS_ATTENTION = ['No Account', 'No Fund', 'Needs Review']
export const SET_ASIDE = ['Skipped', 'Duplicate']

export const LOCATIONS = ['BRC', "O'Connor"]
/** Item codes are fixed by location (same rule as the desktop scanner). */
export function itemCodes(location: string): { dry: string; ln2: string } {
  return location.trim().toUpperCase() === 'BRC' ? { dry: '22310', ln2: '35296' } : { dry: '22305', ln2: '35295' }
}

/** Applies an edit and keeps the item code columns in step with Location and the quantities. */
export function withEdit(row: Row, edit: Partial<Row>): Row {
  const r = { ...row, ...edit }
  const codes = itemCodes(r.Location)
  r.DryIceCode = Number(r.DryIceQty) > 0 ? codes.dry : ''
  r.LN2Code = Number(r.LN2Qty) > 0 ? codes.ln2 : ''
  return r
}

export interface PreviewRow {
  /** The values the Check saw; if any differ now, the row was edited and needs a new Check. */
  checked: Partial<Row>
  bucket: 'post' | 'no_account' | 'no_fund' | 'review'
  customerId: string
  fund: string
  items: string
  reason: string
}
export interface Preview { checkedAt: string; rows: Record<string, PreviewRow> }

/** The Check result for a row, if the row hasn't been edited since. */
export function checkFor(preview: Preview | null, row: Row): PreviewRow | null {
  const p = preview?.rows[row.RowID]
  if (!p) return null
  const same = (Object.keys(p.checked) as Column[]).every(k => (p.checked[k] ?? '') === (row[k] ?? ''))
  return same ? p : null
}

const NETID = /^[A-Za-z]{1,5}\d{1,4}$/
export const isNetId = (s: string) => NETID.test(s.trim())
/** ab12@rice.edu → AB12 */
export function netIdFromEmail(email: string | null): string {
  const local = (email ?? '').split('@')[0]
  return isNetId(local) ? local.toUpperCase() : ''
}

/** A safe file name for incoming/: date and time first, then the original name. */
export function uploadName(original: string, now = new Date()): string {
  const stamp = now.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-')
  const base = original.replace(/\.pdf$/i, '').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'scan'
  return `${stamp}_${base}.pdf`
}
