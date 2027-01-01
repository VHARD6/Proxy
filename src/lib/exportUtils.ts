/**
 * CSV / Excel-compatible export utilities with RFC-4180 escaping,
 * UTF-8 BOM (for Excel), and formula-injection neutralization.
 */

const FORMULA_PREFIX = /^[=+\-@\t\r]/

export function neutralizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value)
  const safe = FORMULA_PREFIX.test(raw) ? `'${raw}` : raw
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`
  }
  return safe
}

export function buildCsvContent(headers: string[], rows: unknown[][]): string {
  const lines = [
    headers.map(neutralizeCsvCell).join(','),
    ...rows.map(row => row.map(neutralizeCsvCell).join(',')),
  ]
  // UTF-8 BOM ensures Microsoft Excel opens Unicode names cleanly
  return '\uFEFF' + lines.join('\r\n')
}

export function downloadCsvFile(filename: string, headers: string[], rows: unknown[][]): void {
  const csv = buildCsvContent(headers, rows)
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename.endsWith('.csv') ? filename : `${filename}.csv`
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
