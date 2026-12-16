import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { alphaTab } from '@coderline/alphatab-vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const isTauri = Boolean(env.TAURI_ENV_PLATFORM);
  const base = isTauri
    ? '/'
    : env.VITE_BASE_PATH || (env.GITHUB_ACTIONS ? '/gp-tab-studio/' : '/');

  return {
    base,
    clearScreen: false,
    server: {
      port: 5173,
      strictPort: true,
    },
    plugins: [
      react(),
      tailwindcss(),
      alphaTab(),
      ...(!isTauri
        ? [
            VitePWA({
              registerType: 'autoUpdate',
              includeAssets: ['favicon.svg'],
              manifest: {
                name: 'GP Tab Studio',
                short_name: 'GP Tab Studio',
                description:
                  'Local-first Guitar Pro (GP3/GP4/GP5/GPX/GP) & AlphaTex tab viewer, player, and practice studio.',
                theme_color: '#0f1117',
                background_color: '#0f1117',
                display: 'standalone',
                icons: [
                  {
                    src: 'favicon.svg',
                    sizes: 'any',
                    type: 'image/svg+xml',
                    purpose: 'any maskable',
                  },
                ],
              },
              workbox: {
                maximumFileSizeToCacheInBytes: 15 * 1024 * 1024,
                globPatterns: ['**/*.{js,css,html,svg,woff2,woff,otf,ttf,sf2,wasm}'],
              },
            }),
          ]
        : []),
    ],
    resolve: {
      alias: {
        '@': '/src',
      },
    },
    build: {
      chunkSizeWarningLimit: 2000,
    },
  };
});
