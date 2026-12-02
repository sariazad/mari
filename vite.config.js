import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// صفحات متعددة: البوابة العامة خفيفة، ولوحة التحكم تحمّل صفحاتها عند الطلب.
export default defineConfig({
    root: 'web',
    publicDir: 'public',
    build: {
        outDir: '../dist',
        emptyOutDir: true,
        target: 'es2020',
        chunkSizeWarningLimit: 900,
        rollupOptions: { input: Object.fromEntries(['index', 'login', 'app', 'docs', '404'].map((p) => [p, resolve('web', `${p}.html`)])) },
    },
    server: { proxy: { '/api': 'http://localhost:3000', '/auth': 'http://localhost:3000', '/healthz': 'http://localhost:3000', '/media': 'http://localhost:3000', '/s/': 'http://localhost:3000', '/ws': { target: 'ws://localhost:3000', ws: true } } },
});
