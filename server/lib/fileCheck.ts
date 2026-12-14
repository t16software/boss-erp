/**
 * Upload content check — a file must really be what its name says.
 *
 * Blocks "script uploads": an HTML / SVG / JavaScript / PHP page or a program renamed to
 * .pdf, .png, .docx … is refused whatever extension or MIME type the browser reported.
 * Binary formats must start with their signature bytes; text formats (CSV / TXT) must not
 * contain markup or a script header.
 */
import { RuleError } from './sales-rules.js'

const startsWith = (buf: Buffer, ...sig: number[]) => sig.every((b, i) => buf[i] === b)
const ascii = (buf: Buffer, s: string, at = 0) => buf.subarray(at, at + s.length).toString('latin1') === s

/** Signature bytes per extension (Office 2007+ files are ZIP archives) */
const SIGNATURES: Record<string, (b: Buffer) => boolean> = {
  pdf:  b => ascii(b, '%PDF-') || b.subarray(0, 1024).toString('latin1').includes('%PDF-'),
  png:  b => startsWith(b, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
  jpg:  b => startsWith(b, 0xff, 0xd8, 0xff),
  jpeg: b => startsWith(b, 0xff, 0xd8, 0xff),
  gif:  b => ascii(b, 'GIF87a') || ascii(b, 'GIF89a'),
  webp: b => ascii(b, 'RIFF') && ascii(b, 'WEBP', 8),
  docx: b => startsWith(b, 0x50, 0x4b, 0x03, 0x04),
  xlsx: b => startsWith(b, 0x50, 0x4b, 0x03, 0x04),
  pptx: b => startsWith(b, 0x50, 0x4b, 0x03, 0x04),
  // Legacy Office: OLE compound file
  doc:  b => startsWith(b, 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1),
  xls:  b => startsWith(b, 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1),
  ppt:  b => startsWith(b, 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1),
}

/** Markup / script that a browser or shell would run */
const ACTIVE_TEXT = /<\s*(script|html|body|iframe|object|embed|svg|meta|link|style|form|img[^>]+on\w+\s*=)|<\?php|<%|javascript:|^#!/i

/** Executables and scripts recognised by their first bytes */
function looksExecutable(b: Buffer): boolean {
  return ascii(b, 'MZ')                                   // Windows .exe / .dll
    || startsWith(b, 0x7f, 0x45, 0x4c, 0x46)              // Linux ELF
    || startsWith(b, 0xcf, 0xfa, 0xed, 0xfe) || startsWith(b, 0xfe, 0xed, 0xfa, 0xcf) // macOS Mach-O
    || ascii(b, '#!')                                     // shell / python … script
}

/**
 * Throws a RuleError (400) when the content does not match the extension or is active content.
 * `ext` is the lower-case extension without the dot.
 */
export function assertSafeUpload(buf: Buffer, ext: string): void {
  const bad = () => new RuleError(`This file isn't a valid .${ext} file — it may be renamed or damaged. Upload the original file.`)
  if (looksExecutable(buf)) throw new RuleError('Programs and scripts can\'t be uploaded.')
  const sig = SIGNATURES[ext]
  if (sig) {
    if (!sig(buf)) throw bad()
    return
  }
  // Text formats: must be text and must not carry markup or scripts
  const head = buf.subarray(0, 64 * 1024).toString('utf8')
  if (head.includes('\u0000')) throw bad()
  if (ACTIVE_TEXT.test(head)) throw new RuleError('The file contains web page or script code, which can\'t be uploaded.')
}

/** For formats without a content check (e.g. WhatsApp video / audio): just refuse programs and scripts */
export function assertNotProgram(buf: Buffer): void {
  if (looksExecutable(buf)) throw new RuleError('Programs and scripts can\'t be uploaded.')
}

/** Extensions assertSafeUpload can check */
export const CHECKABLE = new Set([...Object.keys(SIGNATURES), 'csv', 'txt'])
