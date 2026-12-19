/**
 * lib/colPrefs.ts — column choices (shown / hidden, widths) kept per USER and
 * per PAGE on this computer. Each FMS process sheet is its own page here:
 * hiding "Machine" on Heat-Set does not hide it on Dyeing, and one user's
 * choice never changes another user's.
 */
function userName(): string {
  try { return JSON.parse(localStorage.getItem('dyeflow_session') || '{}')?.username || 'guest' } catch { return 'guest' }
}
export const colPrefKey = (page: string) => `dfcols:${userName()}:${page}`
export function loadColPrefs<T>(page: string): T | null {
  try { const s = localStorage.getItem(colPrefKey(page)); return s ? JSON.parse(s) as T : null } catch { return null }
}
export function saveColPrefs(page: string, value: any) {
  try { localStorage.setItem(colPrefKey(page), JSON.stringify(value)) } catch {}
}
export function clearColPrefs(page: string) {
  try { localStorage.removeItem(colPrefKey(page)) } catch {}
}
