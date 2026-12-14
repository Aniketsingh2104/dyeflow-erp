// Types for the 'qrcode' package (Lab dip cards, E7) — only what DyeFlow uses,
// so no separate @types package is needed.
declare module 'qrcode' {
  interface QRCodeToStringOptions { type?: 'svg' | 'utf8' | 'terminal'; margin?: number; width?: number; errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H'; color?: { dark?: string; light?: string } }
  export function toString(text: string, options?: QRCodeToStringOptions): Promise<string>
  const _default: { toString: typeof toString }
  export default _default
}
