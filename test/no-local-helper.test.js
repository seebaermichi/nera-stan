import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { ESLint } from 'eslint'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { lint } from '../src/cli.js'
import { eslintCheck } from '../src/eslint/check.js'
import { createConfig } from '../src/eslint/config.js'
import { helperNames, packageExports } from '../src/helper-names.js'

const RULE = 'nera/no-local-helper'

/** A plugin-utils export list as `helperNames` returns it. */
const HELPERS = Object.freeze({
    getConfig: '@nera-static/plugin-utils/config',
    isPlainObject: '@nera-static/plugin-utils/values',
    pageLang: '@nera-static/plugin-utils/lang',
    escapeHtml: '@nera-static/plugin-utils/html',
    escapeXml: '@nera-static/plugin-utils/html',
    satisfiesFloor: '@nera-static/plugin-utils/guard',
})

let root

beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'nera-stan-helper-'))
    write('package.json', JSON.stringify({
        name: '@nera-static/plugin-fixture',
        type: 'module',
        engines: { node: '>=22.12.0' },
    }))
})

afterEach(() => {
    rmSync(root, { recursive: true, force: true })
})

function write(file, content) {
    const target = path.join(root, file)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, content)
}

/** The rule's messages for `code` as `file`, checked with the given export list. */
async function check(code, { helpers = HELPERS, file = 'index.js' } = {}) {
    const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: createConfig({ root, helpers }) })
    const [result] = await eslint.lintText(code, { filePath: path.join(root, file) })
    return result.messages.filter((message) => message.ruleId === RULE).map(({ line, message }) => ({ line, message }))
}

/** A plugin-utils copy in the fixture's `node_modules`. */
function installPluginUtils({ exports, files }) {
    const dir = 'node_modules/@nera-static/plugin-utils'
    write(`${dir}/package.json`, JSON.stringify({ name: '@nera-static/plugin-utils', version: '9.0.0', exports }))
    for (const [file, content] of Object.entries(files)) {
        write(`${dir}/${file}`, content)
    }
}

const VALUES_COPY = {
    exports: { '.': './index.js', './values': { import: './src/values.js', default: './src/values.js' } },
    files: {
        'index.js': 'export function slugify(text) { return text }\n',
        'src/values.js': 'export function isPlainObject(value) { return Boolean(value) }\n',
    },
}

describe('by name', () => {
    it('flags a local function that has the name of a plugin-utils export', async () => {
        expect(await check('export function isPlainObject(value) {\n    return Boolean(value)\n}\n')).toEqual([{
            line: 1,
            message: '`isPlainObject` is a local copy of a @nera-static/plugin-utils helper: delete it and ' +
                "`import { isPlainObject } from '@nera-static/plugin-utils/values'`",
        }])
    })

    it('flags a const arrow and a const function expression with that name', async () => {
        const code = 'export const isPlainObject = (value) => Boolean(value)\n' +
            'export const getConfig = function () {\n    return {}\n}\n'
        expect((await check(code)).map(({ line }) => line)).toEqual([1, 2])
    })

    it('passes an imported helper and a non-function value with that name', async () => {
        const code = "import { isPlainObject } from '@nera-static/plugin-utils/values'\n\n" +
            'export const checked = isPlainObject({})\nexport const getConfig = {}\n'
        expect(await check(code)).toEqual([])
    })
})

describe('by shape', () => {
    it('flags a plain-object check declared as a helper under another name', async () => {
        const code = "export const isObject = (x) => typeof x === 'object' && x !== null && !Array.isArray(x)\n" +
            "export function isRecord(x) {\n    return !Array.isArray(x) && x !== null && 'object' === typeof x\n}\n"
        expect(await check(code)).toEqual([1, 2].map((line) => ({
            line,
            message: `\`${line === 1 ? 'isObject' : 'isRecord'}\` hand-rolls \`isPlainObject\` (a plain-object ` +
                "check): `import { isPlainObject } from '@nera-static/plugin-utils/values'` and call it instead",
        })))
    })

    it('passes the same check inline in a condition', async () => {
        const code = 'export function read(config) {\n' +
            "    if (typeof config === 'object' && config !== null && !Array.isArray(config)) {\n" +
            '        return config\n    }\n    return {}\n}\n'
        expect(await check(code)).toEqual([])
    })

    it('flags a plain-object check with further type-only guards', async () => {
        const code = 'export const isMap = (v) => v != null && !!v && typeof v === \'object\' && ' +
            '!Array.isArray(v) && !(v instanceof Date)\n'
        expect((await check(code)).map(({ message }) => message.split(' (')[0]))
            .toEqual(['`isMap` hand-rolls `isPlainObject`'])
    })

    it('passes a predicate that also tests a property of the value', async () => {
        const code = 'export const hasContext = (node) =>\n' +
            "    node !== null && typeof node === 'object' && !Array.isArray(node) && node['@context'] != null\n"
        expect(await check(code)).toEqual([])
    })

    it('passes a check on two different values', async () => {
        expect(await check("export const both = (a, b) => typeof a === 'object' && !Array.isArray(b)\n")).toEqual([])
    })

    it('flags the page-language fallback', async () => {
        const code = "export const langOf = (meta, app) => meta.lang || app.lang || 'en'\n"
        expect((await check(code))[0].message).toMatch(/^`langOf` hand-rolls `pageLang` \(the page language/)
    })

    it('flags hand-rolled HTML and XML escaping', async () => {
        const code = 'const MAP = { \'&\': \'&amp;\', \'<\': \'&lt;\' }\n' +
            'export const escape = (text) => String(text).replace(/[&<>"\']/g, (c) => MAP[c])\n' +
            "export function toXml(text) {\n    return text.replace(/&/g, '&amp;').replace(/'/g, '&apos;')\n}\n"
        expect((await check(code)).map(({ message }) => message.split(' (')[0])).toEqual([
            '`escape` hand-rolls `escapeHtml`',
            '`toXml` hand-rolls `escapeXml`',
        ])
    })

    it('flags hand-rolled semver parsing', async () => {
        const code = "export function parse(version) {\n    return version.split('.').map(Number)\n}\n" +
            'export function match(version) {\n    return /^(\\d+)\\.(\\d+)\\.(\\d+)/.exec(version)\n}\n' +
            "export const parts = (v) => v.trim().split('.').map((part) => parseInt(part, 10))\n"
        expect((await check(code)).map(({ line }) => line)).toEqual([1, 4, 7])
    })

    it('passes a split on dots that does not parse numbers', async () => {
        expect(await check("export const segments = (name) => name.split('.').map((part) => part.trim())\n"))
            .toEqual([])
    })

    it('passes a shape whose plugin-utils export is missing', async () => {
        const code = "export const isObject = (x) => typeof x === 'object' && x !== null && !Array.isArray(x)\n" +
            'export const langOf = (meta, app) => meta.lang || app.lang\n'
        expect(await check(code, { helpers: { getConfig: HELPERS.getConfig } })).toEqual([])
    })

    it('reports a nested helper once, on itself', async () => {
        const code = 'export function outer(items) {\n' +
            "    const parse = (version) => version.split('.').map(Number)\n" +
            '    return items.map(parse)\n}\n'
        expect((await check(code)).map(({ line, message }) => [line, message.split(' ')[0]])).toEqual([[2, '`parse`']])
    })
})

describe('where it applies', () => {
    it('is off in browser scripts under assets/ and views/', async () => {
        const code = 'export function isPlainObject(value) {\n    return Boolean(value)\n}\n'
        expect(await check(code, { file: 'assets/js/search.js' })).toEqual([])
        expect(await check(code, { file: 'views/search.js' })).toEqual([])
    })

    it('is off in the repo @nera-static/plugin-utils itself', async () => {
        installPluginUtils(VALUES_COPY)
        write('src/values.js', 'export function isPlainObject(value) {\n    return Boolean(value)\n}\n')
        const flagged = await lint(root, { checks: [eslintCheck] })
        expect(flagged.findings.map(({ rule }) => rule)).toEqual([RULE])

        write('package.json', JSON.stringify({
            name: '@nera-static/plugin-utils',
            type: 'module',
            engines: { node: '>=22.12.0' },
        }))
        expect((await lint(root, { checks: [eslintCheck] })).findings).toEqual([])
    })
})

describe('helper names', () => {
    it("adds the names of the checked repo's installed copy, with its subpaths", () => {
        installPluginUtils(VALUES_COPY)
        expect(helperNames({ root, own: null })).toEqual({
            slugify: '@nera-static/plugin-utils',
            isPlainObject: '@nera-static/plugin-utils/values',
        })
    })

    it("unions nera-stan's own copy with the repo's copy", () => {
        installPluginUtils(VALUES_COPY)
        const own = path.join(root, 'own')
        write('own/package.json', JSON.stringify({ name: '@nera-static/plugin-utils', main: 'main.js' }))
        write('own/main.js', 'export const getConfig = () => ({})\n')
        expect(Object.keys(helperNames({ root, own })).sort()).toEqual(['getConfig', 'isPlainObject', 'slugify'])
    })

    it('finds nothing without a copy', () => {
        expect(helperNames({ root, own: null })).toEqual({})
    })

    it('follows re-exports, prefers a subpath and skips wildcards, types and unparsable files', () => {
        installPluginUtils({
            exports: {
                '.': './index.js',
                './config': { types: './config.d.ts', node: { import: './src/config.js' } },
                './broken': './src/broken.js',
                './features/*': './src/features/*.js',
            },
            files: {
                'index.js': "export * from './src/values.js'\nexport { getConfig, load as loadPluginConfig } " +
                    "from './src/config.js'\nexport * as views from './src/views.js'\nexport default {}\n",
                'src/values.js': 'export const isText = () => true, textOr = () => null\nexport class Logger {}\n',
                'src/config.js': 'export function getConfig() {}\nexport function load() {}\n',
                'src/broken.js': 'export const = 1\n',
                'src/views.js': 'export const x = 1\n',
            },
        })
        expect(packageExports(path.join(root, 'node_modules/@nera-static/plugin-utils'))).toEqual({
            isText: '@nera-static/plugin-utils',
            textOr: '@nera-static/plugin-utils',
            Logger: '@nera-static/plugin-utils',
            getConfig: '@nera-static/plugin-utils/config',
            loadPluginConfig: '@nera-static/plugin-utils',
            views: '@nera-static/plugin-utils',
            load: '@nera-static/plugin-utils/config',
        })
    })
})
