import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  root: 'src/web',
  plugins: [react()],
  build: { outDir: '../../dist', emptyOutDir: true, chunkSizeWarningLimit: 1000 },
  server: {
    host: '127.0.0.1',
    port: 4824,
    strictPort: true,
    proxy: { '^/api/': `http://127.0.0.1:${process.env.PORT ?? 4823}` },
  },
  test: { root: '.', include: ['src/**/*.test.ts'] },
})
