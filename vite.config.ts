import { defineConfig, type PluginOption } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig(() => {
  const enableHttps = process.env.VITE_ENABLE_HTTPS === 'true';
  const plugins: PluginOption[] = [react()];

  // Camera (getUserMedia) and Geolocation require a secure context (HTTPS or localhost).
  // Enable VITE_ENABLE_HTTPS=true when testing on mobile devices over LAN.
  if (enableHttps) {
    plugins.push(basicSsl());
  }

  return {
    plugins,
    server: {
      port: 5173,
    },
    build: {
      chunkSizeWarningLimit: 1600,
      rollupOptions: {
        output: {
          manualChunks: {
            faceapi: ['@vladmandic/face-api'],
            supabase: ['@supabase/supabase-js'],
          },
        },
      },
    },
  };
});
