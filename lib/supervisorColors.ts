/**
 * lib/supervisorColors.ts — one colour per supervisor, the same on the
 * Supervisors overview and on each supervisor's own page (by the supervisor's
 * place in the Supervisor Master list).
 */
export const SUP_PALETTE = [
  '#185FA5', '#7C3AED', '#059669', '#D97706',
  '#DC2626', '#0891B2', '#65A30D', '#DB2777',
]
export function supColor(name: string, all: string[]): string {
  const i = all.indexOf(name)
  return i >= 0 ? SUP_PALETTE[i % SUP_PALETTE.length] : '#6B7280'
}
