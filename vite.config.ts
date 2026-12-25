/// <reference types="vitest/config" />
import {execSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import react from '@vitejs/plugin-react'
import {defineConfig} from 'vite'

const version = () => {
  try {
    return execSync('git rev-parse --short HEAD', {stdio: ['ignore', 'pipe', 'ignore']}).toString().trim()
  } catch {
    return 'dev'
  }
}

export default defineConfig({
  plugins: [react()],
  resolve: {alias: {'@': fileURLToPath(new URL('./src', import.meta.url))}},
  define: {__APP_VERSION__: JSON.stringify(version())},
  // The desktop app assigns PORT. An exact port, because vite would otherwise move to the next
  // free one and leave a session reading another worktree's app.
  server: {port: Number(process.env.PORT) || 5273, strictPort: true},
  // The crypto package finds its .wasm through import.meta.url, which pre-bundling breaks.
  optimizeDeps: {exclude: ['@matrix-org/matrix-sdk-crypto-wasm']},
  build: {target: 'es2023', chunkSizeWarningLimit: 2000},
  test: {environment: 'happy-dom', include: ['{src,worker,scripts}/**/*.test.{ts,tsx,mjs}']},
})
