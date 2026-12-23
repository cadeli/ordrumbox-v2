import { defineConfig } from 'vite'
import { resolve } from 'node:path'
import { buildSw } from './scripts/sw_build.mjs'

/** @type {string} set once the config is resolved, --outDir included */
let outDir

export default defineConfig({
    root: '.',
    base: './',
    publicDir: false,

    plugins: [
        {
            name: 'ordrumbox-sw',
            apply: 'build',
            configResolved(config) {
                outDir = config.build.outDir
            },
            closeBundle() {
                buildSw({ root: import.meta.dirname, distDir: outDir })
            },
        },
    ],

    test: {
        setupFiles: ['./tests/setup.js'],
        exclude: ['e2e/**', 'node_modules/**'],
        coverage: {
            provider: 'v8',
            reporter: ['text', 'html'],
            include: ['src/**'],
            exclude: ['src/**/*.test.js', 'src/**/worklets/**', 'src/audio/worklets/processors/**'],
        },
    },
    build: {
        outDir: 'dist',
        emptyOutDir: true,
        manifest: true,
        minify: 'terser',
        target: 'esnext',

        terserOptions: {
            compress: {
                drop_console: true, // no console.log for prod
                drop_debugger: true,
            },
        },

        // 3. Assets
        rollupOptions: {
            input: {
                main: resolve(import.meta.dirname, 'index.html'), // main entry point
            },
            output: {
                entryFileNames: 'assets/js/[name].[hash].js',
                chunkFileNames: 'assets/js/[name].[hash].js',
                manualChunks(id) {
                    if (id.includes('src/audio/')) return 'audio-engine'
                    if (id.includes('src/patterns/')) return 'pattern-core'
                },
                assetFileNames: ({ name }) => {
                    if (/\.wav$/.test(name ?? '')) {
                        return 'assets/audio/[name].[hash][extname]'
                    }
                    if (/\.(gif|jpe?g|png|svg)$/.test(name ?? '')) {
                        return 'assets/images/[name].[hash][extname]'
                    }
                    if (/\.css$/.test(name ?? '')) {
                        return 'assets/css/[name].[hash][extname]'
                    }
                    if (/\.json$/.test(name ?? '')) {
                        return 'assets/json/[name].[hash][extname]'
                    }

                    return 'assets/[name].[hash][extname]'
                },
            },
        },
    },

    // 4. Dev server
    server: {
        port: 3000,
        open: true, // Open navigator
    },
})
