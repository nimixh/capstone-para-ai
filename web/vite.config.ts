import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'

export default defineConfig({
  plugins: [react(), viteSingleFile()],
  // Bundled into the native app as a Metro asset; loaded by the session WebView.
  build: {
    outDir: '../assets/session',
    emptyOutDir: true,
  },
  server: {
    host: '0.0.0.0',
    allowedHosts: ['archlinux.tail1d9179.ts.net'],
  },
})
