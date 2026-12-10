/**
 * Organisation logo upload: checks the type, size and shape, and keeps the stored image small.
 * The logo is shown on its own (no name beside it) in the top bar / sidebar, so it must be
 * square or a landscape rectangle — tall or very thin strip images don't fit that space.
 */
export const LOGO_MAX_BYTES = 500 * 1024
const LOGO_MAX_PX = 512
/** width ÷ height allowed: square (≈1:1) up to a 4:1 wordmark */
const MIN_RATIO = 0.9
const MAX_RATIO = 4

export const LOGO_SHAPE_HINT = 'Square or landscape rectangle (up to 4:1) · PNG, JPG, WebP or SVG · under 500 KB'

function shapeError(w: number, h: number): string | null {
  if (!w || !h) return null   // SVG without a set size — can't measure, allowed
  const r = w / h
  if (r < MIN_RATIO) return `This logo is taller than it is wide (${w}×${h} px). Please use a square or landscape (rectangle) logo.`
  if (r > MAX_RATIO) return `This logo is too wide and thin (${w}×${h} px). Please use a square logo or a rectangle no wider than 4:1.`
  return null
}

/** Read an uploaded logo as a data URL (raster images over 512 px are scaled down, keeping transparency) */
export function readLogo(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) {
      reject(new Error('Please choose a PNG, JPG, WebP or SVG image.')); return
    }
    const isSvg = file.type === 'image/svg+xml'
    if (isSvg && file.size > LOGO_MAX_BYTES) { reject(new Error('Logo must be under 500 KB.')); return }
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Could not read the file.'))
    reader.onload = () => {
      const dataUrl = reader.result as string
      const img = new Image()
      img.onerror = () => reject(new Error('That file is not a valid image.'))
      img.onload = () => {
        const bad = shapeError(img.naturalWidth, img.naturalHeight)
        if (bad) { reject(new Error(bad)); return }
        if (isSvg) { resolve(dataUrl); return }
        const scale = Math.min(1, LOGO_MAX_PX / Math.max(img.naturalWidth, img.naturalHeight))
        if (scale === 1 && file.size <= LOGO_MAX_BYTES) { resolve(dataUrl); return }
        const canvas = document.createElement('canvas')
        canvas.width  = Math.max(1, Math.round(img.naturalWidth * scale))
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
        canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
        const out = canvas.toDataURL('image/png')
        if (out.length > LOGO_MAX_BYTES * 1.37) reject(new Error('Logo is too detailed — please use a smaller image (under 500 KB).'))
        else resolve(out)
      }
      img.src = dataUrl
    }
    reader.readAsDataURL(file)
  })
}
