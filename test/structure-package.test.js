import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
    ENGINES,
    KEY_ORDER,
    PACKAGE_RULES,
    checkPackage,
    ownPluginUtilsRange,
    packageCheck,
} from '../src/checks/package.js'
import { CHECKS, lint } from '../src/cli.js'

/** A manifest that passes every rule. */
const CLEAN = Object.freeze({
    name: '@nera-static/plugin-sitemap',
    version: '1.0.0',
    type: 'module',
    bin: { 'nera-sitemap': 'bin/publish-template.js' },
    files: ['bin', 'index.js', 'CHANGELOG.md'],
    repository: { type: 'git', url: 'git+https://github.com/seebaermichi/nera-plugin-sitemap.git' },
    engines: { node: '>=22.12.0' },
    dependencies: { '@nera-static/plugin-utils': '^1.8.0' },
})

let root

beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'nera-stan-package-'))
})

afterEach(() => {
    rmSync(root, { recursive: true, force: true })
})

function writePackage(text) {
    writeFileSync(path.join(root, 'package.json'), text)
}

function readText() {
    return readFileSync(path.join(root, 'package.json'), 'utf8')
}

/** A copy of `pkg` without `key`. */
function without(pkg, key) {
    return Object.fromEntries(Object.entries(pkg).filter(([name]) => name !== key))
}

/** Write a manifest with the given keys as 4-space JSON plus a final newline. */
function manifest(pkg) {
    writePackage(`${JSON.stringify(pkg, null, 4)}\n`)
}

async function report(options = {}) {
    const { findings, fixable } = await lint(root, { checks: [packageCheck], ...options })
    return { lines: findings.map(({ file, line, rule }) => `${file}:${line} ${rule}`), findings, fixable }
}

/** The 1-based line of `"key"` in the written manifest. */
function lineOf(key, from = 0) {
    return readText().split('\n').findIndex((line, i) => i >= from && line.trimStart().startsWith(`"${key}"`)) + 1
}

describe('the package check', () => {
    it('is registered in the default checks', () => {
        expect(CHECKS).toContain(packageCheck)
    })

    it('lists its rule ids under the structure/ prefix', () => {
        expect(packageCheck.rules()).toEqual([
            'structure/package-key-order',
            'structure/engines',
            'structure/plugin-utils-range',
            'structure/changelog-in-files',
            'structure/npm-pkg-fix',
        ])
    })

    it('passes a clean manifest', async () => {
        manifest(CLEAN)
        expect((await report()).lines).toEqual([])
    })

    it('lets nera-stan.skip drop a structure rule', async () => {
        manifest({ ...CLEAN, engines: { node: '>=20' }, 'nera-stan': { skip: { 'structure/engines': 'a test' } } })
        expect((await report()).lines).toEqual([])
    })

    it('neither reports nor fixes a skipped rule, and still fixes the others', async () => {
        const pkg = {
            ...without(CLEAN, 'name'),
            name: CLEAN.name,
            files: ['bin'],
            'nera-stan': { skip: { 'structure/package-key-order': 'a test' } },
        }
        manifest(pkg)
        expect((await report({ fix: true })).lines).toEqual([])
        const fixed = JSON.parse(readText())
        expect(Object.keys(fixed)).toEqual(Object.keys(pkg))
        expect(fixed.files).toEqual(['bin', 'CHANGELOG.md'])
    })

    it('leaves the file untouched when every fixable finding is skipped', async () => {
        manifest({ ...without(CLEAN, 'name'), name: CLEAN.name, 'nera-stan': { skip: { 'structure/package-key-order': 'x' } } })
        const before = readText()
        await report({ fix: true })
        expect(readText()).toBe(before)
    })
})

describe('structure/package-key-order', () => {
    it('passes the skeleton order with other keys after it', async () => {
        manifest({ ...CLEAN, private: false, 'nera-stan': { ignores: [] } })
        expect((await report()).lines).toEqual([])
    })

    it('reports the first misplaced key at its line, with the order and the fix', async () => {
        const { engines, ...rest } = CLEAN
        manifest({ engines, ...rest })
        const { findings, fixable } = await report()
        expect(findings).toEqual([{
            file: 'package.json',
            line: lineOf('engines'),
            rule: PACKAGE_RULES.keyOrder,
            message: expect.stringContaining('key "engines" is out of order: "name" belongs here, before "engines"'),
        }])
        expect(findings[0].message).toContain(`the order is ${KEY_ORDER.join(', ')}, then any other key`)
        expect(findings[0].message).toContain('run nera-stan --fix to reorder')
        expect(fixable).toBe(1)
    })

    it('reports a non-skeleton key placed before a skeleton key', async () => {
        const { name, ...rest } = CLEAN
        manifest({ name, private: true, ...rest })
        expect((await report()).findings[0].message)
            .toContain('key "private" is out of order: "private" is no skeleton key and belongs after every skeleton key')
    })

    it('orders nera after engines and optionalDependencies between dependencies and devDependencies', async () => {
        manifest({
            ...without(CLEAN, 'dependencies'),
            nera: { generator: '>=4.13.0' },
            peerDependencies: { '@nera-static/core': '>=4.13.0' },
            dependencies: { '@nera-static/plugin-utils': '^1.8.0' },
            optionalDependencies: { shiki: '^3.0.0' },
            devDependencies: { vitest: '^5.1.2' },
        })
        expect((await report()).lines).toEqual([])
    })

    it('reorders with --fix and keeps every value, the 4-space indent and the final newline', async () => {
        const pkg = { 'nera-stan': { ignores: ['x/'] }, devDependencies: { vitest: '^5' }, ...CLEAN, keywords: ['a'] }
        manifest(pkg)
        const result = await report({ fix: true })
        expect(result.lines).toEqual([])
        const text = readText()
        expect(JSON.parse(text)).toEqual(pkg)
        expect(Object.keys(JSON.parse(text))).toEqual([
            'name', 'version', 'type', 'bin', 'files', 'keywords', 'repository', 'engines',
            'dependencies', 'devDependencies', 'nera-stan',
        ])
        expect(text).toMatch(/^\{\n {4}"name"/)
        expect(text.endsWith('}\n')).toBe(true)
    })

    it('keeps the indent, CRLF line endings and a missing final newline of the file', async () => {
        const { name, ...rest } = CLEAN
        writePackage(JSON.stringify({ ...rest, name }, null, '\t').replaceAll('\n', '\r\n'))
        await report({ fix: true })
        const text = readText()
        expect(text).toBe(JSON.stringify(CLEAN, null, '\t').replaceAll('\n', '\r\n'))
    })

    it('leaves a manifest with nothing to fix untouched, also when its formatting differs', async () => {
        const text = JSON.stringify(CLEAN)
        writePackage(text)
        await report({ fix: true })
        expect(readText()).toBe(text)
    })
})

describe('structure/engines', () => {
    it.each(ENGINES)('passes %s', async (node) => {
        manifest({ ...CLEAN, engines: { node } })
        expect((await report()).lines).toEqual([])
    })

    it('reports another value at the line of engines.node, with the allowed values', async () => {
        manifest({ ...CLEAN, engines: { node: '^20.19.0 || >=22.0.0' } })
        const { findings, fixable } = await report({ fix: true })
        expect(findings).toEqual([{
            file: 'package.json',
            line: lineOf('node'),
            rule: PACKAGE_RULES.engines,
            message: '"engines.node" is "^20.19.0 || >=22.0.0": set it to ">=22.12.0" or "^22.13.0 || >=24" ' +
                '(the second only where a dependency needs Node 22.13)',
        }])
        expect(fixable).toBe(0)
    })

    it('reports a missing engines.node at line 1, also for a private package', async () => {
        manifest({ ...without(CLEAN, 'engines'), private: true })
        const { findings } = await report()
        expect(findings.map(({ line, rule, message }) => [line, rule, message.split(':')[0]]))
            .toEqual([[1, PACKAGE_RULES.engines, '"engines.node" is missing']])
    })
})

describe('structure/plugin-utils-range', () => {
    it('uses the plugin-utils dependency of nera-stan as the floor', () => {
        expect(ownPluginUtilsRange()).toMatch(/^\^1\.\d+\.\d+$/)
    })

    it.each(['^1.8.0', '^1.9.2'])('passes %s against ^1.8.0', (range) => {
        const pkg = { ...CLEAN, dependencies: { '@nera-static/plugin-utils': range } }
        expect(checkPackage(pkg, JSON.stringify(pkg), { pluginUtilsRange: '^1.8.0' })).toEqual([])
    })

    it.each(['^1.6.1', '~1.8.0', '1.8.0', '^2.0.0', 'file:../nera-plugin-utils', '^1.8.0-beta.1'])(
        'reports %s against ^1.8.0',
        (range) => {
            const pkg = { ...CLEAN, dependencies: { '@nera-static/plugin-utils': range } }
            expect(checkPackage(pkg, JSON.stringify(pkg), { pluginUtilsRange: '^1.8.0' }).map(({ rule }) => rule))
                .toEqual([PACKAGE_RULES.pluginUtilsRange])
        },
    )

    it('checks every dependency field at the line of the entry, with what to do', async () => {
        manifest({ ...without(CLEAN, 'dependencies'), devDependencies: { '@nera-static/plugin-utils': '^1.6.1' } })
        const { findings } = await report()
        expect(findings).toEqual([{
            file: 'package.json',
            line: lineOf('@nera-static/plugin-utils'),
            rule: PACKAGE_RULES.pluginUtilsRange,
            message: '"devDependencies.@nera-static/plugin-utils" is "^1.6.1": use a caret range of major 1 ' +
                `no lower than "${ownPluginUtilsRange()}", e.g. "${ownPluginUtilsRange()}", then run npm install`,
        }])
    })

    it('passes a repo without plugin-utils', async () => {
        manifest(without(CLEAN, 'dependencies'))
        expect((await report()).lines).toEqual([])
    })
})

describe('structure/changelog-in-files', () => {
    it.each([['CHANGELOG.md'], ['*.md'], ['./CHANGELOG.md']])('passes files with %s', async (entry) => {
        manifest({ ...CLEAN, files: ['bin', entry] })
        expect((await report()).lines).toEqual([])
    })

    it('passes a manifest without files, which ships everything', async () => {
        manifest(without(CLEAN, 'files'))
        expect((await report()).lines).toEqual([])
    })

    it('reports files without CHANGELOG.md at the line of files', async () => {
        manifest({ ...CLEAN, files: ['bin', 'index.js'] })
        const { findings, fixable } = await report()
        expect(findings).toEqual([{
            file: 'package.json',
            line: lineOf('files'),
            rule: PACKAGE_RULES.changelogInFiles,
            message: '"files" does not ship CHANGELOG.md: add "CHANGELOG.md" to "files" (run nera-stan --fix)',
        }])
        expect(fixable).toBe(1)
    })

    it('adds CHANGELOG.md with --fix', async () => {
        manifest({ ...CLEAN, files: ['bin', 'index.js'] })
        expect((await report({ fix: true })).lines).toEqual([])
        expect(JSON.parse(readText()).files).toEqual(['bin', 'index.js', 'CHANGELOG.md'])
    })

    it('does not count a negated CHANGELOG.md as fixable and leaves the file alone', async () => {
        manifest({ ...CLEAN, files: ['bin', '!CHANGELOG.md'] })
        const before = readText()
        const { lines, fixable } = await report({ fix: true })
        expect(lines).toEqual([`package.json:${lineOf('files')} ${PACKAGE_RULES.changelogInFiles}`])
        expect(fixable).toBe(0)
        expect(readText()).toBe(before)
    })

    it('exempts a private package', async () => {
        manifest({ ...CLEAN, files: ['bin'], private: true })
        expect((await report()).lines).toEqual([])
    })
})

describe('structure/npm-pkg-fix', () => {
    it('reports a bin path with a leading ./ at its line', async () => {
        manifest({ ...CLEAN, bin: { 'nera-sitemap': './bin/publish-template.js' } })
        const { findings } = await report()
        expect(findings).toEqual([{
            file: 'package.json',
            line: lineOf('nera-sitemap'),
            rule: PACKAGE_RULES.npmPkgFix,
            message: '"bin.nera-sitemap" is "./bin/publish-template.js": write it without the leading "./", ' +
                'as npm pkg fix does: "bin/publish-template.js" (run nera-stan --fix)',
        }])
    })

    it('reports a string bin with a leading ./', async () => {
        manifest({ ...CLEAN, bin: './bin/cli.js' })
        expect((await report()).findings.map(({ message }) => message.split(':')[0]))
            .toEqual(['"bin" is "./bin/cli.js"'])
    })

    it('reports a repository.url without git+ at its line', async () => {
        manifest({ ...CLEAN, repository: { type: 'git', url: 'https://github.com/seebaermichi/nera.git' } })
        const { findings, fixable } = await report()
        expect(findings).toEqual([{
            file: 'package.json',
            line: lineOf('url', lineOf('repository')),
            rule: PACKAGE_RULES.npmPkgFix,
            message: '"repository.url" is "https://github.com/seebaermichi/nera.git": write it with the "git+" ' +
                'prefix, as npm pkg fix does: "git+https://github.com/seebaermichi/nera.git" (run nera-stan --fix)',
        }])
        expect(fixable).toBe(1)
    })

    it('reports a git:// url without a fix', async () => {
        manifest({ ...CLEAN, repository: { type: 'git', url: 'git://github.com/a/b.git' } })
        const { findings, fixable } = await report()
        expect(findings[0].message).toContain('e.g. "git+https://github.com/<owner>/<repo>.git"')
        expect(fixable).toBe(0)
    })

    it('writes both npm pkg fix forms with --fix and changes nothing else', async () => {
        const pkg = {
            ...CLEAN,
            bin: { a: './bin/a.js', b: 'bin/b.js' },
            repository: { type: 'git', url: 'https://github.com/seebaermichi/nera.git' },
        }
        manifest(pkg)
        expect((await report({ fix: true })).lines).toEqual([])
        expect(JSON.parse(readText())).toEqual({
            ...pkg,
            bin: { a: 'bin/a.js', b: 'bin/b.js' },
            repository: { type: 'git', url: 'git+https://github.com/seebaermichi/nera.git' },
        })
    })

    it('exempts a private package, also from the fix', async () => {
        const pkg = { ...CLEAN, bin: './bin/cli.js', private: true }
        manifest(pkg)
        expect((await report({ fix: true })).lines).toEqual([])
        expect(JSON.parse(readText())).toEqual(pkg)
    })
})
