import { existsSync } from 'node:fs'
import path from 'node:path'

import comments from '@eslint-community/eslint-plugin-eslint-comments'
import js from '@eslint/js'
import { isPlainObject } from '@nera-static/plugin-utils/values'
import stylistic from '@stylistic/eslint-plugin'
import { includeIgnoreFile } from 'eslint/config'
import n from 'eslint-plugin-n'
import globals from 'globals'

import { HELPER_REPOS, helperNames } from '../helper-names.js'
import { kindOf, readPackage } from '../kind.js'
import { entryFile, publishedPatterns } from '../repo-files.js'
import nera from '../rules/index.js'
import { TEST_UTILS, testHelperNames } from '../test-helper-names.js'

/** The package.json key that holds a repo's exceptions (D4). */
export const CONFIG_KEY = 'nera-stan'

/** Paths nera-stan never checks, in any repo (D4). */
export const ALWAYS_IGNORED = Object.freeze([
    '**/node_modules/',
    'public/',
    'dist/',
    'coverage/',
    '**/.nera-cache/',
    '**/test/site/public/',
])

const SCRIPTS = '**/*.{js,mjs,cjs}'
const BROWSER_SCRIPTS = '**/assets/**/*.{js,mjs}'
const VIEW_SCRIPTS = ['views/**/*.{js,mjs}']
const TESTS = ['test/**/*.{js,mjs,cjs}', '**/*.test.{js,mjs,cjs}']

/**
 * Build the flat ESLint config nera-stan checks a repo with (D3, D4).
 *
 * @param {object} [options]
 * @param {string} [options.root=process.cwd()] - The checked repo's root directory.
 * @param {object} [options.pkg] - The repo's parsed `package.json`; read from `root` when absent.
 * @param {Record<string, string>} [options.helpers] - The plugin-utils export names and their import
 *     specifiers, for `nera/no-local-helper`; collected from nera-stan's and the repo's copies when absent.
 * @param {Record<string, string>} [options.testHelpers] - The test-utils helper names and their import
 *     specifiers, for `nera/test-helpers`; the shipped list and the repo's installed copy when absent.
 * @returns {object[]} The flat config array.
 * @throws {Error} When `package.json` is missing or invalid, or its `nera-stan` key is not
 *     an object whose `ignores` is a list of globs.
 */
export function createConfig({
    root = process.cwd(),
    pkg = readPackage(root),
    helpers = helperNames({ root }),
    testHelpers = testHelperNames({ root }),
} = {}) {
    const gitignore = path.join(root, '.gitignore')

    return [
        { name: 'nera-stan/ignores', ignores: [...ALWAYS_IGNORED] },
        ...(existsSync(gitignore)
            ? [includeIgnoreFile(gitignore, { name: 'nera-stan/gitignore', gitignoreResolution: true })]
            : []),
        ...repoIgnores(pkg, root),
        { name: 'nera-stan/recommended', files: [SCRIPTS], ...js.configs.recommended },
        {
            name: 'nera-stan/base',
            files: [SCRIPTS],
            languageOptions: {
                ecmaVersion: 'latest',
                sourceType: 'module',
                globals: globals.node,
            },
            linterOptions: { reportUnusedDisableDirectives: 'error' },
            plugins: { '@stylistic': stylistic, '@eslint-community/eslint-comments': comments, n, nera },
            settings: {
                nera: {
                    kind: kindOf(pkg),
                    name: pkg.name,
                    root,
                    entry: entryFile(pkg),
                    published: publishedPatterns(pkg),
                    helpers,
                    testHelpers,
                },
            },
            rules: {
                '@stylistic/indent': ['error', 4],
                '@stylistic/semi': ['error', 'never'],
                '@stylistic/quotes': ['error', 'single', { avoidEscape: true }],
                '@stylistic/comma-dangle': ['error', 'always-multiline'],
                '@stylistic/arrow-parens': ['error', 'always'],
                '@stylistic/eol-last': ['error', 'always'],
                '@stylistic/no-trailing-spaces': 'error',
                '@stylistic/max-len': ['error', {
                    code: 120,
                    ignoreStrings: true,
                    ignoreUrls: true,
                    ignoreComments: true,
                }],
                // ESLint's own copy: @stylistic 6 deprecated its fork for `list-style`, which also enforces
                // line breaks inside brackets, and warns on stderr on every run.
                'object-curly-spacing': ['error', 'always'],
                'prefer-const': 'error',
                'no-var': 'error',
                'no-unused-vars': 'error',
                'n/prefer-node-protocol': 'error',
                // An inline exception says why: `// eslint-disable-next-line no-var -- <reason>` (D4).
                '@eslint-community/eslint-comments/require-description': 'error',
                'nera/no-local-helper': HELPER_REPOS.includes(pkg.name) ? 'off' : 'error',
                'nera/shared-logger': 'error',
                'nera/no-copied-from': 'error',
                'nera/hook-shape': 'error',
                'nera/test-no-chdir': 'error',
                'nera/test-no-cwd-path': 'error',
                'nera/test-name': 'error',
                'nera/test-helpers': pkg.name === TEST_UTILS ? 'off' : 'error',
            },
        },
        {
            // Browser scripts cannot import plugin-utils without a bundler.
            name: 'nera-stan/browser-helpers',
            files: [BROWSER_SCRIPTS, ...VIEW_SCRIPTS],
            rules: { 'nera/no-local-helper': 'off' },
        },
        {
            name: 'nera-stan/commonjs',
            files: ['**/*.cjs'],
            languageOptions: { sourceType: 'commonjs' },
        },
        {
            // A plugin's `views/*.js` is shipped to the site and runs in the visitor's browser.
            name: 'nera-stan/browser',
            files: [BROWSER_SCRIPTS, ...VIEW_SCRIPTS],
            languageOptions: { globals: globals.browser },
        },
        {
            name: 'nera-stan/tests',
            files: TESTS,
            languageOptions: { globals: { ...globals.node, ...globals.vitest } },
        },
    ]
}

function repoIgnores(pkg, root) {
    const own = pkg[CONFIG_KEY]
    if (own === undefined) {
        return []
    }

    const ignores = isPlainObject(own) ? own.ignores ?? [] : undefined
    const valid = Array.isArray(ignores) && ignores.every((glob) => typeof glob === 'string' && glob !== '')
    if (!valid) {
        throw new Error(
            `${path.join(root, 'package.json')}: "${CONFIG_KEY}" must be an object whose "ignores" is a list ` +
            `of globs relative to the repo root, e.g. { "${CONFIG_KEY}": { "ignores": ["test/markup/"] } }`,
        )
    }
    return ignores.length > 0 ? [{ name: 'nera-stan/package-ignores', ignores: [...ignores] }] : []
}
