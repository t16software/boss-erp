// ─── Product Service ──────────────────────────────────────────────────────────
import type { Product, ProductCategory, ServiceResult } from '../types'

// ── Category CRUD ─────────────────────────────────────────────────────────────
export function listCategories(all: ProductCategory[], tenantId: number): ProductCategory[] {
  return all.filter(c => c.tenantId === tenantId)
}

export function addCategory(
  all: ProductCategory[],
  data: Omit<ProductCategory, 'id'>,
): ServiceResult<ProductCategory[]> {
  if (!data.name.trim()) return { ok: false, error: 'Category name is required.' }
  if (all.some(c => c.name.toLowerCase() === data.name.trim().toLowerCase() && c.tenantId === data.tenantId)) {
    return { ok: false, error: `Category "${data.name.trim()}" already exists.` }
  }
  const entry: ProductCategory = { id: Date.now(), ...data, name: data.name.trim() }
  return { ok: true, data: [...all, entry] }
}

export function updateCategory(
  all: ProductCategory[],
  id: number,
  data: Omit<ProductCategory, 'id'>,
): ServiceResult<ProductCategory[]> {
  if (!data.name.trim()) return { ok: false, error: 'Category name is required.' }
  if (all.some(c => c.id !== id && c.name.toLowerCase() === data.name.trim().toLowerCase() && c.tenantId === data.tenantId)) {
    return { ok: false, error: `Category "${data.name.trim()}" already exists.` }
  }
  return { ok: true, data: all.map(c => c.id === id ? { ...c, ...data, name: data.name.trim() } : c) }
}

export function deleteCategory(all: ProductCategory[], id: number): ProductCategory[] {
  return all.filter(c => c.id !== id)
}

// ── Product CRUD ──────────────────────────────────────────────────────────────
export function listProducts(all: Product[], tenantId: number): Product[] {
  return all.filter(p => p.tenantId === tenantId)
}

export function addProduct(
  all: Product[],
  data: Omit<Product, 'id'>,
): ServiceResult<Product[]> {
  if (!data.code.trim() || !data.name.trim()) {
    return { ok: false, error: 'Code and name are required.' }
  }
  const code = data.code.trim().toUpperCase()
  if (all.some(p => p.code.toUpperCase() === code && p.tenantId === data.tenantId)) {
    return { ok: false, error: `Product code "${code}" already exists.` }
  }
  const entry: Product = { id: Date.now(), ...data, code, name: data.name.trim() }
  return { ok: true, data: [...all, entry] }
}

export function updateProduct(
  all: Product[],
  id: number,
  data: Omit<Product, 'id'>,
): ServiceResult<Product[]> {
  if (!data.code.trim() || !data.name.trim()) {
    return { ok: false, error: 'Code and name are required.' }
  }
  const code = data.code.trim().toUpperCase()
  if (all.some(p => p.id !== id && p.code.toUpperCase() === code && p.tenantId === data.tenantId)) {
    return { ok: false, error: `Product code "${code}" already exists.` }
  }
  return { ok: true, data: all.map(p => p.id === id ? { ...p, ...data, code } : p) }
}

export function deleteProduct(all: Product[], id: number): Product[] {
  return all.filter(p => p.id !== id)
}

