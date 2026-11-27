import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { ESLint } from 'eslint'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { createConfig } from '../src/eslint/config.js'
import { KNOWN_TEST_HELPERS, TEST_UTILS, testHelperNames } from '../src/test-helper-names.js'

const KINDS = Object.freeze({
    plugin: { name: '@nera-static/plugin-fixture', type: 'module' },
    theme: { name: '@nera-static/theme-fixture', type: 'module' },
    starter: { name: '@nera-static/starter-fixture', type: 'module', nera: { starter: {} } },
    core: { name: '@nera-static/core', type: 'module' },
    site: { name: 'fixture-site', type: 'module', dependencies: { '@nera-static/nera': '^1.0.0' } },
    tool: { name: '@nera-static/fixture', type: 'module' },
})

const TEST_FILES = Object.freeze(['test/a.test.js', 'test/helpers/site.js', 'src/a.test.js'])
const NON_TEST_FILES = Object.freeze(['index.js', 'src/a.js', 'bin/x.js', 'scripts/x.js'])

let root

beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'nera-stan-test-rules-'))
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
async function check(rule, code, { pkg = KINDS.plugin, file = 'test/a.test.js' } = {}) {
    write('package.json', JSON.stringify(pkg))
    const overrideConfig = createConfig({ root, helpers: {} })
    const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig })
    const [result] = await eslint.lintText(code, { filePath: path.join(root, file) })
    return result.messages.filter((message) => message.ruleId === rule).map(({ line, message }) => ({ line, message }))
}

/** The lines `rule` reports for `code` in every test file of every kind, and in no other file. */
async function expectOnlyInTests(rule, code, lines) {
    for (const pkg of Object.values(KINDS)) {
        for (const file of TEST_FILES) {
            expect((await check(rule, code, { pkg, file })).map(({ line }) => line), `${pkg.name} ${file}`)
                .toEqual(lines)
        }
        for (const file of NON_TEST_FILES) {
            expect(await check(rule, code, { pkg, file }), `${pkg.name} ${file}`).toEqual([])
        }
    }
}

describe('nera/test-no-chdir', () => {
    const RULE = 'nera/test-no-chdir'

    it('flags process.chdir in test files of every kind and nowhere else', async () => {
        await expectOnlyInTests(RULE, "process.chdir('/tmp/x')\nexport const a = 1\n", [1])
    })

    it('names the replacement', async () => {
        expect(await check(RULE, 'process.chdir(root)\n')).toEqual([{
            line: 1,
            message: '`process.chdir` in a test moves the cwd of every test in the worker: pass the code under test ' +
                "its root instead, or `import { useSiteCwd } from '@nera-static/test-utils'`, which stubs " +
                '`process.cwd()` and restores it',
        }])
    })

    it('flags a computed access and chdir imported from node:process', async () => {
        const code = "import proc, { chdir } from 'node:process'\nimport * as p from 'process'\n" +
            "process['chdir'](a)\nchdir(a)\nproc.chdir(a)\np.chdir(a)\n"
        expect((await check(RULE, code)).map(({ line }) => line)).toEqual([3, 4, 5, 6])
    })

    it('passes process.cwd, a spy on chdir and a local process', async () => {
        const code = "process.cwd()\nvi.spyOn(process, 'cwd')\n" +
            'export function run(process) {\n    process.chdir(1)\n}\n'
        expect(await check(RULE, code)).toEqual([])
    })
})

describe('nera/test-no-cwd-path', () => {
    const RULE = 'nera/test-no-cwd-path'

    it('flags path.resolve with a relative first argument in test files only', async () => {
        const code = "import path from 'node:path'\n\nexport const a = path.resolve('views/x.pug')\n"
        await expectOnlyInTests(RULE, code, [3])
    })

    it('quotes the call and names the anchored form', async () => {
        const code = "import path from 'node:path'\n\nexport const a = path.resolve('views/x.pug', b)\n"
        expect(await check(RULE, code)).toEqual([{
            line: 3,
            message: "`path.resolve('views/x.pug', …)` resolves against the cwd, so the test passes only when vitest " +
                "runs from the repo root: anchor it at the test file with `fileURLToPath(new URL('…', " +
                'import.meta.url))`, or pass a root the test owns as the first argument',
        }])
    })

    it('flags a template literal, a concatenation, "." and the named, namespace and required resolve', async () => {
        const code = "import * as p from 'path'\nimport { resolve } from 'node:path'\n" +
            "const path = require('path')\n" +
            'p.resolve(`views/${name}.pug`)\nresolve(\'config/x.yaml\')\npath.resolve(\'./a\' + b)\n' +
            "resolve('.')\n"
        expect((await check(RULE, code)).map(({ line }) => line)).toEqual([4, 5, 6, 7])
    })

    it('passes an anchored first argument and calls that are not path.resolve', async () => {
        const code = "import path from 'node:path'\nimport { fileURLToPath } from 'node:url'\n\n" +
            "path.resolve(root, 'views/x.pug')\npath.resolve('/abs/views')\npath.resolve(`${root}/views`)\n" +
            "fileURLToPath(new URL('../views/x.pug', import.meta.url))\npath.join('views', 'x.pug')\n" +
            "promise.resolve('views/x.pug')\nPromise.resolve('x')\n"
        expect(await check(RULE, code)).toEqual([])
    })
})

describe('nera/test-name', () => {
    const RULE = 'nera/test-name'

    it('flags a test name starting with "should" in test files only', async () => {
        await expectOnlyInTests(RULE, "it('should copy the assets', () => {})\n", [1])
    })

    it('quotes the name and the function', async () => {
        expect(await check(RULE, "test('Should render', () => {})\n")).toEqual([{
            line: 1,
            message: '`test` title "Should render" starts with "should": state what the code does ' +
                '("copies the assets", not "should copy the assets")',
        }])
    })

    it('flags describe, modifiers, it.each, test.for, tagged each tables and built titles', async () => {
        const code = [
            "describe('should group', () => {})",
            "test.skip('should skip', () => {})",
            "describe.concurrent.only('should run', () => {})",
            "it.each([1, 2])('should map %s', () => {})",
            "test.for([1])('should loop', () => {})",
            'it.each`\n    a\n    ${1}\n`(\'should tag\', () => {})',
            'it(`should template ${a}`, () => {})',
            "it('should ' + a, () => {})",
            "it.todo('  should later')",
        ].join('\n')
        expect((await check(RULE, code)).map(({ line }) => line)).toEqual([1, 2, 3, 4, 5, 9, 10, 11, 12])
    })

    it('passes names without a leading "should" and calls that take no title', async () => {
        const code = [
            "it('copies the assets', () => {})",
            "it('returns what it should', () => {})",
            "it.each(['should a'])('maps %s', () => {})",
            "test.skipIf('should')('skips', () => {})",
            'it(`${name} should work`, () => {})',
            "it('shoulder width', () => {})",
            "expect(a).toBe('should')",
            "log('should not')",
        ].join('\n')
        expect(await check(RULE, code)).toEqual([])
    })
})

describe('nera/test-helpers', () => {
    const RULE = 'nera/test-helpers'

    it('flags a local tempDir or makeSite in test files only', async () => {
        const code = "export function tempDir() {\n    return '/tmp'\n}\nexport const makeSite = () => ({})\n"
        await expectOnlyInTests(RULE, code, [1, 4])
    })

    it('names the import that replaces the copy', async () => {
        expect(await check(RULE, 'const writeFiles = function () {}\nwriteFiles()\n')).toEqual([{
            line: 1,
            message: '`writeFiles` in a test redefines a @nera-static/test-utils helper: delete it and ' +
                "`import { writeFiles } from '@nera-static/test-utils'`",
        }])
    })

    it('passes an imported helper, other names and a non-function value with a helper name', async () => {
        const code = "import { tempDir } from '@nera-static/test-utils'\n\nfunction write() {}\n" +
            "const tags = ['a']\nexport { tempDir, write, tags }\n"
        expect(await check(RULE, code)).toEqual([])
    })

    it('adds the exports of the installed test-utils, with their subpaths', async () => {
        write('node_modules/@nera-static/test-utils/package.json', JSON.stringify({
            name: TEST_UTILS,
            exports: { '.': './src/index.js', './theme': './src/theme.js' },
        }))
        write('node_modules/@nera-static/test-utils/src/index.js', 'export function tempDir() {}\n')
        write('node_modules/@nera-static/test-utils/src/theme.js', 'export function luminance() {}\n')
        expect(testHelperNames({ root })).toMatchObject({ tempDir: TEST_UTILS, luminance: `${TEST_UTILS}/theme` })

        expect(await check(RULE, 'export function luminance() {}\n')).toEqual([{
            line: 1,
            message: expect.stringContaining("`import { luminance } from '@nera-static/test-utils/theme'`"),
        }])
    })

    it('knows the shipped list without an installed test-utils', () => {
        const shipped = Object.fromEntries(KNOWN_TEST_HELPERS.map((name) => [name, TEST_UTILS]))
        expect(testHelperNames({ root })).toEqual(shipped)
    })

    it('is off in the test-utils repo itself', async () => {
        expect(await check(RULE, 'export function tempDir() {}\n', { pkg: { name: TEST_UTILS, type: 'module' } }))
            .toEqual([])
    })
})
