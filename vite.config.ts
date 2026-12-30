import { defineConfig } from 'vite';

export default defineConfig({
  base: '/',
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
});
