import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    host: true, // listen on the whole network (0.0.0.0) so phones and other PCs on the LAN can open it
    port: 5190,
    strictPort: true, // fail loudly instead of silently moving to another port
    proxy: {
      // All /api calls go to the backend (backend/src/server.js).
      '/api': {
        target: 'http://localhost:4310',
        // changeOrigin false: keep the Host the browser used (e.g. 192.168.x.x:5190) so the backend's
        // origin check accepts requests from other devices on the LAN.
        changeOrigin: false,
        configure: (proxy) => {
          // /api/events is a long-lived live-update stream. Every refresh, closed tab or backend restart
          // cuts it, and the proxy then prints ECONNRESET. That is normal (the page reconnects by itself),
          // so only report errors from other calls.
          proxy.removeAllListeners('error');
          proxy.on('error', (err, req, res) => {
            const live = req.url?.startsWith('/api/events');
            if (!(live && err.code === 'ECONNRESET')) console.error(`[proxy] ${req.url}: ${err.code || err.message}`);
            if (res && !res.headersSent && res.writeHead) { res.writeHead(502, { 'Content-Type': 'application/json' }); res.end('{"error":"The server is not reachable. Try again."}'); }
            else res?.end?.();
          });
        },
      },
    },
  },
  preview: {
    proxy: {
      '/api': { target: 'http://localhost:4310', changeOrigin: true },
    },
  },
})
