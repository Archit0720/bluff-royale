import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.VITE_API_URL || env.VITE_MOBILE_API_URL || 'http://localhost:8000';
  return {
    plugins: [react()],
    server: {
      proxy: {
        '/api': {
          target,
          changeOrigin: true,
          headers: { Origin: 'http://localhost:5173' },
          rewrite: (path) => path.replace(/^\/api/, ''),
        },
      },
    },
  };
});
