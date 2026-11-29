/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Backend local (npm run server): REST administrativo e WebSocket de eventos.
  server: {
    proxy: {
      '/api': { target: `http://127.0.0.1:${process.env.SNAKE_SERVER_PORT ?? 8787}`, changeOrigin: false },
      '/live': { target: `ws://127.0.0.1:${process.env.SNAKE_SERVER_PORT ?? 8787}`, ws: true },
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
