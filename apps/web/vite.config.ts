import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// In development the API is the deployed one (or a local server) behind /api, and /config.json
// comes from public/ (copy public/config.example.json to public/config.json).
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': process.env.API_PROXY ?? 'http://localhost:3001' } },
  build: { sourcemap: true },
});
