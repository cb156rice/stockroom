import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Served from https://cb156rice.github.io/stockroom/
export default defineConfig({
  base: '/stockroom/',
  plugins: [react()],
})
