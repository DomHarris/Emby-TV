import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

// Public plugin paths need a server-held key (nginx injects it in prod; these
// dev/preview proxies mirror that with EMBYGUIDE_WEB_KEY from the env).
const embyProxy = (target: string) => {
  const headers = process.env.EMBYGUIDE_WEB_KEY
    ? { 'X-Emby-Token': process.env.EMBYGUIDE_WEB_KEY }
    : undefined;
  return {
    '/emby/EmbyGuide/Users': { target, headers },
    '/emby/EmbyGuide/Config': { target, headers },
    '/emby/EmbyGuide/Link/Start': { target, headers },
    '/emby/EmbyGuide/Link/Poll': { target, headers },
    '^/emby/EmbyGuide/Channels/[^/]+/Icon$': { target, headers },
    '/emby': { target },
    '/web': { target },
  };
};

export default defineConfig({
  // '/' for standalone hosting; the plugin-embedded build uses
  // GUIDE_BASE=/emby/EmbyGuide/web/ so hashed asset URLs resolve there.
  base: process.env.GUIDE_BASE ?? '/',
  plugins: [svelte()],
  server: {
    host: true,
    proxy: {
      '/api': 'http://localhost:8687',
      ...embyProxy(process.env.EMBY_URL ?? 'http://localhost:8096'),
    },
  },
  preview: {
    proxy: {
      ...embyProxy(process.env.EMBY_URL ?? 'http://localhost:8096'),
    },
  },
});
