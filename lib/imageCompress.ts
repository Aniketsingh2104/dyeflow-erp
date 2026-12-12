/**
 * lib/imageCompress.ts — make a photo small before it is uploaded (browser).
 *
 * The longest side is brought down to 1600 px and the picture is saved as
 * WebP at quality 0.85 (JPEG 0.88 where the browser can't write WebP). A 4–6 MB
 * phone photo becomes ~200–400 KB with shade and texture still clear. A photo
 * that is already small is kept as it is. Phone photos are turned upright.
 */
export async function compressImage(file: File, maxSide = 1600, quality = 0.85): Promise<Blob> {
  const img = await loadImage(file)
  const w0 = img.width, h0 = img.height
  const scale = Math.min(1, maxSide / Math.max(w0, h0))
  const okType = ['image/webp', 'image/jpeg', 'image/png'].includes(file.type)
  if (scale === 1 && okType && file.size <= 400 * 1024) { close(img); return file }
  const w = Math.max(1, Math.round(w0 * scale)), h = Math.max(1, Math.round(h0 * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h)          // transparent PNG → white, not black
  ctx.drawImage(img as any, 0, 0, w, h)
  close(img)
  let blob = await toBlob(canvas, 'image/webp', quality)
  if (!blob || blob.type !== 'image/webp') blob = await toBlob(canvas, 'image/jpeg', 0.88)
  if (!blob) throw new Error('This image could not be read.')
  return okType && blob.size >= file.size ? file : blob
}

type Loaded = ImageBitmap | HTMLImageElement
async function loadImage(file: File): Promise<Loaded> {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' } as any) } catch {}
  }
  const url = URL.createObjectURL(file)
  try {
    return await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('This file is not an image the browser can open (use JPG / PNG).')); i.src = url
    })
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000) }
}
const close = (i: Loaded) => { try { (i as ImageBitmap).close?.() } catch {} }
const toBlob = (c: HTMLCanvasElement, type: string, q: number) => new Promise<Blob | null>(r => c.toBlob(r, type, q))

export const imageUrl = (path: string | null | undefined) => path ? `/api/lab/image?path=${encodeURIComponent(path)}` : ''
export const fmtKB = (n: number) => n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`
