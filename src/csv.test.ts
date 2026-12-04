import { describe, expect, it } from 'vitest'
import { parseCsv, parseRoster, rosterChanges } from './csv'

describe('parseCsv', () => {
  it('handles quotes, commas, doubled quotes and CRLF', () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\r\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"']])
  })
  it('handles a missing final newline and empty fields', () => {
    expect(parseCsv('a,,c\n1,2,')).toEqual([['a', '', 'c'], ['1', '2', '']])
  })
})

describe('parseRoster', () => {
  const csv = 'CustomerID,Name,Email,Building,AccountNbr\nab1,"Lee, Ann",a@x.edu,BRC,F1\ncd2,Bo,,,\n'
  it('reads people by column name', () => {
    expect(parseRoster(csv)).toEqual([
      { id: 'ab1', name: 'Lee, Ann', email: 'a@x.edu', building: 'BRC', fund: 'F1' },
      { id: 'cd2', name: 'Bo', email: '', building: '', fund: '' },
    ])
  })
  it('counts changes', () => {
    const a = parseRoster(csv)
    const b = [{ ...a[0], fund: 'F2' }, { id: 'ef3', name: 'New', email: '', building: '', fund: '' }]
    expect(rosterChanges(a, b)).toEqual({ added: 1, removed: 1, fundChanged: 1 })
  })
})
