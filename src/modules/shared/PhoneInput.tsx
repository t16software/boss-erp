import type { InputHTMLAttributes } from 'react'
import { PHONE_PREFIX, PHONE_DIGITS, phoneDigits, formatPhone } from '../../services/phone'

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type' | 'maxLength'> & {
  value: string | null | undefined
  /** Receives the stored form ("+91 9876543210", or '' when cleared) as `e.target.value` */
  onChange: (e: { target: { value: string } }) => void
}

/**
 * Phone field (app standard): a fixed +91 prefix and exactly 10 digits. Typing is limited to
 * digits; a pasted "+91 98765 43210" or "098765 43210" is reduced to its 10 digits.
 */
export default function PhoneInput({ value, onChange, className, placeholder, ...rest }: Props) {
  return (
    <span className="phone-input">
      <span className="phone-prefix" aria-hidden>{PHONE_PREFIX}</span>
      <input
        {...rest}
        type="tel"
        inputMode="numeric"
        autoComplete="tel-national"
        className={className}
        value={phoneDigits(value)}
        placeholder={placeholder ?? '98765 43210'}
        aria-label={rest['aria-label'] ?? `Phone number, ${PHONE_DIGITS} digits`}
        onChange={e => {
          const raw = e.target.value
          // Typing past 10 digits is ignored (a paste such as "+91 98765 43210" is still normalised)
          if (/^\d+$/.test(raw) && raw.length > PHONE_DIGITS && phoneDigits(value).length === PHONE_DIGITS) return
          onChange({ target: { value: formatPhone(phoneDigits(raw)) } })
        }}
      />
    </span>
  )
}
