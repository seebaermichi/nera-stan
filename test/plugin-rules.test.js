import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { ESLint } from 'eslint'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { lint } from '../src/cli.js'
import { createConfig } from '../src/eslint/config.js'
import { entryFile, isPublished, publishedPatterns } from '../src/repo-files.js'

const PLUGIN = Object.freeze({ name: '@nera-static/plugin-fixture', type: 'module' })
const THEME = Object.freeze({ name: '@nera-static/theme-fixture', type: 'module' })
const TOOL = Object.freeze({ name: '@nera-static/fixture', type: 'module' })

let root

beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'nera-stan-plugin-rules-'))
})

afterEach(() => {
    rmSync(root, { recursive: true, force: true })
})

function write(file, content) {
    const target = path.join(root, file)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, content)
}

/** The messages of `rule` for `code` as `file` in a repo with the manifest `pkg`. */
async function check(rule, code, { pkg = PLUGIN, file = 'index.js' } = {}) {
    write('package.json', JSON.stringify(pkg))
    const overrideConfig = createConfig({ root, helpers: {} })
    const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig })
    const [result] = await eslint.lintText(code, { filePath: path.join(root, file) })
    return result.messages.filter((message) => message.ruleId === rule).map(({ line, message }) => ({ line, message }))
}

describe('nera/shared-logger', () => {
    const RULE = 'nera/shared-logger'
    const WARNS = 'export function warn(message) {\n    console.warn(`⚠️ plugin-fixture: ${message}`)\n}\n'

    it('flags console.warn in the entry and in src/ of a plugin', async () => {
        const message = "`console.warn` in plugin runtime code: `import { createLogger } from '@nera-static/plugin-utils/log'`, " +
            "create one logger with `createLogger('plugin-fixture')` and call its `warn`/`info` instead"
        expect(await check(RULE, WARNS)).toEqual([{ line: 2, message }])
        expect(await check(RULE, WARNS, { file: 'src/warn.js' })).toEqual([{ line: 2, message }])
    })

    it('flags every console method, also computed', async () => {
        const code = "console.log('a')\nconsole.error('b')\nconsole['info']('c')\n"
        expect((await check(RULE, code)).map(({ message }) => message.split(' ')[0])).toEqual([
            '`console.log`',
            '`console.error`',
            '`console.info`',
        ])
    })

    it('passes in bin/, scripts/, test/, views/, assets/ and a .test.js file', async () => {
        const files = ['bin/publish-template.js', 'scripts/x.js', 'test/helpers.js', 'views/x.js', 'assets/x.js',
            'src/warn.test.js']
        for (const file of files) {
            expect(await check(RULE, WARNS, { file })).toEqual([])
        }
    })

    it('passes in a theme and a tool', async () => {
        expect(await check(RULE, WARNS, { pkg: THEME })).toEqual([])
        expect(await check(RULE, WARNS, { pkg: TOOL })).toEqual([])
    })

    it('passes a local variable named console', async () => {
        const code = 'export function run(console) {\n    console.warn(\'x\')\n}\n'
        expect(await check(RULE, code)).toEqual([])
    })
})

describe('nera/no-copied-from', () => {
    const RULE = 'nera/no-copied-from'

    it('flags a "copied from" comment in any kind and any file', async () => {
        const code = '// copied from plugin-sitemap\nexport const a = 1\n/* Copied verbatim from nera-plugin-feed/src/guard.js (its D1). More. */\n'
        const expected = [
            {
                line: 1,
                message: 'comment "copied from plugin-sitemap" marks a copy: import the shared code from ' +
                    '@nera-static/plugin-utils (or ask for a new export there), or delete the note if the code is ' +
                    "this repo's own",
            },
            {
                line: 3,
                message: expect.stringMatching(/^comment "Copied verbatim from nera-plugin-feed\/src\/guard\.js"/),
            },
        ]
        for (const pkg of [PLUGIN, THEME, TOOL]) {
            expect(await check(RULE, code, { pkg })).toEqual(expected)
        }
        expect(await check(RULE, code, { file: 'test/a.test.js' })).toHaveLength(2)
    })

    it('passes "copy" in other senses', async () => {
        const code = '// copy the theme assets first, then the site\nexport const copiedFiles = []\n'
        expect(await check(RULE, code)).toEqual([])
    })

    it('passes "copied from" that names no source of code', async () => {
        const code = '// Give a new language its own entry,\n// copied from language `from`: core falls back.\n' +
            '/* Every byte outside those ranges is copied from the source, so it cannot drift. */\n' +
            'export const a = 1\n'
        expect(await check(RULE, code)).toEqual([])
    })

    it('flags a note wrapped over two line comments once, and "the <name> plugin"', async () => {
        const code = '// The plugin fails loudly instead (copied from\n// plugin-code-blocks, its D7). More.\n' +
            'export const a = 1\n// Copied from the sitemap plugin.\n'
        expect((await check(RULE, code)).map(({ line, message }) => [line, message.split('" marks')[0]])).toEqual([
            [1, 'comment "copied from plugin-code-blocks, its D7'],
            [4, 'comment "Copied from the sitemap plugin'],
        ])
    })

    it('flags a roadmap reference in a comment, a string and a template of a published file', async () => {
        const code = '// See ROADMAP.md, D3.\nexport const a = \'ROADMAP-core.md\'\nexport const b = `in ROADMAP §4 ${a}`\n'
        expect(await check(RULE, code)).toEqual([
            {
                line: 1,
                message: '`ROADMAP.md` in a published file: the roadmap specs are local only and 404 on npm and ' +
                    'GitHub, so state the decision in place or drop the reference',
            },
            { line: 2, message: expect.stringMatching(/^`ROADMAP-core\.md` in a published file/) },
            { line: 3, message: expect.stringMatching(/^`ROADMAP` in a published file/) },
        ])
    })

    it('passes a roadmap reference in test/ and in files outside `files`', async () => {
        const code = "// ROADMAP.md D3\nexport const a = 'ROADMAP.md'\n"
        expect(await check(RULE, code, { file: 'test/a.test.js' })).toEqual([])
        const pkg = { ...PLUGIN, files: ['index.js', 'src'] }
        expect(await check(RULE, code, { pkg, file: 'scripts/probe.js' })).toEqual([])
        expect(await check(RULE, code, { pkg, file: 'src/config.js' })).toHaveLength(2)
    })

    it('passes the lower-case word roadmap', async () => {
        expect(await check(RULE, "// the roadmap of this plugin\nexport const a = 'roadmap'\n")).toEqual([])
    })
})

describe('published files', () => {
    it('counts every file but the tests as published when `files` is absent', () => {
        expect(publishedPatterns({})).toBeNull()
        expect(isPublished(null, 'scripts/x.js')).toBe(true)
        expect(isPublished(null, 'test/x.js')).toBe(false)
        expect(isPublished(null, 'src/x.test.js')).toBe(false)
    })

    it('adds main, bin and exports targets to `files` and honours folders, globs and negations', () => {
        const patterns = publishedPatterns({
            main: 'main.js',
            files: ['src/', 'lib/**/*.js', '!lib/internal'],
            bin: { tool: './bin/tool.js' },
            exports: { '.': './index.js', './x': { import: './x/index.js' }, './y/*': './y/*.js' },
        })
        const published = ['main.js', 'index.js', 'bin/tool.js', 'src/a/b.js', 'lib/a.js', 'lib/a/b.js', 'x/index.js',
            'y/z.js']
        const unpublished = ['bin/other.js', 'scripts/x.js', 'lib/a.cjs', 'lib/internal/a.js', 'srcs/a.js', 'y/z/a.cjs']
        expect(published.filter((file) => !isPublished(patterns, file))).toEqual([])
        expect(unpublished.filter((file) => isPublished(patterns, file))).toEqual([])
        expect(publishedPatterns({ files: ['index.js'], bin: 'cli.js' })).toEqual(['index.js', 'cli.js'])
    })

    it('finds the entry in main, then the exports root, then index.js', () => {
        expect(entryFile({ main: './lib/main.js', exports: './other.js' })).toBe('lib/main.js')
        expect(entryFile({ exports: { '.': { import: './src/index.js' } } })).toBe('src/index.js')
        expect(entryFile({ exports: { import: './esm.js', require: './cjs.cjs' } })).toBe('esm.js')
        expect(entryFile({})).toBe('index.js')
    })
})

describe('nera/hook-shape', () => {
    const RULE = 'nera/hook-shape'
    const CANONICAL = 'export function getAppData({ app = {}, pagesData = [] } = {}) {\n' +
        '    return { ...app, count: pagesData.length }\n}\n' +
        'export async function getMetaData({ pagesData = [] } = {}) {\n    return pagesData\n}\n' +
        "export function getAssets() {\n    return [{ from: '/abs', to: '_nera/x.css' }]\n}\n"

    it('passes the canonical shape, async hooks, a subset of the keys and no argument at all', async () => {
        expect(await check(RULE, CANONICAL)).toEqual([])
    })

    it('flags (data) without a fix', async () => {
        const code = 'export function getMetaData(data) {\n    return data.pagesData\n}\n'
        expect(await check(RULE, code)).toEqual([{
            line: 1,
            message: '`getMetaData(data)` must destructure its argument with defaults, listing only the keys it uses: ' +
                '`getMetaData({ app = {}, pagesData = [] } = {})`',
        }])
        write('index.js', code)
        expect((await lint(root, { fix: true })).findings.map(({ rule }) => rule)).toContain(RULE)
        expect(readFileSync(path.join(root, 'index.js'), 'utf8')).toBe(code)
    })

    it('flags a wrong default, a foreign key and a second parameter', async () => {
        const code = 'export function getAppData({ app = null }) {\n    return app\n}\n' +
            'export function getMetaData({ app = {}, pages = [] } = {}) {\n    return [app, pages]\n}\n' +
            'export function getAssets({ app = {} } = {}, extra) {\n    return [app, extra]\n}\n'
        expect((await check(RULE, code)).map(({ line }) => line)).toEqual([1, 4, 7])
    })

    it('flags ({ app, pagesData }) and --fix writes the canonical shape', async () => {
        write('package.json', JSON.stringify(PLUGIN))
        write('index.js', 'export function getAppData({ app, pagesData }) {\n    return { ...app, n: pagesData.length }\n}\n' +
            'export function getMetaData({ pagesData = [] }) {\n    return pagesData\n}\n')
        expect((await check(RULE, readFileSync(path.join(root, 'index.js'), 'utf8')))[0].message)
            .toBe('`getAppData({ app, pagesData })` must destructure its argument with defaults, listing only the ' +
                'keys it uses: `getAppData({ app = {}, pagesData = [] } = {})`')

        const { findings } = await lint(root, { fix: true })
        expect(findings.filter(({ rule }) => rule === RULE)).toEqual([])
        expect(readFileSync(path.join(root, 'index.js'), 'utf8')).toBe(
            'export function getAppData({ app = {}, pagesData = [] } = {}) {\n    return { ...app, n: pagesData.length }\n}\n' +
            'export function getMetaData({ pagesData = [] } = {}) {\n    return pagesData\n}\n',
        )
    })

    it('flags export { … }, also as a re-export from src/, and export const', async () => {
        const code = 'function getAppData() {\n    return {}\n}\nexport { getAppData }\n' +
            "export { getMetaData } from './src/hooks.js'\nexport const getAssets = () => []\n"
        expect(await check(RULE, code)).toEqual([
            { line: 4, message: '`getAppData` is exported through `export { … }`: declare it as `export function getAppData(…)`' },
            { line: 5, message: '`getMetaData` is exported through `export { … }`: declare it as `export function getMetaData(…)`' },
            { line: 6, message: '`getAssets` is exported through `export const`: declare it as `export function getAssets(…)`' },
        ])
    })

    it('checks the hook exports only in the entry module', async () => {
        const code = 'export function getMetaData(data) {\n    return data\n}\nexport { getMetaData as getAppData }\n'
        expect(await check(RULE, code, { file: 'src/hooks.js' })).toEqual([])
        expect(await check(RULE, code, { pkg: { ...PLUGIN, main: 'src/hooks.js' }, file: 'src/hooks.js' })).toHaveLength(2)
    })

    it('flags a module-scope getConfig or loadPluginConfig in any runtime file', async () => {
        const code = "import { getConfig } from '@nera-static/plugin-utils'\n\n" +
            "const config = getConfig('config/x.yaml')\nexport const other = utils.loadPluginConfig('x')\n"
        const message = '`getConfig(…)` reads the config at module scope, once per import: call it inside the hook ' +
            '(or a helper the hook calls), so every build reads the current file'
        expect((await check(RULE, code))[0]).toEqual({ line: 3, message })
        expect((await check(RULE, code, { file: 'src/config.js' })).map(({ line }) => line)).toEqual([3, 4])
    })

    it('flags a config read in a static block or static field, not in an instance field', async () => {
        const code = "export class A {\n    config = getConfig('x')\n    static own = getConfig('y')\n" +
            "    static {\n        loadConfig('z')\n    }\n}\n"
        expect((await check(RULE, code)).map(({ line }) => line)).toEqual([3, 5])
    })

    it('reports ({ app, pagesData }) with a comment inside without a fix', async () => {
        const code = 'export function getAppData({ app /* site */, pagesData }) {\n    return [app, pagesData]\n}\n'
        write('package.json', JSON.stringify(PLUGIN))
        write('index.js', code)
        expect((await lint(root, { fix: true })).findings.map(({ rule }) => rule)).toContain(RULE)
        expect(readFileSync(path.join(root, 'index.js'), 'utf8')).toBe(code)
    })

    it('passes the same call inside the hook or a helper', async () => {
        const code = "import { getConfig } from '@nera-static/plugin-utils'\n\n" +
            "const load = () => getConfig('config/x.yaml')\n" +
            'export function getAppData({ app = {} } = {}) {\n    return { ...app, x: getConfig(\'y\'), y: load() }\n}\n'
        expect(await check(RULE, code)).toEqual([])
    })

    it('passes everything outside a plugin and outside runtime code', async () => {
        const code = "const config = getConfig('x')\nexport function getAppData(data) {\n    return [data, config]\n}\n"
        expect(await check(RULE, code, { pkg: THEME })).toEqual([])
        expect(await check(RULE, code, { pkg: TOOL })).toEqual([])
        expect(await check(RULE, code, { file: 'test/index.test.js' })).toEqual([])
        expect(await check(RULE, code, { file: 'bin/x.js' })).toEqual([])
    })
})
