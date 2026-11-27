import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { ALWAYS_IGNORED, createConfig } from '../src/eslint/config.js'
import nera from '../src/index.js'

const BIN = fileURLToPath(new URL('../bin/nera-stan.js', import.meta.url))
const OWN_VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version

const CLEAN = "import path from 'node:path'\n\nexport const name = path.basename('a/b')\n"

let root
let elsewhere

beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'nera-stan-cli-'))
    elsewhere = mkdtempSync(path.join(tmpdir(), 'nera-stan-cwd-'))
    write('package.json', JSON.stringify({ name: '@nera-static/plugin-fixture', type: 'module' }))
})

afterEach(() => {
    rmSync(root, { recursive: true, force: true })
    rmSync(elsewhere, { recursive: true, force: true })
})

function write(file, content) {
    const target = path.join(root, file)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, content)
}

function read(file) {
    return readFileSync(path.join(root, file), 'utf8')
}

/** Run the bin from a directory other than the checked repo, unless `cwd` is given. */
function stan(args, { cwd = elsewhere } = {}) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8' })
    return { status, stdout, stderr, lines: stdout.split('\n').filter(Boolean) }
}

describe('exit codes and report', () => {
    it('exits 0 with an empty report on a clean repo', () => {
        write('index.js', CLEAN)
        const result = stan([root])
        expect(result.stdout).toBe('')
        expect(result.stderr).toBe('nera-stan: 0 problems (0 fixable with --fix)\n')
        expect(result.status).toBe(0)
    })

    it('checks the current directory without a dir argument', () => {
        write('index.js', 'var x = 1\n')
        const result = stan([], { cwd: root })
        expect(result.lines).toContain('index.js:1 no-var Unexpected var, use let or const instead.')
        expect(result.status).toBe(1)
    })

    it('exits 1 and prints sorted findings, one per line, with a summary on stderr', () => {
        write('src/b.js', "import fs from 'fs'\n\nexport const read = fs.readFileSync;\n")
        write('src/a.js', 'export const list = [\n    1,\n    2\n]\nconst unused = 1\n')
        const result = stan([root])
        expect(result.lines).toEqual([
            'src/a.js:3 @stylistic/comma-dangle Missing trailing comma.',
            "src/a.js:5 no-unused-vars 'unused' is assigned a value but never used.",
            'src/b.js:1 n/prefer-node-protocol Prefer `node:fs` over `fs`.',
            'src/b.js:3 @stylistic/semi Extra semicolon.',
        ])
        expect(result.stderr).toBe('nera-stan: 4 problems (3 fixable with --fix)\n')
        expect(result.status).toBe(1)
    })

    it('reports a parse error with a rule name', () => {
        write('broken.js', 'export const = 1\n')
        const result = stan([root])
        expect(result.lines).toHaveLength(1)
        expect(result.lines[0]).toMatch(/^broken\.js:1 parse-error Parsing error: /)
        expect(result.status).toBe(1)
    })

    it('reports an unused eslint-disable directive', () => {
        write('index.js', `${CLEAN}// eslint-disable-next-line no-var -- fixture\nexport const y = 2\n`)
        const result = stan([root])
        expect(result.lines).toEqual([
            "index.js:4 eslint-directive Unused eslint-disable directive (no problems were reported from 'no-var').",
        ])
        expect(result.status).toBe(1)
    })

    it('reports an eslint-disable directive without a reason', () => {
        write('index.js', `${CLEAN}// eslint-disable-next-line no-var\nvar y = 2\nexport { y }\n`)
        const result = stan([root])
        expect(result.lines).toEqual([
            'index.js:4 @eslint-community/eslint-comments/require-description ' +
            'Unexpected undescribed directive comment. Include descriptions to explain why the comment is necessary.',
        ])
        expect(result.status).toBe(1)
    })

    it('accepts an eslint-disable directive with a reason after --', () => {
        write('index.js', `${CLEAN}// eslint-disable-next-line no-var -- a fixture needs var\nvar y = 2\nexport { y }\n`)
        const result = stan([root])
        expect(result.stdout).toBe('')
        expect(result.status).toBe(0)
    })

    it.each([
        ['an unknown option', ['--frobnicate'], /Unknown option '--frobnicate'/],
        ['two directories', ['a', 'b'], /expected at most one directory, got 2: a b/],
    ])('exits 2 on %s', (_label, args, message) => {
        const result = stan(args)
        expect(result.stderr).toMatch(message)
        expect(result.stderr).toMatch(/\(see nera-stan --help\)\n$/)
        expect(result.stdout).toBe('')
        expect(result.status).toBe(2)
    })

    it('exits 2 when the directory has no package.json', () => {
        const result = stan([elsewhere])
        expect(result.stderr).toMatch(/package\.json not found: run nera-stan in a repo's root/)
        expect(result.status).toBe(2)
    })

    it('exits 2 when the nera-stan key is not an object with a list of globs', () => {
        write('package.json', JSON.stringify({ name: 'x', 'nera-stan': { ignores: 'test/markup/' } }))
        const result = stan([root])
        expect(result.stderr).toMatch(/"nera-stan" must be an object whose "ignores" is a list of globs/)
        expect(result.status).toBe(2)
    })

    it('prints the usage with --help and the version with --version', () => {
        const help = stan(['--help'])
        expect(help.stdout).toMatch(/^Usage: nera-stan \[dir\] \[--fix\]/)
        expect(help.status).toBe(0)

        const version = stan(['--version'])
        expect(version.stdout).toBe(`${OWN_VERSION}\n`)
        expect(version.status).toBe(0)
    })
})

describe('--fix', () => {
    it('rewrites comma-dangle, arrow-parens and node: imports and leaves the rest', () => {
        write('index.js', [
            "import fs from 'fs'",
            '',
            'export const list = [',
            '    1,',
            '    2',
            ']',
            'export const read = (file) => fs.readFileSync(file)',
            'export const twice = list.map(x => x * 2)',
            'const unused = 1',
            '',
        ].join('\n'))

        const result = stan([root, '--fix'])

        expect(read('index.js')).toBe([
            "import fs from 'node:fs'",
            '',
            'export const list = [',
            '    1,',
            '    2,',
            ']',
            'export const read = (file) => fs.readFileSync(file)',
            'export const twice = list.map((x) => x * 2)',
            'const unused = 1',
            '',
        ].join('\n'))
        expect(result.lines).toEqual(["index.js:9 no-unused-vars 'unused' is assigned a value but never used."])
        expect(result.stderr).toBe('nera-stan: 1 problems (0 fixable with --fix)\n')
        expect(result.status).toBe(1)
    })

    it('never writes or reports a file that a symlink points to outside the repo', () => {
        const unfixed = 'export const twice = [1].map(x => x * 2)\n'
        writeFileSync(path.join(elsewhere, 'outside.js'), unfixed)
        symlinkSync(path.join(elsewhere, 'outside.js'), path.join(root, 'linked.js'))
        write('index.js', unfixed)

        const result = stan([root, '--fix'])

        expect(readFileSync(path.join(elsewhere, 'outside.js'), 'utf8')).toBe(unfixed)
        expect(read('index.js')).toBe('export const twice = [1].map((x) => x * 2)\n')
        expect(result.stdout).toBe('')
        expect(result.status).toBe(0)
    })

    it('leaves files untouched without --fix', () => {
        write('index.js', 'export const twice = [1].map(x => x * 2)\n')
        stan([root])
        expect(read('index.js')).toBe('export const twice = [1].map(x => x * 2)\n')
    })
})

describe('what gets checked', () => {
    it("ignores the repo's own eslint.config.js", () => {
        write('eslint.config.js', "throw new Error('nera-stan loaded the repo config')\n")
        write('index.js', 'var x = 1\nexport { x }\n')
        const result = stan([root])
        expect(result.lines).toEqual(['index.js:1 no-var Unexpected var, use let or const instead.'])
        expect(result.status).toBe(1)
    })

    it('skips the .gitignore paths, the nera-stan.ignores globs and the fixed ignores', () => {
        write('package.json', JSON.stringify({ name: 'x', 'nera-stan': { ignores: ['test/markup/', 'demo/demo.js'] } }))
        write('.gitignore', 'generated/\n/local.js\n')
        const bad = 'var x = 1;\n'
        for (const file of [
            'generated/a.js', 'local.js', 'test/markup/a.js', 'demo/demo.js',
            'public/a.js', 'dist/a.js', 'coverage/a.js', 'test/site/.nera-cache/a.js', 'test/site/public/a.js',
        ]) {
            write(file, bad)
        }
        write('demo/other.js', bad)
        write('sub/local.js', bad)

        const files = new Set(stan([root]).lines.map((line) => line.split(':')[0]))

        expect([...files]).toEqual(['demo/other.js', 'sub/local.js'])
    })

    it('lints .cjs as CommonJS and .mjs as a module', () => {
        write('a.cjs', "const fs = require('fs')\n\nmodule.exports = { fs }\n")
        write('b.mjs', "export const b = 'b';\n")
        const result = stan([root])
        expect(result.lines).toEqual([
            'a.cjs:1 n/prefer-node-protocol Prefer `node:fs` over `fs`.',
            'b.mjs:1 @stylistic/semi Extra semicolon.',
        ])
    })

    it('limits code lines to 120 characters but not strings, URLs or comments', () => {
        const long = 'x'.repeat(130)
        write('index.js', [
            `export const text = '${long}'`,
            `// ${long}`,
            `// https://example.com/${long}`,
            `export const sum = [${Array.from({ length: 40 }, (_, i) => i).join(', ')}]`,
            '',
        ].join('\n'))
        const result = stan([root])
        expect(result.lines).toEqual(['index.js:4 @stylistic/max-len This line has a length of 169. Maximum allowed is 120.'])
    })

    it('requires spaces inside object braces', () => {
        write('index.js', 'export const point = {x: 1}\n')
        const result = stan([root])
        expect(result.lines).toEqual([
            "index.js:1 object-curly-spacing A space is required after '{'.",
            "index.js:1 object-curly-spacing A space is required before '}'.",
        ])
    })

    it('gives browser globals to assets and plugin view scripts, vitest globals to tests', () => {
        write('assets/js/main.js', 'document.title = window.location.host\n')
        write('views/search.js', 'export const doc = new DOMParser().parseFromString(document.title, \'text/html\')\n')
        write('test/a.test.js', "describe('a', () => it('runs', () => expect(1).toBe(1)))\n")
        write('src/a.js', 'export const title = document.title\n')
        const result = stan([root])
        expect(result.lines).toEqual(["src/a.js:1 no-undef 'document' is not defined."])
    })
})

describe('editor config', () => {
    it('exports an array as the default', () => {
        expect(Array.isArray(nera)).toBe(true)
        expect([...nera]).toEqual(createConfig())
    })

    it('records the repo kind, name, root, entry, published files and helper names in settings.nera', () => {
        const helpers = { slugify: '@nera-static/plugin-utils' }
        const testHelpers = { tempDir: '@nera-static/test-utils' }
        const settings = createConfig({ root, helpers, testHelpers }).find((entry) => entry.settings)?.settings
        expect(settings).toEqual({
            nera: {
                kind: 'plugin',
                name: '@nera-static/plugin-fixture',
                root,
                entry: 'index.js',
                published: null,
                helpers,
                testHelpers,
            },
        })
    })

    it('ignores the fixed paths', () => {
        expect(createConfig({ root })[0].ignores).toEqual([...ALWAYS_IGNORED])
    })
})
