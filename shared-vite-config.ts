// shared-vite-config.ts
import { type UserConfig, mergeConfig } from 'vite';
import path from 'path';

// Import shared plugins
import { svelte } from '@sveltejs/vite-plugin-svelte';
import Icons from 'unplugin-icons/vite';

export const sharedViteConfig = (options: UserConfig = {}): UserConfig => {
  const baseConfig: UserConfig = {
    server: {
      headers: {
        'Cross-Origin-Embedder-Policy': 'require-corp',
        'Cross-Origin-Opener-Policy': 'same-origin',
      },
    },
    preview: {
      headers: {
        'Cross-Origin-Embedder-Policy': 'require-corp',
        'Cross-Origin-Opener-Policy': 'same-origin',
      },
    },
    resolve: {
      alias: {
        $components: path.resolve(__dirname, './src/components'),
        $stores: path.resolve(__dirname, './src/stores'),
        $scss: path.resolve(__dirname, './src/scss'),
        $assets: path.resolve(__dirname, './src/assets'),
        $utils: path.resolve(__dirname, './src/utils'),
        $features: path.resolve(__dirname, './src/features'),
        $anki: path.resolve(__dirname, './src/anki_templates'),
        $Types: path.resolve(__dirname, './src/Types'),
      },
      extensions: ['.mjs', '.js', '.ts', '.svelte.ts', '.svelte', '.json'],
    },
    css: {
      preprocessorOptions: {
        scss: {
          additionalData: `@use "$scss/_globals.scss" as *;`,
        },
      },
    },
    // Define shared plugins here
    plugins: [
      svelte({
        compilerOptions: {
          preserveWhitespace: false,
        }
      }),
      Icons({
        compiler: 'svelte',
        autoInstall: true,
      }),
    ]
  };

  // Merge the base config with the specific options passed in
  return mergeConfig(baseConfig, options);
};

