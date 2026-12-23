import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = dirname(fileURLToPath(import.meta.url));
export default defineConfig(({ isSsrBuild }) => ({
  build: {
    copyPublicDir: false,
    sourcemap: true,
    ...(isSsrBuild
      ? {
          emptyOutDir: false,
          rolldownOptions: { output: { entryFileNames: 'pdfkit.node.js' } },
        }
      : {
          lib: {
            entry: {
              pdfkit: resolve(__dirname, 'lib/document.js'),
              svg: resolve(__dirname, 'lib/svg.ts'),
            },
            formats: ['es'],
          },
          rolldownOptions: { external: ['@moritzloewenstein/svg-pdf'] },
        }),
  },
  test: {
    setupFiles: ['tests/unit/setupTests.js'],
    projects: [
      {
        test: {
          setupFiles: ['tests/unit/setupTests.js'],
          include: ['tests/unit/**/*.{test,spec}.js'],
          name: 'unit',
          environment: 'node',
        },
      },
      {
        test: {
          name: 'visual',
          environment: 'node',
          globals: true,
          include: ['tests/visual/**/*.spec.js'],
          setupFiles: ['tests/visual/setup.js'],
          testTimeout: 30_000,
        },
      },
    ],
  },
}));
