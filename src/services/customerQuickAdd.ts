/**
 * Adding a customer from wherever one is picked (sales documents): the "+ Add customer" option in the search
 * list opens a short form (shared/QuickCustomer.tsx). App sets whether this user may create customers
 * (Customers → Create) and adds a new customer to its list when one is announced here.
 */
import type { Customer } from '../types/trade'

let allowed = false
export const setCustomerCreateAllowed = (v: boolean) => { allowed = v }
export const customerCreateAllowed = () => allowed

export const CUSTOMER_CREATED = 'boss:customer-created'
/** A customer was just created (saved on the server) — App adds it to the list every screen uses */
export const announceCustomer = (c: Customer) => window.dispatchEvent(new CustomEvent<Customer>(CUSTOMER_CREATED, { detail: c }))
