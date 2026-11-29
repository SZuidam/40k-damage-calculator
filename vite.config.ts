import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// The app version comes from package.json and is shown in the drawer footer.
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

export default defineConfig({
  // GitHub Pages serves this project from /<repo-name>/, not the domain root.
  // Relative asset URLs work there, on a custom domain and in `vite preview`.
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(version),
  },
});
