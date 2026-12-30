import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { marketApiPlugin } from './server/marketApi'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), marketApiPlugin({ finnhubKey: env.FINNHUB_API_KEY, geminiKey: env.GEMINI_API_KEY, verbose: env.API_LOG === 'verbose' })],
    // `npm start` serves the built app on the dev server's port, so both share one origin
    // (and the browser's view preferences); --strictPort keeps two from running side by side
    preview: { port: 5173, strictPort: true },
    build: {
      rollupOptions: {
        output: {
          // Libraries change far less often than the app: separate files stay cached across builds
          manualChunks: (id: string) => {
            if (!id.includes('node_modules')) return undefined;
            if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react';
            if (/node_modules\/(recharts|victory-vendor|d3-|@reduxjs|react-redux|redux|immer|reselect|es-toolkit|decimal|internmap|use-sync-external-store|eventemitter3|tiny-invariant|clsx)/.test(id)) return 'recharts';
            return undefined;
          },
        },
      },
    },
  };
})
