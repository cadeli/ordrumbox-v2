import { defineConfig, globalIgnores } from 'eslint/config'
import js from '@eslint/js'
import globals from 'globals'
import prettier from 'eslint-config-prettier'

/**
 * ESLint keeps only the last `no-restricted-imports` that matches a file, so every
 * layer below repeats this one.
 */
const NO_SERVICE_CONTAINER = {
    group: ['**/state/service_loader.js'],
    message: 'Only the bootstrap reads the service container: take the services you need in the constructor.',
}

export default defineConfig([
    globalIgnores([
        'dist/**',
        'release/**',
        'coverage/**',
        'bak/**',
        'node_modules/**',
        'playwright-report/**',
        'test-results/**',
    ]),
    {
        files: ['**/*.{js,mjs,cjs}'],
        extends: [js.configs.recommended],
        rules: {
            'no-unused-vars': [
                'error',
                {
                    args: 'after-used',
                    argsIgnorePattern: '^_',
                    varsIgnorePattern: '^_',
                    caughtErrorsIgnorePattern: '^_',
                },
            ],
            'no-undef': 'error',
            'no-var': 'error',
            'prefer-const': 'error',
        },
    },
    {
        files: ['src/**/*.js', 'sw.js', 'vite.config.js', 'playwright.config.js'],
        languageOptions: {
            globals: { ...globals.browser },
        },
    },
    {
        files: ['src/core/timer_worker.js'],
        languageOptions: {
            globals: { ...globals.worker },
        },
    },
    {
        files: ['tools/recorder-processor.js', 'src/audio/worklets/processors/**/*.js'],
        languageOptions: {
            globals: { ...globals.browser, ...globals.audioWorklet },
        },
    },
    {
        files: ['tests/**/*.js'],
        languageOptions: {
            globals: { ...globals.browser, ...globals.node, ...globals.vitest },
        },
    },
    {
        files: ['e2e/**/*.js'],
        languageOptions: {
            globals: { ...globals.browser, ...globals.node },
        },
    },
    {
        files: ['scripts/**/*.mjs', '*.mjs', 'vite.config.js', 'playwright.config.js'],
        languageOptions: {
            globals: { ...globals.node },
        },
    },
    {
        files: ['src/logic/**/*.js', 'src/audio/**/*.js', 'src/patterns/**/*.js', 'src/model/**/*.js'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        NO_SERVICE_CONTAINER,
                        {
                            group: ['**/ui/**', '**/ui/toast.js'],
                            message: 'Non-UI layers must not import from ui/ — use core/notify.js for toasts.',
                        },
                    ],
                },
            ],
            'no-restricted-globals': [
                'error',
                {
                    name: 'document',
                    message:
                        'Non-UI layers must not touch the DOM: return the data to the caller, or use core/notify.js for a message.',
                },
            ],
        },
    },
    {
        files: ['src/audio/**/*.js'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        NO_SERVICE_CONTAINER,
                        {
                            group: ['**/ui/**', '**/logic/**'],
                            message:
                                'audio/ must not import from ui/ or logic/: logic/ drives audio/, and injects what it needs.',
                        },
                        {
                            group: ['**/state/app_state.js', '**/state/sound_registry.js'],
                            message: 'audio/ holds no state of the app: what it needs is injected (config of Engine).',
                        },
                    ],
                },
            ],
        },
    },
    {
        files: ['src/patterns/**/*.js', 'src/model/**/*.js'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        NO_SERVICE_CONTAINER,
                        {
                            group: ['**/ui/**', '**/logic/**', '**/audio/**'],
                            message: 'patterns/ and model/ must not import from the layers above.',
                        },
                    ],
                },
            ],
        },
    },
    {
        files: ['src/core/**/*.js', 'src/cache/**/*.js'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        NO_SERVICE_CONTAINER,
                        {
                            group: ['**/ui/**', '**/logic/**', '**/audio/**'],
                            message: 'core/ and cache/ must not import from higher layers.',
                        },
                    ],
                },
            ],
        },
    },
    {
        files: ['src/state/**/*.js', 'src/loader/**/*.js', 'src/keyboard_shortcuts.js'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        NO_SERVICE_CONTAINER,
                        {
                            group: ['**/ui/**'],
                            message: 'state/, loader/ and keyboard_shortcuts must not import from ui/.',
                        },
                    ],
                },
            ],
        },
    },
    {
        files: ['src/ui/**/*.js'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        NO_SERVICE_CONTAINER,
                        {
                            group: ['**/logic/services/*.js', '**/logic/generators/*.js', '**/audio/export/*.js'],
                            message: 'A panel does not build services: take them from its serviceRegistry.',
                        },
                    ],
                },
            ],
        },
    },
    {
        files: ['src/ui/*/**/*.js'],
        rules: {
            'no-restricted-syntax': [
                'error',
                ...['AssignmentExpression[left', 'UpdateExpression[argument'].flatMap((node) =>
                    ['object.name="editor"', 'object.property.name=/^(editor|panel)$/'].map((owner) => ({
                        selector: `${node}.${owner}]`,
                        message: 'A section must not write to its panel: call one of its methods instead.',
                    })),
                ),
            ],
        },
    },
    {
        files: ['src/core/**/*.js', 'src/cache/**/*.js', 'src/state/**/*.js', 'src/loader/**/*.js'],
        rules: {
            'no-restricted-globals': [
                'error',
                {
                    name: 'document',
                    message:
                        'Only ui/ and the bootstrap touch the page: use core/notify.js for a message, an event or an injected function otherwise.',
                },
            ],
        },
    },
    {
        files: ['src/service_worker.js'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            group: ['**/ui/**', '**/logic/**', '**/audio/**'],
                            message: 'service worker must not import from ui/, logic/ or audio/.',
                        },
                    ],
                },
            ],
        },
    },
    prettier,
])
