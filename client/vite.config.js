import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// ── Build stamp ──────────────────────────────────────────────────────────────
// Exposed to the app as import.meta.env.VITE_APP_VERSION / VITE_APP_COMMIT /
// VITE_BUILD_TIME.
//   VITE_APP_VERSION — semver from client/package.json (bump with
//                      `npm --no-git-tag-version version patch`)
//   VITE_APP_COMMIT  — explicit env var (Docker build-arg) → local git short SHA
//   VITE_BUILD_TIME  — ISO minute of the build
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

function gitShortSha() {
  try {
    return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString().trim();
  } catch {
    return '';
  }
}
process.env.VITE_APP_VERSION = process.env.VITE_APP_VERSION || pkg.version || 'dev';
process.env.VITE_APP_COMMIT = process.env.VITE_APP_COMMIT || gitShortSha() || '';
process.env.VITE_BUILD_TIME = process.env.VITE_BUILD_TIME || new Date().toISOString().slice(0, 16) + 'Z';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    strictPort: false,
    allowedHosts: true,
    proxy: {
      // Forward all /api requests to the Express backend — eliminates CORS in dev
      '/api': {
        target: 'http://localhost:5051',
        changeOrigin: true,
        secure: false,
      },
    },
  },
})
