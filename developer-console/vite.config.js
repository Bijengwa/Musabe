import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Musabe Control Center (MCC). Port 5192 is in the PROFF port registry (../../PROFF-STANDARDS.md).
// It talks to the Musabe API (4310): the public health check and the developer-only /api/mcc (its own sign-in).
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5192,
    strictPort: true,
    proxy: {
      '/api/health': { target: 'http://localhost:4310' },
      '/api/mcc': { target: 'http://localhost:4310' },
    },
  },
  preview: { port: 5192, strictPort: true },
})
