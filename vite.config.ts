import { defineConfig } from 'vite';
import { sharedViteConfig } from './shared-vite-config';
import eslint from 'vite-plugin-eslint2';

export default defineConfig(sharedViteConfig({
  plugins: [
    eslint({
      overrideConfigFile: './.eslintrc.cjs',
      cache: false,
    }),
  ]
}));
