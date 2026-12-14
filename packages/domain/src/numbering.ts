/** Formats a document number such as JV-2026-0045 from a counter value. */
export function formatDocumentNumber(prefix: string, value: number | bigint, padding = 4, year?: number): string {
  const digits = String(value).padStart(padding, '0');
  return year ? `${prefix}-${year}-${digits}` : `${prefix}-${digits}`;
}
