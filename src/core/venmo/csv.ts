import { FileError } from '../statement.ts'

/** Reads CSV where quoted values may hold commas, line breaks and doubled quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  const value = /(?:"((?:[^"]|"")*)"|((?:[^",\r\n][^,\r\n]*)?))(,|\r\n|\r|\n|$)/y
  while (value.lastIndex < text.length) {
    const m = value.exec(text)
    if (!m) throw new FileError('This CSV is damaged or cut off: a quoted value never ends.')
    row.push((m[1]?.replaceAll('""', '"') ?? m[2]!).trim())
    if (m[3] === ',') {
      if (value.lastIndex < text.length) continue
      row.push('')
    }
    rows.push(row)
    row = []
  }
  return rows
}
