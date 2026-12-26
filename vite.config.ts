/// <reference types="vitest/config" />
import {execSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import react from '@vitejs/plugin-react'
import {defineConfig} from 'vite'

const version = (options = '') => {
  try {
    return execSync(`git rev-parse ${options} HEAD`, {stdio: ['ignore', 'pipe', 'ignore']}).toString().trim()
  } catch {
    return 'dev'
  }
}

export default defineConfig({
  // version.txt tells the deploy job what's live (deploy/deploy.mjs).
  plugins: [react(), {name: 'version', generateBundle() { this.emitFile({type: 'asset', fileName: 'version.txt', source: version()}) }}],
  resolve: {alias: {'@': fileURLToPath(new URL('./src', import.meta.url))}},
  define: {__APP_VERSION__: JSON.stringify(version('--short'))},
  // The desktop app assigns PORT. An exact port, because vite would otherwise move to the next
  // free one and leave a session reading another worktree's app.
  server: {port: Number(process.env.PORT) || 5273, strictPort: true},
  build: {target: 'es2023'},
  test: {environment: 'happy-dom', include: ['{src,worker,scripts,deploy}/**/*.test.{ts,tsx,mjs}']},
})
