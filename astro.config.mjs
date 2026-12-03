import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

// Heartbeat — Astro SSR (Node standalone).
// Le déploiement de référence est un conteneur Node ; le worker est un process séparé.
export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  server: { host: true, port: Number(process.env.PORT ?? 4321) },
  security: {
    checkOrigin: true,
    allowedDomains: [
      { hostname: '**.up.railway.app', protocol: 'https' },
    ],
  },
  vite: {
    build: {
      sourcemap: true,
    },
  },
});
