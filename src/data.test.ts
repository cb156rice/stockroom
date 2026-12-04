import { describe, expect, it } from 'vitest'
import { checkFor, netIdFromEmail, parseRows, toCsv, uploadName, withEdit, type Preview, type Row } from './data'

const csv = 'RowID,SourcePDF,ScanDate,Location,Name,NetID,DryIceCode,DryIceQty,LN2Code,LN2Qty,Status,RoutedAt,Notes,IssueID,IssuedBy\n'
  + '1,a.pdf,2026-12-04,BRC,"Lee, Ann",AL1,22310,5,,,,,,,\n'

describe('rows', () => {
  it('round-trips through CSV, including commas in names', () => {
    const rows = parseRows(csv)
    expect(rows[0].Name).toBe('Lee, Ann')
    expect(toCsv(rows)).toBe(csv)
  })
  it('keeps item codes in step with edits', () => {
    const r = parseRows(csv)[0]
    const e = withEdit(r, { Location: "O'Connor", DryIceQty: '', LN2Qty: '3' })
    expect([e.DryIceCode, e.LN2Code]).toEqual(['', '35295'])
  })
  it('drops a Check result once the row is edited', () => {
    const r = parseRows(csv)[0]
    const preview: Preview = { checkedAt: '', rows: { '1': { checked: { Location: 'BRC', NetID: 'AL1', DryIceQty: '5', LN2Qty: '' }, bucket: 'post', customerId: 'AL1', fund: 'F1', items: '', reason: '' } } }
    expect(checkFor(preview, r)?.bucket).toBe('post')
    expect(checkFor(preview, { ...r, NetID: 'AL2' } as Row)).toBeNull()
  })
})

describe('helpers', () => {
  it('reads a NetID from a Rice email', () => {
    expect(netIdFromEmail('cb156@rice.edu')).toBe('CB156')
    expect(netIdFromEmail('first.last@rice.edu')).toBe('')
    expect(netIdFromEmail(null)).toBe('')
  })
  it('makes safe upload names', () => {
    expect(uploadName('Dec 4 scans (2).PDF', new Date('2026-12-04T15:43:00Z'))).toBe('20261204-1543_Dec_4_scans_2.pdf')
  })
})
