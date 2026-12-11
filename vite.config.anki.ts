import { defineConfig } from 'vite';
import { sharedViteConfig } from './shared-vite-config';
import { resolve } from 'path';
import fs from 'fs';

const pkg = JSON.parse(fs.readFileSync('./package.json', 'utf-8'));
const versionedName = `_chessRs${pkg.version}`;

// A simple plugin to delete files not required for anki
const cleanupDistPlugin = () => {
  return {
    name: 'cleanup-dist',
    closeBundle: () => {
      const distPath = resolve(__dirname, 'dist-anki/collection.media');
      const filesToDelete = ['index.html', 'favicon.ico'];

      filesToDelete.forEach((file) => {
        const filePath = resolve(distPath, file);
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
          console.log(`Deleted ${file}`);
        }
      });
    },
  };
};

export default defineConfig(sharedViteConfig({
  plugins: [
    cleanupDistPlugin(),
  ],
  // anki requires relative paths (./) because files are served locally
  base: './',
  build: {
    minify: true,
    // specific output folder for this build
    outDir: 'dist-anki/collection.media',
    emptyOutDir: true,
    assetsInlineLimit: 4096,
    chunkSizeWarningLimit: 2000,
    // Flatten the assets (do not put them in an /assets folder)
    assetsDir: '',
    rollupOptions: {
      output: {
        format: 'iife',
        entryFileNames: `${versionedName}.js`,
        chunkFileNames: `${versionedName}-[name].js`,
        assetFileNames: (assetInfo) => {
          if (assetInfo.names.some((n) => n.endsWith('.css'))) {
            return `${versionedName}.css`;
          }
          if (assetInfo.names.some((n) => n.endsWith('.woff2'))) {
            return '_[name][extname]';
          }
          if (assetInfo.names.some((n) => !n.startsWith('_'))) {
            return '_[name][extname]';
          }
          return '[name][extname]';
        },
      },
    },
  },
}));
