import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * Every build has its own id, built into the app and published as /version.json. The app compares the two
 * (services/appUpdate.ts) so an installed app (Home Screen / PWA) — which has no hard refresh — still moves
 * to a new deploy even where the page itself was cached.
 */
const BUILD_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
const versionFile = (): Plugin => ({
  name: 'boss-version-file',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD_ID, builtAt: new Date().toISOString() }) })
  },
})

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), versionFile()],
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  server: {
    port: 3000,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true,
      },
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react') || id.includes('node_modules/react-dom') || id.includes('node_modules/scheduler')) {
            return 'vendor-react'
          }
          if (id.includes('node_modules/recharts') || id.includes('node_modules/d3-') || id.includes('node_modules/victory-')) {
            return 'vendor-recharts'
          }
          if (id.includes('node_modules/lucide-react')) {
            return 'vendor-lucide'
          }
          // Domain chunks — split by module folder
          if (id.includes('/modules/sales') || id.includes('/modules/customers') || id.includes('/modules/crm')) {
            return 'chunk-sales'
          }
          if (id.includes('/modules/purchases') || id.includes('/modules/vendors') || id.includes('/modules/purchase-flow') || id.includes('/modules/sales-flow')) {
            return 'chunk-trade'
          }
          if (id.includes('/modules/inventory') || id.includes('/modules/pos') || id.includes('/modules/products')) {
            return 'chunk-operations'
          }
          if (id.includes('/modules/coa') || id.includes('/modules/ledgers') || id.includes('/modules/reports') || id.includes('/modules/budget')) {
            return 'chunk-finance'
          }
          if (id.includes('/modules/hrm') || id.includes('/modules/payroll') || id.includes('/modules/recruitment')) {
            return 'chunk-hr'
          }
          if (id.includes('/modules/helpdesk') || id.includes('/modules/support') || id.includes('/modules/whatsapp') || id.includes('/modules/surveys')) {
            return 'chunk-support'
          }
          if (id.includes('/modules/vehicle') || id.includes('/modules/assets') || id.includes('/modules/projects') || id.includes('/modules/maintenance')) {
            return 'chunk-ops-ext'
          }
        },
      },
    },
  },
})
