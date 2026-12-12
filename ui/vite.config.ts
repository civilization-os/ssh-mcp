import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
  ],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'xterm-addons', test: /node_modules[\\/]@xterm[\\/]addon-/ },
            { name: 'xterm', test: /node_modules[\\/]@xterm/ },
            { name: 'monaco', test: /node_modules[\\/](@monaco-editor|monaco-editor)/ },
            { name: 'charts', test: /node_modules[\\/](recharts|d3-|victory-vendor)/ },
            { name: 'motion', test: /node_modules[\\/](motion|framer-motion|gsap|@gsap)/ },
            { name: 'icons', test: /node_modules[\\/]lucide-react/ },
            { name: 'vendor', test: /node_modules/ },
          ],
        },
      },
    },
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:12222',
      },
      '/ws': {
        target: 'ws://127.0.0.1:12222',
        ws: true,
      },
    },
  },
})
