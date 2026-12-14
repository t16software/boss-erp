/**
 * Phone numbers: always 10 digits, shown and saved with the +91 country prefix
 * ("+91 9876543210"). The prefix is not part of the 10 digits.
 */
export const PHONE_PREFIX = '+91'
export const PHONE_DIGITS = 10

/**
 * The 10-digit number inside any typed / pasted / stored form:
 * "+91 98765 43210", "+91-98400-00000", "098765 43210", "9876543210" → "9876543210".
 */
export function phoneDigits(value: string | null | undefined): string {
  let d = String(value ?? '').replace(/\D/g, '')
  if (d.length > PHONE_DIGITS && d.startsWith('91')) d = d.slice(2)
  if (d.length > PHONE_DIGITS && d.startsWith('0')) d = d.slice(1)
  return d.slice(0, PHONE_DIGITS)
}

/** Stored form: "+91 9876543210" ('' when empty) */
export const formatPhone = (digits: string): string => (digits ? `${PHONE_PREFIX} ${digits}` : '')

/** A complete number: exactly 10 digits after the prefix */
export const isPhone = (value: string | null | undefined): boolean => phoneDigits(value).length === PHONE_DIGITS
