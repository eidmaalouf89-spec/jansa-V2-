import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { p6ExportPlugin } from './server/vite-p6-plugin'
import { claudeProxyPlugin } from './server/vite-claude-proxy'

export default defineConfig({
  plugins: [
    react(),
    p6ExportPlugin(),
    claudeProxyPlugin(),
  ],
})
