/** Parses CSV text (RFC 4180: quoted fields, doubled quotes, commas and newlines inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++ } else quoted = false
      } else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field); field = ''
      if (row.length > 1 || row[0] !== '') rows.push(row)
      row = []
    } else field += c
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows
}

export interface Person { id: string; name: string; email: string; building: string; fund: string }

/** roster.csv → people. Columns: CustomerID, Name, Email, Building, AccountNbr. */
export function parseRoster(text: string): Person[] {
  const [header, ...rows] = parseCsv(text)
  if (!header) return []
  const col = (n: string) => header.indexOf(n)
  const [id, name, email, building, fund] = ['CustomerID', 'Name', 'Email', 'Building', 'AccountNbr'].map(col)
  if (id < 0 || name < 0) throw new Error('roster.csv has unexpected columns.')
  const at = (r: string[], i: number) => (i >= 0 ? r[i] ?? '' : '').trim()
  return rows.map(r => ({ id: at(r, id), name: at(r, name), email: at(r, email), building: at(r, building), fund: at(r, fund) }))
}

/** What changed between two rosters, for the message after a refresh. */
export function rosterChanges(before: Person[], after: Person[]) {
  const old = new Map(before.map(p => [p.id, p]))
  const now = new Map(after.map(p => [p.id, p]))
  let added = 0, removed = 0, fundChanged = 0
  for (const [id, p] of now) {
    const o = old.get(id)
    if (!o) added++
    else if (o.fund !== p.fund) fundChanged++
  }
  for (const id of old.keys()) if (!now.has(id)) removed++
  return { added, removed, fundChanged }
}
