// @ts-check
import { defineConfig, envField } from 'astro/config';
import vercel from '@astrojs/vercel';

import tailwindcss from '@tailwindcss/vite';

// https://astro.build/config
// La web és estàtica. Només /admin i /api/admin/* s'executen al servidor
// (marcats amb `export const prerender = false`).
export default defineConfig({
  adapter: vercel(),
  // Les fotos pujades des de /admin es guarden a Vercel Blob. En construir la web,
  // Astro les descarga i les optimitza igual que les fotos locals.
  image: {
    remotePatterns: [{ protocol: 'https', hostname: '**.public.blob.vercel-storage.com' }]
  },
  env: {
    schema: {
      BLOB_READ_WRITE_TOKEN: envField.string({ context: 'server', access: 'secret', optional: true }),
      BLOB_STORE_ID: envField.string({ context: 'server', access: 'secret', optional: true }),
      GITHUB_TOKEN: envField.string({ context: 'server', access: 'secret', optional: true }),
      GITHUB_REPO: envField.string({ context: 'server', access: 'secret', default: 'MiDiX22/mimiiscrafts' }),
      GITHUB_BRANCH: envField.string({ context: 'server', access: 'secret', default: 'main' })
    }
  },
  vite: {
    plugins: [tailwindcss()]
  }
});
