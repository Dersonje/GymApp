import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  define: { __BUILD_TS__: JSON.stringify(new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC') },
  plugins: [
    react(),
    VitePWA({
      // 'prompt' mode so App.tsx decides when to swap: it applies a new build
      // automatically, and only shows the "Update ready" bar mid-workout/typing.
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'icons.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png'],
      manifest: {
        id: '/',
        name: 'Gym Tracker',
        short_name: 'Gym',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#1a1a19',
        theme_color: '#1a1a19',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      },
      workbox: {
        clientsClaim: true,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/exercise-images\//, /^\/ca\.crt$/],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // live data: network first, fall back to the last good copy when the server is unreachable
            urlPattern: ({ url }) => url.pathname.startsWith('/api/') && url.pathname !== '/api/export',
            handler: 'NetworkFirst',
            options: { cacheName: 'api', networkTimeoutSeconds: 3, expiration: { maxEntries: 200, maxAgeSeconds: 7 * 24 * 3600 } },
          },
          {
            // demo photos never change
            urlPattern: ({ url }) => url.pathname.startsWith('/exercise-images/'),
            handler: 'CacheFirst',
            options: { cacheName: 'exercise-images', expiration: { maxEntries: 400, maxAgeSeconds: 30 * 24 * 3600 }, cacheableResponse: { statuses: [0, 200] } },
          },
        ],
      },
    }),
  ],
  server: {
    proxy: {
      '/api': 'http://localhost:8080',
      '/exercise-images': 'http://localhost:8080',
    },
  },
})
