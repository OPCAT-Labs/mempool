// Keep identifiers intact and neutralize spreadsheet formula prefixes in text.
// Unexpected API values should only leave their own cell blank.
export function csvCell(value: unknown): string {
  if (typeof value === 'number') {return Number.isFinite(value) ? String(value) : '';}
  if (typeof value !== 'string') {return '';}
  const safe = /^[\s]*[=+@-]/.test(value) ? '\'' + value : value;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export function saveCsv(file: string, rows: (string | number | null | undefined)[][]): void {
  const csv = rows.map(row => row.map(csvCell).join(',')).join('\r\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  link.download = file;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
