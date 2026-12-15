/**
 * Phone numbers: always 10 digits, shown and saved with the +91 country prefix
 * ("+91 9876543210"). The prefix is not part of the 10 digits.
 */
export const PHONE_PREFIX = '+91'
export const PHONE_DIGITS = 10

/**
 * The 10-digit number inside any typed / pasted / stored form:
 * "+91 98765 43210", "+91-98400-00000", "098765 43210", "9876543210" → "9876543210".
 *
 * A written "+91" (or "0091") prefix is always removed first, whatever the length — the field
 * stores a partly typed number as "+91 98", and those prefix digits must not be read back as
 * part of the number. Without a written prefix, a leading 91 / 0 is only dropped when there are
 * more than 10 digits (so a number that itself starts with 91, e.g. 9198765432, stays intact).
 */
export function phoneDigits(value: string | null | undefined): string {
  const s = String(value ?? '').trim()
  let d = s.replace(/\D/g, '')
  if (/^(\+|00)[\s-]*91/.test(s)) d = d.replace(/^(00)?91/, '')
  else {
    if (d.length > PHONE_DIGITS && d.startsWith('91')) d = d.slice(2)
    if (d.length > PHONE_DIGITS && d.startsWith('0')) d = d.slice(1)
  }
  return d.slice(0, PHONE_DIGITS)
}

/** Stored form: "+91 9876543210" ('' when empty) */
export const formatPhone = (digits: string): string => (digits ? `${PHONE_PREFIX} ${digits}` : '')

/** A complete number: exactly 10 digits after the prefix */
export const isPhone = (value: string | null | undefined): boolean => phoneDigits(value).length === PHONE_DIGITS
