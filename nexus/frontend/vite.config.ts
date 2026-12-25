import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Mirrors nginx.conf's production reverse-proxy behavior, so the frontend's own code can
    // call a plain relative `/api/...` path in both environments — dev talks straight to the
    // uvicorn dev server here, production goes through nginx to the backend container.
    // NEXUS_API_TARGET points the dev server at another backend, for example the deployed one
    // to work on the frontend against live data without running the backend and its Tailscale
    // credentials locally. The backend answers signed-in people only, so NEXUS_TOKEN carries a
    // token of whoever ran `az login` (nexus/README.md). It stays in this process: the browser
    // never gets it.
    proxy: {
      // The numbers of the Decisions page come from the Credit desk (docs/decisions/0025).
      '/desk/api': {
        target: process.env.CREDIT_DESK_TARGET ?? process.env.NEXUS_API_TARGET ?? 'http://localhost:3000',
        changeOrigin: true,
        headers: process.env.NEXUS_TOKEN
          ? { Authorization: `Bearer ${process.env.NEXUS_TOKEN}` }
          : undefined,
      },
      '/api': {
        target: process.env.NEXUS_API_TARGET ?? 'http://localhost:8000',
        changeOrigin: true,
        headers: process.env.NEXUS_TOKEN
          ? { Authorization: `Bearer ${process.env.NEXUS_TOKEN}` }
          : undefined,
      },
    },
  },
})
