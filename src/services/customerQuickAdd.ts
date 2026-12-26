/**
 * Adding a customer from wherever one is picked (sales documents): the "+ Add customer" option in the search
 * list opens a short form (shared/QuickCustomer.tsx). App sets whether this user may create customers
 * (Customers → Create) and adds a new customer to its list when one is announced here.
 */
import type { Customer, Product, Vendor } from '../types/trade'

let allowed = false
export const setCustomerCreateAllowed = (v: boolean) => { allowed = v }
export const customerCreateAllowed = () => allowed

export const CUSTOMER_CREATED = 'boss:customer-created'
/** A customer was just created (saved on the server) — App adds it to the list every screen uses */
export const announceCustomer = (c: Customer) => window.dispatchEvent(new CustomEvent<Customer>(CUSTOMER_CREATED, { detail: c }))

// ── Vendors and products: the same "+ Add" wherever one is picked (shared/QuickCustomer.tsx, shared/QuickProduct.tsx) ──

let vendorAllowed = false, productAllowed = false
export const setVendorCreateAllowed = (v: boolean) => { vendorAllowed = v }
export const vendorCreateAllowed = () => vendorAllowed
export const setProductCreateAllowed = (v: boolean) => { productAllowed = v }
export const productCreateAllowed = () => productAllowed

export const VENDOR_CREATED = 'boss:vendor-created'
export const PRODUCT_CREATED = 'boss:product-created'
/** A vendor / product was just created — App (and screens with their own list) add it */
export const announceVendor = (v: Vendor) => window.dispatchEvent(new CustomEvent<Vendor>(VENDOR_CREATED, { detail: v }))
export const announceProduct = (p: Product) => window.dispatchEvent(new CustomEvent<Product>(PRODUCT_CREATED, { detail: p }))
