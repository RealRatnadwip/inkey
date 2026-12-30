import basicSsl from '@vitejs/plugin-basic-ssl';
import { defineConfig } from 'vite';

export default defineConfig(({ command }) => ({
  base: '/',
  plugins: command === 'serve' ? [basicSsl()] : [],
  server: {
    host: true,
    port: 5173,
    strictPort: true
  },
  resolve: {
    preserveSymlinks: true
  },
  build: {
    outDir: 'dist',
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          mediapipe: ['@mediapipe/tasks-vision'],
          opencv: ['@techstark/opencv-js']
        }
      }
    }
  },
  optimizeDeps: {
    exclude: ['@mediapipe/tasks-vision']
  }
}));
