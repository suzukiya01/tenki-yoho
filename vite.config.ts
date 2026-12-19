import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const base = '/tenki-yoho/';

export default defineConfig({
  base,
  build: { target: ['safari15', 'ios15'] },
  plugins: [VitePWA({
    scope: base,
    registerType: 'autoUpdate',
    injectRegister: false,
    includeAssets: ['apple-touch-icon.png'],
    manifest: {
      name: '天気図を見ない天気予報', short_name: '天気図なし予報', lang: 'ja',
      id: base, start_url: base, scope: base, display: 'standalone',
      theme_color: '#1E2A44', background_color: '#1E2A44',
      icons: [
        { src: `${base}pwa-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: `${base}pwa-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: `${base}pwa-maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    },
    workbox: {
      globPatterns: ['**/*.{js,css,html,png,svg,json,webmanifest}'],
      navigateFallback: `${base}index.html`,
      skipWaiting: true,
      clientsClaim: true,
      cleanupOutdatedCaches: true,
      inlineWorkboxRuntime: true,
    },
  })],
  server: {
    watch: { ignored: ['**/.browser-tmp/**'] },
  },
});
