import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { escapeRegExp } from '@nera-static/plugin-utils/html'
import { isInside } from '@nera-static/plugin-utils/urls'
import { isPlainObject } from '@nera-static/plugin-utils/values'
import * as espree from 'espree'

import { listFiles } from '../eslint/files.js'
import { kindOf } from '../kind.js'
import { repoFile } from '../repo-files.js'
import { CONFIG_KEY, VARIANTS } from '../settings.js'
import { KEY_ORDER, STRUCTURE_PREFIX, keyLines, serialize } from './package.js'

/** The rule ids the canonical check reports. */
export const CANONICAL_RULES = Object.freeze({
    canonicalFile: `${STRUCTURE_PREFIX}canonical-file`,
    testScripts: `${STRUCTURE_PREFIX}test-scripts`,
    testLayout: `${STRUCTURE_PREFIX}test-layout`,
})

/** The folder of the canonical copies inside this package (D8). */
export const CANONICAL_DIR = fileURLToPath(new URL('../../canonical/', import.meta.url))

/**
 * The canonical files every repo carries: `file` its path in the repo, `source` its copy under
 * `canonical/` (without leading dots, so npm ships it). A site carries only the files marked
 * `site`; `publish.yml` belongs to a published package (no `"private": true`) only. The copies
 * are the fleet majority of 4-tooling-themes §1.4 and the target files of the repo templates
 * (`generator/scripts/templates/common/`).
 */
export const CANONICAL_FILES = Object.freeze([
    { file: '.editorconfig', source: 'editorconfig', site: true },
    { file: 'vitest.config.js', source: 'vitest.config.js' },
    { file: '.husky/pre-push', source: 'husky/pre-push' },
    { file: '.github/workflows/test.yml', source: 'github/workflows/test.yml' },
    { file: '.github/workflows/publish.yml', source: 'github/workflows/publish.yml', published: true },
    { file: '.github/dependabot.yml', source: 'github/dependabot.yml', site: true },
    { file: '.github/FUNDING.yml', source: 'github/FUNDING.yml', site: true },
].map(Object.freeze))

/** The scripts every repo with tests has (3-tests §4.3). */
export const TEST_SCRIPTS = Object.freeze({ 'test': 'vitest run', 'test:watch': 'vitest' })

/** In a variant copy, a part of a line that may hold anything, e.g. a cache `path:`. */
export const WILDCARD = '{{any}}'

/** The module the vitest preset comes from, and its export (3-tests §4.2). */
const PRESET_MODULE = '@nera-static/test-utils/vitest'
const PRESET = 'neraConfig'
/** The package that ships the preset; its own config imports the preset from its source. */
const TEST_UTILS = '@nera-static/test-utils'
const VITEST_CONFIG = 'vitest.config.js'
const PACKAGE = 'package.json'
const INSTALLED = 'node_modules/@nera-static/stan/canonical'
const COMMENT_LINE = /^\s*#/
/** A `test`/`test:watch` value that only runs vitest, so `--fix` may replace it. */
const PLAIN_VITEST = /^vitest(?: (?:run|--run|watch|--watch))?$/
/** Every file that looks like a test, wherever it is. */
const TEST_LIKE = '**/*.{test,spec}.{js,mjs,cjs}'
const TEST_NAME = /^(?<name>.+?)(?:\.(?<infix>unit|integration|template))?\.(?<kind>test|spec)\.(?<ext>[cm]?js)$/
const TEST_DIR = 'test/'

/**
 * The canonical check: the canonical files against the copies in `canonical/` (or the variant a
 * repo names under `nera-stan.variants`), compared without full-line `#` comments (D8);
 * `vitest.config.js` against the test-utils preset; the `test`/`test:watch` scripts; and the
 * test layout. `--fix` (D7) writes a missing or differing canonical file, a missing
 * `vitest.config.js` and the test scripts when they only ran vitest; it writes inside the repo
 * only. A variant with an open part (`{{any}}`) and a `vitest.config.js` with its own options
 * are fixed by hand. A site gets only the files marked `site`.
 */
export const canonicalCheck = Object.freeze({
    name: 'canonical',

    /**
     * Every rule id this check can report.
     *
     * @returns {string[]}
     */
    rules() {
        return Object.values(CANONICAL_RULES)
    },

    /**
     * Check the repo's canonical files, test scripts and test layout.
     *
     * A rule under `nera-stan.skip` neither reports nor fixes.
     *
     * @param {{ root: string, pkg: object, settings: object, fix: boolean }} context
     * @returns {Promise<{ findings: { file: string, line: number, rule: string, message: string,
     *     fixable: boolean }[] }>}
     */
    async run(context) {
        const { root, pkg, settings } = context
        const fix = context.fix === true
        const active = (rule) => !Object.hasOwn(settings.skip, rule)
        const site = kindOf(pkg) === 'site'
        const files = CANONICAL_FILES
            .filter((entry) => !site || entry.site)
            .filter((entry) => !entry.published || pkg.private !== true)
        const fixFiles = fix && active(CANONICAL_RULES.canonicalFile)

        const findings = files.flatMap((entry) => (entry.file === VITEST_CONFIG
            ? vitestConfig(root, pkg, fixFiles)
            : canonicalFile(root, entry, settings.variants[entry.file], fixFiles)))
        if (!site) {
            findings.push(...testScripts(root, fix && active(CANONICAL_RULES.testScripts)))
            findings.push(...await testLayout(context))
        }
        return { findings }
    },
})

/**
 * `structure/canonical-file` for one file: present and, without full-line comments, equal to
 * the canonical copy or the named variant line by line.
 */
function canonicalFile(root, { file, source }, variant, fix) {
    const rule = CANONICAL_RULES.canonicalFile
    const copy = variant ? `variants/${variant}/${source}` : source
    const canonical = readFileSync(path.join(CANONICAL_DIR, copy), 'utf8')
    const open = canonical.includes(WILDCARD)
    const what = variant ? `the "${variant}" variant of nera-stan's canonical ${file}` : `nera-stan's canonical ${file}`
    const byHand = `write it as ${INSTALLED}/${copy} shows, filling in the parts marked ${WILDCARD}`
    const actual = readText(root, file)

    const tried = fix && !open
    if (actual === null) {
        if (tried && writeInside(root, file, canonical)) {
            return []
        }
        const todo = open ? byHand : fixHint(tried, 'run nera-stan --fix to write it')
        return [{ file, line: 1, rule, fixable: !open, message: `"${file}" is missing: ${todo}` }]
    }

    const difference = firstDifference(contentLines(canonical), contentLines(actual))
    if (difference === null) {
        return []
    }
    if (tried && writeInside(root, file, canonical)) {
        return []
    }
    const { line, expected, found } = difference
    const others = (VARIANTS[file] ?? []).filter((name) => name !== variant)
    const alternative = others.length > 0
        ? `, or name one of its variants (${others.map((name) => `"${name}"`).join(', ')}) under "${CONFIG_KEY}.variants"`
        : ''
    const todo = open ? byHand : fixHint(tried, `run nera-stan --fix to write ${what}${alternative}`)
    return [{
        file,
        line: line ?? lineCount(actual),
        rule,
        fixable: !open,
        message: `the file differs from ${what}: expected ${quoted(expected)}, found ${quoted(found)}; ${todo}`,
    }]
}

/** The lines that count: without full-line `#` comments and trailing blank lines (D8). */
function contentLines(text) {
    const lines = text.split(/\r?\n/)
        .map((content, index) => ({ content, line: index + 1 }))
        .filter(({ content }) => !COMMENT_LINE.test(content))
    while (lines.length > 0 && lines.at(-1).content.trim() === '') {
        lines.pop()
    }
    return lines
}

/** The first line where `actual` leaves `expected`, `null` when they match. */
function firstDifference(expected, actual) {
    const length = Math.max(expected.length, actual.length)
    for (let index = 0; index < length; index++) {
        const want = expected[index]
        const have = actual[index]
        if (!want || !have || !lineMatches(want.content, have.content)) {
            return { line: have?.line, expected: want?.content, found: have?.content }
        }
    }
    return null
}

/** A canonical line matches itself, or, with a `{{any}}`, any text in its place. */
function lineMatches(expected, actual) {
    if (!expected.includes(WILDCARD)) {
        return expected === actual
    }
    const source = expected.split(WILDCARD).map(escapeRegExp).join('.*')
    return new RegExp(`^${source}$`).test(actual)
}

/**
 * `structure/canonical-file` for `vitest.config.js`: it builds the config with the test-utils
 * preset, `export default neraConfig()` with at most one object of the repo's own options.
 */
function vitestConfig(root, pkg, fix) {
    const rule = CANONICAL_RULES.canonicalFile
    const file = VITEST_CONFIG
    const source = readText(root, file)
    if (source === null) {
        if (fix && writeInside(root, file, readFileSync(path.join(CANONICAL_DIR, file), 'utf8'))) {
            return []
        }
        const todo = fixHint(fix, 'run nera-stan --fix to write the preset config')
        return [{ file, line: 1, rule, fixable: true, message: `"${file}" is missing: ${todo} ` +
            '(and add @nera-static/test-utils to devDependencies)' }]
    }

    const preset = `"import { ${PRESET} } from '${PRESET_MODULE}'" and "export default ${PRESET}()"`
    let ast
    try {
        ast = espree.parse(source, { ecmaVersion: 'latest', sourceType: 'module', loc: true })
    } catch (error) {
        return [{ file, line: error.lineNumber ?? 1, rule, fixable: false, message: 'the file cannot be parsed ' +
            `(${error.message}): fix it, then build the config with ${preset}` }]
    }

    const modules = presetModules(pkg)
    const local = ast.body
        .filter((node) => node.type === 'ImportDeclaration' && modules.includes(moduleId(node.source.value)))
        .flatMap((node) => node.specifiers)
        .find((specifier) => specifier.type === 'ImportSpecifier' && specifier.imported.name === PRESET)?.local.name
    const exported = ast.body.find((node) => node.type === 'ExportDefaultDeclaration')
    const call = exported?.declaration
    const usesPreset = local !== undefined && call?.type === 'CallExpression' &&
        call.callee.type === 'Identifier' && call.callee.name === local &&
        call.arguments.length <= 1 && call.arguments.every((argument) => argument.type === 'ObjectExpression')
    if (usesPreset) {
        return []
    }
    return [{
        file,
        line: exported?.loc.start.line ?? 1,
        rule,
        fixable: false,
        message: `the config does not use the test-utils preset: write ${preset}, passing only the options ` +
            `the repo needs (each with a comment why) as one object, e.g. ${PRESET}({ testTimeout: 30000 })`,
    }]
}

/**
 * The modules a `vitest.config.js` may import the preset from: the test-utils subpath, and in
 * test-utils itself the file its `./vitest` export names, since a package cannot install itself.
 */
function presetModules(pkg) {
    const own = pkg.name === TEST_UTILS && isPlainObject(pkg.exports) && typeof pkg.exports['./vitest'] === 'string'
        ? [moduleId(pkg.exports['./vitest'])]
        : []
    return [PRESET_MODULE, ...own]
}

/** A module specifier with a relative path written one way: `./src/x.js` and `./src/../src/x.js` alike. */
function moduleId(specifier) {
    return specifier.startsWith('.') ? `./${path.posix.normalize(specifier)}` : specifier
}

/**
 * `structure/test-scripts`: `test` is `vitest run` and `test:watch` is `vitest`. `--fix` sets
 * a missing script and one that only ran vitest; any other value is the repo's to change.
 */
function testScripts(root, fix) {
    const rule = CANONICAL_RULES.testScripts
    const file = path.join(root, PACKAGE)
    const text = readFileSync(file, 'utf8')
    const pkg = JSON.parse(text)
    const scripts = isPlainObject(pkg.scripts) ? pkg.scripts : {}
    const wrong = Object.entries(TEST_SCRIPTS).filter(([name, value]) => scripts[name] !== value)
    const fixable = (name) => scripts[name] === undefined || PLAIN_VITEST.test(scripts[name])

    const tried = fix && wrong.some(([name]) => fixable(name))
    if (tried) {
        const fixed = { ...scripts }
        for (const [name, value] of wrong.filter(([script]) => fixable(script))) {
            fixed[name] = value
        }
        if (writeInside(root, PACKAGE, serialize(withScripts(pkg, orderScripts(fixed)), text))) {
            return testScripts(root, false)
        }
    }

    const lineOf = keyLines(text)
    return wrong.map(([name, value]) => {
        const found = scripts[name] === undefined ? 'is missing' : `is ${JSON.stringify(scripts[name])}`
        const todo = fixable(name) ? fixHint(tried, 'run nera-stan --fix') : `set it to ${JSON.stringify(value)}`
        return {
            file: PACKAGE,
            line: lineOf('scripts', name),
            rule,
            fixable: fixable(name),
            message: `the script "${name}" ${found}, but must be ${JSON.stringify(value)} ` +
                `(npm test runs the tests once, npm run test:watch watches): ${todo}`,
        }
    })
}

/** The scripts with `test:watch` right after `test`, everything else in place. */
function orderScripts(scripts) {
    const entries = Object.entries(scripts).filter(([name]) => name !== 'test:watch')
    const at = entries.findIndex(([name]) => name === 'test') + 1
    entries.splice(at, 0, ['test:watch', scripts['test:watch']])
    return Object.fromEntries(entries)
}

/** The manifest with `scripts` replaced, or inserted at its place in `KEY_ORDER`. */
function withScripts(pkg, scripts) {
    if (Object.hasOwn(pkg, 'scripts')) {
        return { ...pkg, scripts }
    }
    const later = KEY_ORDER.slice(KEY_ORDER.indexOf('scripts') + 1)
    const entries = Object.entries(pkg)
    const at = entries.findIndex(([key]) => later.includes(key))
    entries.splice(at === -1 ? entries.length : at, 0, ['scripts', scripts])
    return Object.fromEntries(entries)
}

/**
 * `structure/test-layout` (3-tests §4.1): every test lives under `test/` and is named
 * `<module>.test.js`, without a `.unit.`/`.integration.`/`.template.` infix and not `.spec.`.
 * Nothing is fixed: moving a test changes its relative imports.
 */
async function testLayout(context) {
    const rule = CANONICAL_RULES.testLayout
    const files = (await listFiles(context, TEST_LIKE)).map((file) => repoFile(context.root, file))
    return files.flatMap((file) => {
        const { name, infix, kind, ext } = TEST_NAME.exec(path.posix.basename(file)).groups
        const reasons = [
            ...(file.startsWith(TEST_DIR) ? [] : ['it lies outside test/']),
            ...(infix ? [`its name carries the infix ".${infix}."`] : []),
            ...(kind === 'spec' ? ['it is named .spec. instead of .test.'] : []),
            ...(ext === 'js' ? [] : [`it ends in .${ext} instead of .js`]),
        ]
        if (reasons.length === 0) {
            return []
        }
        const folder = file.startsWith(TEST_DIR) ? path.posix.dirname(file) : 'test'
        const target = `${folder}/${name}.test.js`
        const hint = infix === 'integration' ? ' (the end-to-end test through core or the CLI is test/integration.test.js)' : ''
        return [{
            file,
            line: 1,
            rule,
            fixable: false,
            message: `the test is not where or how a Nera test is named, since ${reasons.join(' and ')}: ` +
                `rename it to "${target}"${hint} and fix its relative imports`,
        }]
    })
}

/**
 * Write `text` to `<root>/<file>` when the target stays inside the repo, also through a
 * symlinked folder or file; a dangling symlink on the way is never written through.
 *
 * @returns {boolean} Whether the file was written.
 */
function writeInside(root, file, text) {
    const target = path.join(root, file)
    let existing = target
    while (!isEntry(existing)) {
        existing = path.dirname(existing)
    }
    let real
    try {
        real = realpathSync(existing)
    } catch {
        return false
    }
    if (!isInside(realpathSync(root), real, { self: existing === root })) {
        return false
    }
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, text)
    return true
}

/** What to do about a fixable finding; after `--fix` refused to write it, that is by hand. */
function fixHint(tried, hint) {
    return tried
        ? 'nera-stan --fix writes only inside the repo, and this path leads out of it through a symlink: ' +
            'replace the symlink with the file'
        : hint
}

/** Whether a path exists as a file, folder or symlink (a dangling one included). */
function isEntry(target) {
    try {
        lstatSync(target)
        return true
    } catch {
        return false
    }
}

function readText(root, file) {
    const target = path.join(root, file)
    return existsSync(target) ? readFileSync(target, 'utf8') : null
}

function lineCount(text) {
    return Math.max(1, text.replace(/\r?\n$/, '').split(/\r?\n/).length)
}

function quoted(line) {
    if (line === undefined) {
        return 'the end of the file'
    }
    return line.trim() === '' ? 'an empty line' : JSON.stringify(line)
}
