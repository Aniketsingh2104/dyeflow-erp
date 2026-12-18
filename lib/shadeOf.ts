/**
 * lib/shadeOf.ts — the shade (Light / Medium / Dark / Extra Dark) of a colour,
 * from Setup → Shade Master. Used by the machine sheet: Run Numbering goes
 * through the shades in a cycle.
 *
 * Matching ignores case and extra spaces. When the full name is not in Shade
 * Master, it tries again without codes ("CHOCOLATE CKU-13197" → "chocolate")
 * and each part of a "A/B" name ("QUITE SHADE/ GREY" → "grey"). Only when
 * nothing matches is the shade guessed from words in the name — marked
 * guess: true so the sheet can ask for the colour to be added to Shade Master.
 */
export const SHADES = ['Light', 'Medium', 'Dark', 'Extra Dark'] as const
const norm = (s: any) => String(s ?? '').toLowerCase().replace(/\s+/g, ' ').trim()

/** Shade Master group text → one of SHADES (anything else → null) */
export function cleanShade(g: any): string | null {
  const s = norm(g).replace(/[^a-z ]/g, '')
  if (!s) return null
  if (s.startsWith('extra') || s === 'xdark' || s === 'very dark') return 'Extra Dark'
  if (s.startsWith('dark')) return 'Dark'
  if (s.startsWith('med')) return 'Medium'
  if (s.startsWith('light') || s.startsWith('lite') || s === 'white') return 'Light'
  return null
}

export type ShadeIndex = Map<string, string>
export function buildShadeIndex(rows: { shade_name?: string; shade_group?: string }[] | null | undefined): ShadeIndex {
  const m: ShadeIndex = new Map()
  for (const r of rows || []) { const k = norm(r.shade_name), g = cleanShade(r.shade_group); if (k && g) m.set(k, g) }
  return m
}

/** The old rule: words in the colour name (used only when Shade Master has no match) */
export function guessShade(color: string): string {
  const c = norm(color)
  if (/(black|navy|dark|deep)/.test(c)) return 'Dark'
  if (/(white|bleach|optical|light|pale|cream|beige|pastel|rfd)/.test(c)) return 'Light'
  return 'Medium'
}

export function shadeOf(color: string, idx: ShadeIndex): { shade: string; guess: boolean } {
  const full = norm(color)
  if (!full) return { shade: 'Medium', guess: true }
  const tries = [full]
  const noCodes = norm(full.split(' ').filter(w => !/\d/.test(w)).join(' '))   // drop "CKU-13197", "M-5031", "P-812" …
  if (noCodes && noCodes !== full) tries.push(noCodes)
  for (const part of full.split('/').map(norm).filter(Boolean)) if (!tries.includes(part)) tries.push(part)
  for (const t of tries) { const g = idx.get(t); if (g) return { shade: g, guess: false } }
  return { shade: guessShade(full), guess: true }
}

/** Run Numbering cycle position: Light 1 · Medium 2 · Dark 3 · Extra Dark 4 */
export const shadeRank = (shade: string) => { const i = (SHADES as readonly string[]).indexOf(shade); return i < 0 ? 99 : i + 1 }
