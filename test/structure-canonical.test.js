import {
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
    CANONICAL_DIR,
    CANONICAL_FILES,
    CANONICAL_RULES,
    TEST_SCRIPTS,
    WILDCARD,
    canonicalCheck,
} from '../src/checks/canonical.js'
import { CHECKS, lint } from '../src/cli.js'
import { VARIANTS } from '../src/settings.js'

const TEST_YML = '.github/workflows/test.yml'
const PUBLISH_YML = '.github/workflows/publish.yml'

/** A plugin manifest with the canonical test scripts. */
const PLUGIN = Object.freeze({
    name: '@nera-static/plugin-sitemap',
    type: 'module',
    scripts: { 'lint': 'nera-stan', 'test': 'vitest run', 'test:watch': 'vitest', 'prepare': 'husky' },
})

let root
let outside

beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'nera-stan-canonical-'))
    outside = mkdtempSync(path.join(tmpdir(), 'nera-stan-outside-'))
})

afterEach(() => {
    rmSync(root, { recursive: true, force: true })
    rmSync(outside, { recursive: true, force: true })
})

function write(file, text) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text)
}

function read(file) {
    return readFileSync(path.join(root, file), 'utf8')
}

function canonical(source) {
    return readFileSync(path.join(CANONICAL_DIR, source), 'utf8')
}

function manifest(pkg) {
    write('package.json', `${JSON.stringify(pkg, null, 4)}\n`)
}

/** A repo with the given manifest, a test, and every canonical file as `canonical/` holds it. */
function repo(pkg = PLUGIN) {
    manifest(pkg)
    for (const { file, source } of CANONICAL_FILES) {
        write(file, canonical(source))
    }
    write('test/index.test.js', '')
    write('test/helpers.js', '')
}

async function report(options = {}) {
    const { findings, fixable } = await lint(root, { checks: [canonicalCheck], ...options })
    return { lines: findings.map(({ file, line, rule }) => `${file}:${line} ${rule}`), findings, fixable }
}

/** Every file below `dir`, relative to it. */
function filesBelow(dir) {
    return readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
}

describe('the canonical check', () => {
    it('is registered in the default checks, after the package check', () => {
        expect(CHECKS.at(-1)).toBe(canonicalCheck)
        expect(canonicalCheck.rules()).toEqual([
            'structure/canonical-file',
            'structure/test-scripts',
            'structure/test-layout',
        ])
    })

    it('ships a copy of every canonical file and every variant', () => {
        for (const { source } of CANONICAL_FILES) {
            expect(existsSync(path.join(CANONICAL_DIR, source)), source).toBe(true)
        }
        for (const [file, variants] of Object.entries(VARIANTS)) {
            const { source } = CANONICAL_FILES.find((entry) => entry.file === file)
            for (const variant of variants) {
                expect(existsSync(path.join(CANONICAL_DIR, 'variants', variant, source)), variant).toBe(true)
            }
        }
    })

    it('reports nothing for a repo with the canonical files', async () => {
        repo()
        expect((await report()).lines).toEqual([])
    })

    it('ignores full-line comments, so the Node-matrix comment variants count as equal', async () => {
        repo()
        write(TEST_YML, canonical('github/workflows/test.yml')
            .replace(/^( +)# Node 20 reached.*$/m, '$1# Node 22 and 24 only.\n$1# A second comment line.'))
        expect((await report()).lines).toEqual([])
    })
})

describe('structure/canonical-file', () => {
    it('reports the first differing line and --fix writes the canonical copy', async () => {
        repo()
        const changed = canonical('github/workflows/test.yml').replace('node-version: [22, 24]', 'node-version: [22]')
        write(TEST_YML, changed)
        const line = changed.split('\n').findIndex((text) => text.includes('[22]')) + 1

        const { findings, fixable } = await report()
        expect(findings).toEqual([{
            file: TEST_YML,
            line,
            rule: CANONICAL_RULES.canonicalFile,
            message: 'the file differs from nera-stan\'s canonical .github/workflows/test.yml: expected ' +
                '"                node-version: [22, 24]", found "                node-version: [22]"; run ' +
                'nera-stan --fix to write nera-stan\'s canonical .github/workflows/test.yml, or name one of its ' +
                'variants ("image-cache", "windows-smoke", "dist-check", "validate-templates") under ' +
                '"nera-stan.variants"',
        }])
        expect(fixable).toBe(1)

        expect((await report({ fix: true })).lines).toEqual([])
        expect(read(TEST_YML)).toBe(canonical('github/workflows/test.yml'))
    })

    it('reports an indentation change, which the message shows', async () => {
        repo()
        write('.husky/pre-push', '  npx vitest run\n')
        const { findings } = await report()
        expect(findings[0].message).toContain('expected "npx vitest run", found "  npx vitest run"')
    })

    it('reports a file that is longer or shorter than the copy', async () => {
        repo()
        write('.husky/pre-push', 'npx vitest run\nnpm run lint\n')
        write('.editorconfig', 'root = true\n')
        const { findings } = await report()
        expect(findings.map(({ file, line }) => `${file}:${line}`)).toEqual(['.editorconfig:1', '.husky/pre-push:2'])
        expect(findings[0].message).toContain('found the end of the file')
        expect(findings[1].message).toContain('expected the end of the file, found "npm run lint"')
    })

    it('names an empty line in the message instead of quoting it', async () => {
        repo()
        write('.husky/pre-push', 'npx vitest run\n\nnpm run lint\n')
        const { findings } = await report()
        expect(findings.map(({ file, line }) => `${file}:${line}`)).toEqual(['.husky/pre-push:2'])
        expect(findings[0].message).toContain('expected the end of the file, found an empty line;')
    })

    it('reports a missing file and --fix writes it with its folders', async () => {
        repo()
        rmSync(path.join(root, '.github'), { recursive: true })
        expect((await report()).lines).toEqual([
            '.github/FUNDING.yml:1 structure/canonical-file',
            '.github/dependabot.yml:1 structure/canonical-file',
            '.github/workflows/publish.yml:1 structure/canonical-file',
            '.github/workflows/test.yml:1 structure/canonical-file',
        ])

        expect((await report({ fix: true })).lines).toEqual([])
        expect(read(PUBLISH_YML)).toBe(canonical('github/workflows/publish.yml'))
    })

    it('wants no publish.yml in a private package', async () => {
        repo({ ...PLUGIN, private: true })
        rmSync(path.join(root, PUBLISH_YML))
        expect((await report()).lines).toEqual([])
    })

    it('checks only the editor, Dependabot and FUNDING files of a site', async () => {
        manifest({ name: 'my-site', dependencies: { '@nera-static/nera': '^1.0.0' } })
        write('src/thing.spec.js', '')
        expect((await report()).lines).toEqual([
            '.editorconfig:1 structure/canonical-file',
            '.github/FUNDING.yml:1 structure/canonical-file',
            '.github/dependabot.yml:1 structure/canonical-file',
        ])
    })

    it('wants none of the repo-level files from a nested package, but still its editor and vitest config', async () => {
        repo({ ...PLUGIN, 'private': true, 'nera-stan': { nested: 'part of a larger repo' } })
        for (const folder of ['.github', '.husky']) {
            rmSync(path.join(root, folder), { recursive: true })
        }
        rmSync(path.join(root, '.editorconfig'))
        write('vitest.config.js', 'export default {}\n')
        manifest({ ...PLUGIN, 'private': true, 'scripts': {}, 'nera-stan': { nested: 'part of a larger repo' } })

        expect((await report({ fix: true })).lines).toEqual([
            'vitest.config.js:1 structure/canonical-file',
        ])
        expect(read('.editorconfig')).toBe(canonical('editorconfig'))
        expect(JSON.parse(read('package.json')).scripts).toEqual(TEST_SCRIPTS)
        for (const { file, repo: atRoot } of CANONICAL_FILES) {
            expect(existsSync(path.join(root, file)), file).toBe(!atRoot)
        }
    })

    it('drops exactly the repo-level files for a nested package', async () => {
        manifest({ ...PLUGIN, 'nera-stan': { nested: 'part of a larger repo' } })
        write('test/index.test.js', '')
        expect((await report()).lines).toEqual([
            '.editorconfig:1 structure/canonical-file',
            'vitest.config.js:1 structure/canonical-file',
        ])
        expect(CANONICAL_FILES.filter((entry) => entry.repo).map((entry) => entry.file)).toEqual([
            '.husky/pre-push',
            TEST_YML,
            PUBLISH_YML,
            '.github/dependabot.yml',
            '.github/FUNDING.yml',
        ])
    })

    it('neither reports nor fixes a skipped rule', async () => {
        repo({ ...PLUGIN, 'nera-stan': { skip: { 'structure/canonical-file': 'own workflows' } } })
        write(TEST_YML, 'name: Test\n')
        expect((await report({ fix: true })).lines).toEqual([])
        expect(read(TEST_YML)).toBe('name: Test\n')
    })

    it('writes only inside the repo, never through a symlinked folder', async () => {
        repo()
        rmSync(path.join(root, '.github'), { recursive: true })
        symlinkSync(outside, path.join(root, '.github'))

        const { findings } = await report({ fix: true })
        expect(findings).toContainEqual({
            file: TEST_YML,
            line: 1,
            rule: CANONICAL_RULES.canonicalFile,
            message: `"${TEST_YML}" is missing: nera-stan --fix writes only inside the repo, and this path leads ` +
                'out of it through a symlink: replace the symlink with the file',
        })
        expect(filesBelow(outside)).toEqual([])
    })

    it('never writes through a dangling symlink', async () => {
        repo()
        const target = path.join(outside, 'pre-push')
        rmSync(path.join(root, '.husky/pre-push'))
        symlinkSync(target, path.join(root, '.husky/pre-push'))

        expect((await report({ fix: true })).lines).toEqual(['.husky/pre-push:1 structure/canonical-file'])
        expect(existsSync(target)).toBe(false)
    })
})

describe('variants', () => {
    /** The image-cache copy with its open parts filled in as a starter has them. */
    function filledImageCache(source) {
        return canonical(`variants/image-cache/${source}`)
            .replace(`Cache ${WILDCARD}`, 'Cache the image variants')
            .replace(`${WILDCARD}.nera-cache`, '.nera-cache')
            .replace(`hashFiles(${WILDCARD})`, 'hashFiles(\'theme/assets/**\', \'package-lock.json\')')
    }

    it('accepts the named variant with its open parts filled in', async () => {
        repo({ ...PLUGIN, 'nera-stan': { variants: { [TEST_YML]: 'image-cache', [PUBLISH_YML]: 'image-cache' } } })
        write(TEST_YML, filledImageCache('github/workflows/test.yml'))
        write(PUBLISH_YML, filledImageCache('github/workflows/publish.yml'))
        expect((await report()).lines).toEqual([])
    })

    it('reports the variant without the setting and points to it', async () => {
        repo()
        write(TEST_YML, filledImageCache('github/workflows/test.yml'))
        const { findings } = await report()
        expect(findings).toHaveLength(1)
        expect(findings[0].message).toMatch(/expected " {12}- name: Run tests", found " {12}- name: Cache /)
        expect(findings[0].message).toContain('"image-cache"')
    })

    it('leaves a differing variant with open parts to the repo', async () => {
        repo({ ...PLUGIN, 'nera-stan': { variants: { [TEST_YML]: 'image-cache' } } })
        const { findings, fixable } = await report({ fix: true })
        expect(findings).toEqual([expect.objectContaining({ file: TEST_YML, rule: CANONICAL_RULES.canonicalFile })])
        expect(findings[0].message).toContain('the "image-cache" variant of nera-stan\'s canonical')
        expect(findings[0].message).toContain(
            'write it as node_modules/@nera-static/stan/canonical/variants/image-cache/github/workflows/test.yml ' +
            'shows, filling in the parts marked {{any}}',
        )
        expect(fixable).toBe(0)
        expect(read(TEST_YML)).toBe(canonical('github/workflows/test.yml'))
    })

    it('fixes a variant without open parts to the variant copy', async () => {
        repo({ ...PLUGIN, 'nera-stan': { variants: { [TEST_YML]: 'validate-templates' } } })
        expect((await report()).fixable).toBe(1)
        expect((await report({ fix: true })).lines).toEqual([])
        expect(read(TEST_YML)).toBe(canonical('variants/validate-templates/github/workflows/test.yml'))
    })

    it('fixes a Dependabot config to the plugin-floors variant, which leaves out plugin minors and majors', async () => {
        const file = '.github/dependabot.yml'
        repo({ ...PLUGIN, 'nera-stan': { variants: { [file]: 'plugin-floors' } } })
        expect((await report()).lines).toEqual([`${file}:11 structure/canonical-file`])
        expect((await report({ fix: true })).lines).toEqual([])
        expect(read(file)).toBe(canonical('variants/plugin-floors/github/dependabot.yml'))
        expect(read(file)).toContain([
            '          - dependency-name: \'@nera-static/plugin-*\'',
            '            update-types: [\'version-update:semver-minor\', \'version-update:semver-major\']',
        ].join('\n'))
    })
})

describe('vitest.config.js', () => {
    it('accepts the preset with the repo\'s own options', async () => {
        repo()
        write('vitest.config.js', [
            'import { neraConfig as preset } from \'@nera-static/test-utils/vitest\'',
            '',
            'export default preset({',
            '    // every test builds a site',
            '    testTimeout: 120000,',
            '})',
            '',
        ].join('\n'))
        expect((await report()).lines).toEqual([])
    })

    it('lets @nera-static/test-utils import the preset from the file its ./vitest export names', async () => {
        repo({ ...PLUGIN, name: '@nera-static/test-utils', exports: { './vitest': './src/vitest.js' } })
        write('vitest.config.js', 'import { neraConfig } from \'./src/vitest.js\'\n\nexport default neraConfig()\n')
        expect((await report()).lines).toEqual([])
    })

    it.each([
        ['another package', '@nera-static/plugin-sitemap', './src/vitest.js'],
        ['test-utils, from a file its ./vitest export does not name', '@nera-static/test-utils', './src/other.js'],
    ])('reports a relative preset import in %s', async (_label, name, from) => {
        repo({ ...PLUGIN, name, exports: { './vitest': './src/vitest.js' } })
        write('vitest.config.js', `import { neraConfig } from '${from}'\n\nexport default neraConfig()\n`)
        expect((await report()).lines).toEqual(['vitest.config.js:3 structure/canonical-file'])
    })

    it('reports a config without the preset and leaves it to the repo', async () => {
        repo()
        const own = 'import { defineConfig } from \'vitest/config\'\n\nexport default defineConfig({ test: {} })\n'
        write('vitest.config.js', own)
        const { findings, fixable } = await report({ fix: true })
        expect(findings).toEqual([{
            file: 'vitest.config.js',
            line: 3,
            rule: CANONICAL_RULES.canonicalFile,
            message: 'the config does not use the test-utils preset: write "import { neraConfig } from ' +
                '\'@nera-static/test-utils/vitest\'" and "export default neraConfig()", passing only the options ' +
                'the repo needs (each with a comment why) as one object, e.g. neraConfig({ testTimeout: 30000 })',
        }])
        expect(fixable).toBe(0)
        expect(read('vitest.config.js')).toBe(own)
    })

    it.each([
        ['an argument that is not an object', 'export default neraConfig(options)'],
        ['two arguments', 'export default neraConfig({}, {})'],
        ['another function', 'export default other()'],
    ])('reports the preset called with %s', async (_label, line) => {
        repo()
        write('vitest.config.js', `import { neraConfig } from '@nera-static/test-utils/vitest'\n\n${line}\n`)
        expect((await report()).lines).toEqual(['vitest.config.js:3 structure/canonical-file'])
    })

    it('reports a config that does not parse', async () => {
        repo()
        write('vitest.config.js', 'export default {\n')
        const { findings } = await report()
        expect(findings[0].message).toMatch(/^the file cannot be parsed \(/)
    })

    it('writes a missing config with --fix', async () => {
        repo()
        rmSync(path.join(root, 'vitest.config.js'))
        expect((await report()).lines).toEqual(['vitest.config.js:1 structure/canonical-file'])
        expect((await report({ fix: true })).lines).toEqual([])
        expect(read('vitest.config.js')).toBe(canonical('vitest.config.js'))
    })
})

describe('structure/test-scripts', () => {
    it('fixes scripts that only ran vitest and puts test:watch after test', async () => {
        repo({ ...PLUGIN, scripts: { lint: 'nera-stan', test: 'vitest', prepare: 'husky' } })
        const { findings, fixable } = await report()
        expect(findings).toEqual([
            expect.objectContaining({ line: 4, message: expect.stringMatching(/^the script "test:watch" is missing/) }),
            {
                file: 'package.json',
                line: 6,
                rule: CANONICAL_RULES.testScripts,
                message: 'the script "test" is "vitest", but must be "vitest run" (npm test runs the tests once, ' +
                    'npm run test:watch watches): run nera-stan --fix',
            },
        ])
        expect(fixable).toBe(2)

        expect((await report({ fix: true })).lines).toEqual([])
        expect(Object.entries(JSON.parse(read('package.json')).scripts))
            .toEqual([['lint', 'nera-stan'], ...Object.entries(TEST_SCRIPTS), ['prepare', 'husky']])
    })

    it('adds the scripts at their place in the key order', async () => {
        repo({ name: PLUGIN.name, type: 'module', files: ['index.js'] })
        await report({ fix: true })
        expect(Object.keys(JSON.parse(read('package.json')))).toEqual(['name', 'type', 'scripts', 'files'])
        expect(read('package.json')).toMatch(/\n {4}"scripts": \{\n {8}"test": "vitest run",/)
    })

    it('never writes a package.json that is a symlink out of the repo', async () => {
        repo({ ...PLUGIN, scripts: { test: 'vitest' } })
        const target = path.join(outside, 'package.json')
        const text = read('package.json')
        writeFileSync(target, text)
        rmSync(path.join(root, 'package.json'))
        symlinkSync(target, path.join(root, 'package.json'))

        const { findings } = await report({ fix: true })
        expect(findings.map(({ message }) => message)).toContain('the script "test" is "vitest", but must be ' +
            '"vitest run" (npm test runs the tests once, npm run test:watch watches): nera-stan --fix writes only ' +
            'inside the repo, and this path leads out of it through a symlink: replace the symlink with the file')
        expect(readFileSync(target, 'utf8')).toBe(text)
    })

    it('leaves a script that does more than run vitest to the repo', async () => {
        repo({ ...PLUGIN, scripts: { ...PLUGIN.scripts, test: 'vitest run --coverage' } })
        const { findings, fixable } = await report({ fix: true })
        expect(findings.map(({ message }) => message)).toEqual([
            'the script "test" is "vitest run --coverage", but must be "vitest run" (npm test runs the tests ' +
            'once, npm run test:watch watches): set it to "vitest run"',
        ])
        expect(fixable).toBe(0)
    })
})

describe('structure/test-layout', () => {
    it('reports tests outside test/, with an infix, as .spec. or not .js', async () => {
        repo()
        write('src/test/core.test.js', '')
        write('test/navigation.unit.test.js', '')
        write('test/simple.integration.test.js', '')
        write('test/thing.spec.js', '')
        write('test/esm.test.mjs', '')
        write('test/fixtures/site/pages/index.md', '')

        const { findings } = await report()
        expect(findings.map(({ file, message }) => `${file}: ${message}`)).toEqual([
            'src/test/core.test.js: the test is not where or how a Nera test is named, since it lies outside ' +
                'test/: rename it to "test/core.test.js" and fix its relative imports',
            'test/esm.test.mjs: the test is not where or how a Nera test is named, since it ends in .mjs instead ' +
                'of .js: rename it to "test/esm.test.js" and fix its relative imports',
            'test/navigation.unit.test.js: the test is not where or how a Nera test is named, since its name ' +
                'carries the infix ".unit.": rename it to "test/navigation.test.js" and fix its relative imports',
            'test/simple.integration.test.js: the test is not where or how a Nera test is named, since its name ' +
                'carries the infix ".integration.": rename it to "test/simple.test.js" (the end-to-end test ' +
                'through core or the CLI is test/integration.test.js) and fix its relative imports',
            'test/thing.spec.js: the test is not where or how a Nera test is named, since it is named .spec. ' +
                'instead of .test.: rename it to "test/thing.test.js" and fix its relative imports',
        ])
        expect(findings.every(({ line }) => line === 1)).toBe(true)
    })

    it('skips ignored folders', async () => {
        repo({ ...PLUGIN, 'nera-stan': { ignores: ['vendor/'] } })
        write('.gitignore', 'build/\n')
        write('build/a.test.js', '')
        write('vendor/b.spec.js', '')
        cpSync(path.join(root, 'test'), path.join(root, 'node_modules/x/test'), { recursive: true })
        write('node_modules/x/c.test.js', '')
        expect((await report()).lines).toEqual([])
    })
})
