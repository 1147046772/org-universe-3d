import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: 'dist-lib',
    emptyOutDir: true,
    lib: {
      entry: 'src/index.js',
      formats: ['es'],
      fileName: () => 'org-universe-3d.js',
    },
    rollupOptions: {
      external: (id) => id === 'three' || id.startsWith('three/addons/'),
    },
  },
});

