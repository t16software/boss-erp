/**
 * The latest value of a prop (usually a callback such as onError) without making an effect re-run when it changes.
 * Pages get onError / onSuccess as new functions on every render of App — an effect that loads a form and lists
 * them as dependencies would run again after every toast and reset what is being typed.
 */
import { useEffect, useRef } from 'react'

export function useLatest<T>(value: T) {
  const ref = useRef(value)
  useEffect(() => { ref.current = value })
  return ref
}
