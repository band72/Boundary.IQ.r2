// vitest.config.js — Boundary.IQ client unit tests.
//
//   npm run test         — run once
//   npm run test:watch   — watch mode
//
// Component tests use jsdom; util tests are environment-agnostic.

import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.js'],
    include: ['src/**/*.test.{js,jsx}'],
    css: false,
  },
});
