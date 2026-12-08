// ─── Shared Theme Presets ─────────────────────────────────────────────────────
// Single source of truth — imported by ConfigPage, SettingsPage, TenantConfigModal
import type { AppTheme } from '../types'

export type ThemePreset = { name: string; icon: string; group: string; theme: AppTheme }

/** Default theme for new tenants — royal blue admin look (first preset = default everywhere) */
export const DEFAULT_THEME: AppTheme = {
  primaryColor: '#2545d3', darkColor: '#1a32a6', accentColor: '#4f7cff',
  lightTint: '#e9eeff', midTint: '#9db1fb', tintBg: '#f4f6ff',
}

export const THEME_PRESETS: ThemePreset[] = [
  // ── Signature ─────────────────────────────────────────────────────────────
  { name: 'Royal Blue',  icon: '🔷', group: 'Signature', theme: DEFAULT_THEME },
  { name: 'Teal',       icon: '🌊', group: 'Signature', theme: { primaryColor: '#025864', darkColor: '#012E35', accentColor: '#00D47E', lightTint: '#e0f4f5', midTint: '#76CCCE', tintBg: '#f2fafb' } },

  // ── Rich & Luxurious ──────────────────────────────────────────────────────
  { name: 'Obsidian',    icon: '⬛', group: 'Rich', theme: { primaryColor: '#1a1a2e', darkColor: '#0d0d1a', accentColor: '#00d4ff', lightTint: '#e0f7ff', midTint: '#7dd3fc', tintBg: '#f0fbff' } },
  { name: 'Royal Gold',  icon: '👑', group: 'Rich', theme: { primaryColor: '#1a0a3d', darkColor: '#0a0420', accentColor: '#d4af37', lightTint: '#fdf8e1', midTint: '#f0d060', tintBg: '#fffdf0' } },
  { name: 'Noir',        icon: '🖤', group: 'Rich', theme: { primaryColor: '#111111', darkColor: '#000000', accentColor: '#c9a84c', lightTint: '#fef9e7', midTint: '#f0cc70', tintBg: '#fdfbf3' } },
  { name: 'Velvet',      icon: '🍷', group: 'Rich', theme: { primaryColor: '#4a0030', darkColor: '#240018', accentColor: '#e879f9', lightTint: '#fae8ff', midTint: '#f0abfc', tintBg: '#fdf4ff' } },
  { name: 'Sapphire',    icon: '💎', group: 'Rich', theme: { primaryColor: '#0a2463', darkColor: '#050f2e', accentColor: '#7ec8e3', lightTint: '#ddf3fa', midTint: '#93c5fd', tintBg: '#eef7ff' } },
  { name: 'Imperial',    icon: '🏛️', group: 'Rich', theme: { primaryColor: '#3d0066', darkColor: '#1e0033', accentColor: '#c9a84c', lightTint: '#fef9e7', midTint: '#e5c96d', tintBg: '#fdfaf0' } },
  { name: 'Burgundy',    icon: '🍾', group: 'Rich', theme: { primaryColor: '#5c0a2d', darkColor: '#2d0415', accentColor: '#f9a8d4', lightTint: '#fce7f3', midTint: '#f9a8d4', tintBg: '#fff5fa' } },
  { name: 'Onyx',        icon: '🌑', group: 'Rich', theme: { primaryColor: '#1c1c1c', darkColor: '#0a0a0a', accentColor: '#00e5a0', lightTint: '#ccfbf1', midTint: '#5eead4', tintBg: '#f0fdfa' } },
  { name: 'Bronze',      icon: '🥉', group: 'Rich', theme: { primaryColor: '#6e3b1f', darkColor: '#3a1a08', accentColor: '#cd7f32', lightTint: '#fdf0e0', midTint: '#e8a265', tintBg: '#fdf8f3' } },
  { name: 'Mahogany',    icon: '🪵', group: 'Rich', theme: { primaryColor: '#4a1a0c', darkColor: '#250c06', accentColor: '#e8963c', lightTint: '#fef0dc', midTint: '#fbbf82', tintBg: '#fdf7ee' } },
  { name: 'Garnet',      icon: '🔴', group: 'Rich', theme: { primaryColor: '#6b0f1a', darkColor: '#3a060e', accentColor: '#ff6b6b', lightTint: '#ffe5e5', midTint: '#ffa8a8', tintBg: '#fff5f5' } },
  { name: 'Prussian',    icon: '🫐', group: 'Rich', theme: { primaryColor: '#003153', darkColor: '#001627', accentColor: '#4cc9f0', lightTint: '#dff6ff', midTint: '#7dd3fc', tintBg: '#f0f9ff' } },
  { name: 'Byzantium',   icon: '🟣', group: 'Rich', theme: { primaryColor: '#702963', darkColor: '#3a1433', accentColor: '#f0abfc', lightTint: '#fae8ff', midTint: '#e879f9', tintBg: '#fdf4ff' } },
  { name: 'Caviar',      icon: '⚫', group: 'Rich', theme: { primaryColor: '#0d0d0d', darkColor: '#050505', accentColor: '#b5985a', lightTint: '#faf4e8', midTint: '#d4b06a', tintBg: '#fdfaf3' } },
  { name: 'Champagne',   icon: '🥂', group: 'Rich', theme: { primaryColor: '#7a5c20', darkColor: '#3e2e10', accentColor: '#f5d78e', lightTint: '#fdf8e8', midTint: '#f0cc70', tintBg: '#fefdf5' } },
  { name: 'Malachite',   icon: '💚', group: 'Rich', theme: { primaryColor: '#0b4a3f', darkColor: '#05241f', accentColor: '#00e676', lightTint: '#ccfbf1', midTint: '#4dd0a8', tintBg: '#f0fdf9' } },
  { name: 'Saffron',     icon: '🌼', group: 'Rich', theme: { primaryColor: '#8b4500', darkColor: '#4a2200', accentColor: '#f59e0b', lightTint: '#fef3c7', midTint: '#fbbf24', tintBg: '#fffbeb' } },
  { name: 'Deep Sea',    icon: '🌊', group: 'Rich', theme: { primaryColor: '#00334e', darkColor: '#001825', accentColor: '#00b4d8', lightTint: '#caf0f8', midTint: '#5eafc6', tintBg: '#f0f9ff' } },
  { name: 'Graphite',    icon: '🔩', group: 'Rich', theme: { primaryColor: '#2d3436', darkColor: '#1a1f20', accentColor: '#74b9ff', lightTint: '#dff0ff', midTint: '#a9cff5', tintBg: '#f5f8ff' } },
  { name: 'Tungsten',    icon: '🩶', group: 'Rich', theme: { primaryColor: '#3c3c3c', darkColor: '#1c1c1c', accentColor: '#f0e040', lightTint: '#fefce8', midTint: '#fde047', tintBg: '#fefef5' } },

  // ── Classic ───────────────────────────────────────────────────────────────
  { name: 'Ocean',       icon: '🔵', group: 'Classic', theme: { primaryColor: '#1d4ed8', darkColor: '#1e3a8a', accentColor: '#38bdf8', lightTint: '#dbeafe', midTint: '#93c5fd', tintBg: '#eff6ff' } },
  { name: 'Purple',      icon: '💜', group: 'Classic', theme: { primaryColor: '#7c3aed', darkColor: '#4c1d95', accentColor: '#a78bfa', lightTint: '#ede9fe', midTint: '#c4b5fd', tintBg: '#f5f3ff' } },
  { name: 'Forest',      icon: '🌿', group: 'Classic', theme: { primaryColor: '#15803d', darkColor: '#14532d', accentColor: '#4ade80', lightTint: '#dcfce7', midTint: '#86efac', tintBg: '#f0fdf4' } },
  { name: 'Crimson',     icon: '❤️',  group: 'Classic', theme: { primaryColor: '#be123c', darkColor: '#881337', accentColor: '#fb7185', lightTint: '#ffe4e6', midTint: '#fda4af', tintBg: '#fff1f2' } },
  { name: 'Slate',       icon: '🩶', group: 'Classic', theme: { primaryColor: '#334155', darkColor: '#0f172a', accentColor: '#94a3b8', lightTint: '#e2e8f0', midTint: '#cbd5e1', tintBg: '#f8fafc' } },
  { name: 'Midnight',    icon: '🌌', group: 'Classic', theme: { primaryColor: '#1e1b4b', darkColor: '#0e0c2e', accentColor: '#818cf8', lightTint: '#e0e7ff', midTint: '#a5b4fc', tintBg: '#eef2ff' } },
  { name: 'Rose',        icon: '🌹', group: 'Classic', theme: { primaryColor: '#9d174d', darkColor: '#500724', accentColor: '#f472b6', lightTint: '#fce7f3', midTint: '#f9a8d4', tintBg: '#fdf2f8' } },
  { name: 'Charcoal',    icon: '🌫️', group: 'Classic', theme: { primaryColor: '#1f2937', darkColor: '#111827', accentColor: '#10b981', lightTint: '#d1fae5', midTint: '#6ee7b7', tintBg: '#f9fafb' } },
  { name: 'Indigo',      icon: '🔷', group: 'Classic', theme: { primaryColor: '#3730a3', darkColor: '#1e1b4b', accentColor: '#6366f1', lightTint: '#e0e7ff', midTint: '#a5b4fc', tintBg: '#eef2ff' } },
  { name: 'Emerald',     icon: '💚', group: 'Classic', theme: { primaryColor: '#047857', darkColor: '#022c22', accentColor: '#34d399', lightTint: '#d1fae5', midTint: '#6ee7b7', tintBg: '#ecfdf5' } },

  // ── Warm ──────────────────────────────────────────────────────────────────
  { name: 'Golden',      icon: '✨', group: 'Warm', theme: { primaryColor: '#A67C00', darkColor: '#6B5000', accentColor: '#FFD700', lightTint: '#FFF8DC', midTint: '#F0C040', tintBg: '#FFFDF0' } },
  { name: 'Sunset',      icon: '🌅', group: 'Warm', theme: { primaryColor: '#c2410c', darkColor: '#7c2d12', accentColor: '#fb923c', lightTint: '#ffedd5', midTint: '#fdba74', tintBg: '#fff7ed' } },
  { name: 'Amber',       icon: '🟡', group: 'Warm', theme: { primaryColor: '#b45309', darkColor: '#78350f', accentColor: '#f59e0b', lightTint: '#fef3c7', midTint: '#fcd34d', tintBg: '#fffbeb' } },
  { name: 'Copper',      icon: '🟤', group: 'Warm', theme: { primaryColor: '#7c3616', darkColor: '#431607', accentColor: '#d97706', lightTint: '#fef3c7', midTint: '#fbbf24', tintBg: '#fffbeb' } },
  { name: 'Coffee',      icon: '☕', group: 'Warm', theme: { primaryColor: '#6b3a2a', darkColor: '#3b1810', accentColor: '#d97706', lightTint: '#fef3c7', midTint: '#fbbf24', tintBg: '#fdf8f0' } },
  { name: 'Sienna',      icon: '🟠', group: 'Warm', theme: { primaryColor: '#a0522d', darkColor: '#5c2a0e', accentColor: '#fb923c', lightTint: '#ffedd5', midTint: '#fed7aa', tintBg: '#fff7ed' } },
  { name: 'Cinnamon',    icon: '🫚', group: 'Warm', theme: { primaryColor: '#92400e', darkColor: '#451a03', accentColor: '#f59e0b', lightTint: '#fef3c7', midTint: '#fde68a', tintBg: '#fffbeb' } },
  { name: 'Coral',       icon: '🪸', group: 'Warm', theme: { primaryColor: '#c2185b', darkColor: '#880e4f', accentColor: '#f48fb1', lightTint: '#fce4ec', midTint: '#f48fb1', tintBg: '#fdf0f4' } },
  { name: 'Blush',       icon: '🌸', group: 'Warm', theme: { primaryColor: '#c4566a', darkColor: '#831843', accentColor: '#fda4af', lightTint: '#ffe4e6', midTint: '#fecdd3', tintBg: '#fff1f2' } },

  // ── Cool ──────────────────────────────────────────────────────────────────
  { name: 'Sky',         icon: '🩵', group: 'Cool', theme: { primaryColor: '#0369a1', darkColor: '#0c4a6e', accentColor: '#38bdf8', lightTint: '#e0f2fe', midTint: '#7dd3fc', tintBg: '#f0f9ff' } },
  { name: 'Arctic',      icon: '🧊', group: 'Cool', theme: { primaryColor: '#155e75', darkColor: '#083344', accentColor: '#22d3ee', lightTint: '#cffafe', midTint: '#67e8f9', tintBg: '#ecfeff' } },
  { name: 'Mint',        icon: '🍃', group: 'Cool', theme: { primaryColor: '#065f46', darkColor: '#022c22', accentColor: '#34d399', lightTint: '#d1fae5', midTint: '#6ee7b7', tintBg: '#ecfdf5' } },
  { name: 'Topaz',       icon: '🔹', group: 'Cool', theme: { primaryColor: '#0f766e', darkColor: '#042f2e', accentColor: '#2dd4bf', lightTint: '#ccfbf1', midTint: '#5eead4', tintBg: '#f0fdfa' } },
  { name: 'Lagoon',      icon: '🌀', group: 'Cool', theme: { primaryColor: '#0e7490', darkColor: '#083344', accentColor: '#67e8f9', lightTint: '#cffafe', midTint: '#a5f3fc', tintBg: '#ecfeff' } },
  { name: 'Steel',       icon: '🔧', group: 'Cool', theme: { primaryColor: '#3b5268', darkColor: '#1e2f3d', accentColor: '#7dd3fc', lightTint: '#e0f2fe', midTint: '#bae6fd', tintBg: '#f0f9ff' } },
  { name: 'Navy',        icon: '⚓', group: 'Cool', theme: { primaryColor: '#1e3a5f', darkColor: '#0d1f35', accentColor: '#60a5fa', lightTint: '#dbeafe', midTint: '#93c5fd', tintBg: '#eff6ff' } },
  { name: 'Denim',       icon: '👖', group: 'Cool', theme: { primaryColor: '#1d4f91', darkColor: '#0d2b56', accentColor: '#38bdf8', lightTint: '#e0f2fe', midTint: '#7dd3fc', tintBg: '#f0f9ff' } },
  { name: 'Fuchsia',     icon: '🩷', group: 'Cool', theme: { primaryColor: '#a21caf', darkColor: '#701a75', accentColor: '#e879f9', lightTint: '#fae8ff', midTint: '#d946ef', tintBg: '#fdf4ff' } },
  { name: 'Electric',    icon: '⚡', group: 'Cool', theme: { primaryColor: '#2563eb', darkColor: '#1e3a8a', accentColor: '#a78bfa', lightTint: '#ede9fe', midTint: '#c4b5fd', tintBg: '#f5f3ff' } },
  { name: 'Cobalt',      icon: '🔵', group: 'Cool', theme: { primaryColor: '#1447e6', darkColor: '#0c2fa5', accentColor: '#60a5fa', lightTint: '#dbeafe', midTint: '#93c5fd', tintBg: '#eff6ff' } },

  // ── Nature ────────────────────────────────────────────────────────────────
  { name: 'Jade',        icon: '🪴', group: 'Nature', theme: { primaryColor: '#166534', darkColor: '#052e16', accentColor: '#4ade80', lightTint: '#dcfce7', midTint: '#86efac', tintBg: '#f0fdf4' } },
  { name: 'Sage',        icon: '🌱', group: 'Nature', theme: { primaryColor: '#4a6741', darkColor: '#2d4028', accentColor: '#86efac', lightTint: '#dcfce7', midTint: '#a3c99e', tintBg: '#f1f8f0' } },
  { name: 'Olive',       icon: '🫒', group: 'Nature', theme: { primaryColor: '#5a6e1f', darkColor: '#2f3a0a', accentColor: '#bef264', lightTint: '#ecfccb', midTint: '#d9f99d', tintBg: '#f7fee7' } },
  { name: 'Lime',        icon: '🍋', group: 'Nature', theme: { primaryColor: '#3d9a0c', darkColor: '#1a4a03', accentColor: '#84cc16', lightTint: '#ecfccb', midTint: '#bef264', tintBg: '#f7fee7' } },
  { name: 'Moss',        icon: '🌾', group: 'Nature', theme: { primaryColor: '#3f6212', darkColor: '#1a2e05', accentColor: '#a3e635', lightTint: '#ecfccb', midTint: '#d9f99d', tintBg: '#f7fee7' } },

  // ── Neutral ───────────────────────────────────────────────────────────────
  { name: 'Ash',         icon: '🌫️', group: 'Neutral', theme: { primaryColor: '#52525b', darkColor: '#27272a', accentColor: '#a1a1aa', lightTint: '#f4f4f5', midTint: '#d4d4d8', tintBg: '#fafafa' } },
  { name: 'Pewter',      icon: '🪨', group: 'Neutral', theme: { primaryColor: '#44546a', darkColor: '#1c2535', accentColor: '#94a3b8', lightTint: '#f1f5f9', midTint: '#cbd5e1', tintBg: '#f8fafc' } },
  { name: 'Maroon',      icon: '🟥', group: 'Neutral', theme: { primaryColor: '#7b1c1c', darkColor: '#450a0a', accentColor: '#f87171', lightTint: '#fee2e2', midTint: '#fca5a5', tintBg: '#fff5f5' } },
  { name: 'Plum',        icon: '🟣', group: 'Neutral', theme: { primaryColor: '#5b2d8e', darkColor: '#2e0057', accentColor: '#c084fc', lightTint: '#f3e8ff', midTint: '#d8b4fe', tintBg: '#faf5ff' } },
  { name: 'Grape',       icon: '🍇', group: 'Neutral', theme: { primaryColor: '#6d28d9', darkColor: '#3b0764', accentColor: '#c084fc', lightTint: '#f3e8ff', midTint: '#d8b4fe', tintBg: '#faf5ff' } },
  { name: 'Volcano',     icon: '🌋', group: 'Neutral', theme: { primaryColor: '#b91c1c', darkColor: '#7f1d1d', accentColor: '#f97316', lightTint: '#ffedd5', midTint: '#fdba74', tintBg: '#fff7ed' } },
]
