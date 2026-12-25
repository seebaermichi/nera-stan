import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { satisfiesFloor } from '@nera-static/plugin-utils/guard'
import { isPlainObject } from '@nera-static/plugin-utils/values'
import * as espree from 'espree'

import { PLUGIN_UTILS } from '../helper-names.js'
import { readPackage } from '../kind.js'
import { OUTSIDE_REPO, isPublished, publishedPatterns, writeInside } from '../repo-files.js'

/** The prefix of every structure rule id (D4). */
export const STRUCTURE_PREFIX = 'structure/'

/** The rule ids the `package.json` check reports. */
export const PACKAGE_RULES = Object.freeze({
    keyOrder: `${STRUCTURE_PREFIX}package-key-order`,
    engines: `${STRUCTURE_PREFIX}engines`,
    pluginUtilsRange: `${STRUCTURE_PREFIX}plugin-utils-range`,
    changelogInFiles: `${STRUCTURE_PREFIX}changelog-in-files`,
    npmPkgFix: `${STRUCTURE_PREFIX}npm-pkg-fix`,
})

/**
 * The order of the top-level `package.json` keys, one for every repo kind: the skeleton
 * of 2-plugin-anatomy §4.4, extended by `nera` (after `engines`, as the themes have it)
 * and `optionalDependencies` (after `dependencies`). Any other key follows these, in
 * the order the file has it.
 */
export const KEY_ORDER = Object.freeze([
    'name',
    'version',
    'private',
    'description',
    'main',
    'type',
    'exports',
    'bin',
    'scripts',
    'files',
    'keywords',
    'author',
    'license',
    'repository',
    'bugs',
    'homepage',
    'publishConfig',
    'sideEffects',
    'engines',
    'nera',
    'peerDependencies',
    'dependencies',
    'optionalDependencies',
    'devDependencies',
])

/** The allowed `engines.node` values: the core floor, and the floor stylelint 18 declares. */
export const ENGINES = Object.freeze(['>=22.12.0', '^22.22.2 || ^24.15.0 || >=26.0.0'])

/** The fields that can name a `@nera-static/plugin-utils` range. */
const DEPENDENCY_FIELDS = Object.freeze(['dependencies', 'peerDependencies', 'optionalDependencies', 'devDependencies'])

const FILE = 'package.json'
const CHANGELOG = 'CHANGELOG.md'
const CARET_RANGE = /^\^(\d+)\.\d+\.\d+$/
const RELATIVE_PREFIX = /^(?:\.\/)+/
/** A `repository.url` scheme `npm pkg fix` turns into its `git+` form. */
const GIT_PLUS_SCHEMES = /^(?:https?|ssh):\/\//
const FIX_HINT = 'run nera-stan --fix'

/**
 * The `package.json` check: key order, `engines.node`, the plugin-utils range, and, for a
 * package that is published (no `"private": true`), `CHANGELOG.md` in `files` and the forms
 * `npm pkg fix` writes for `bin` and `repository.url`. `--fix` (D7) reorders the keys, adds
 * `CHANGELOG.md` to `files` and writes the `npm pkg fix` forms; it keeps the file's indent,
 * line endings and final newline and changes no value, and it never writes a `package.json`
 * that leads out of the repo through a symlink.
 */
export const packageCheck = Object.freeze({
    name: 'package',

    /**
     * Every rule id this check can report.
     *
     * @returns {string[]}
     */
    rules() {
        return Object.values(PACKAGE_RULES)
    },

    /**
     * Check the repo's `package.json`.
     *
     * A rule under `nera-stan.skip` neither reports nor fixes.
     *
     * @param {{ root: string, pkg: object, settings: { skip: Record<string, string> }, fix: boolean }} context
     * @returns {{ findings: { file: string, line: number, rule: string, message: string,
     *     fixable: boolean }[] }}
     */
    run({ root, pkg, settings, fix }) {
        const file = path.join(root, FILE)
        const text = readFileSync(file, 'utf8')
        const findings = checkPackage(pkg, text)
        const active = (rule) => !Object.hasOwn(settings.skip, rule)
        // Only a fixable finding rewrites the file, so a manifest with nothing to fix keeps its formatting.
        if (!fix || !findings.some((finding) => finding.fixable && active(finding.rule))) {
            return { findings }
        }

        const fixed = fixPackage(pkg, active)
        const output = serialize(fixed, text)
        if (!writeInside(root, FILE, output)) {
            return { findings: findings.map((finding) => finding.fixable && active(finding.rule)
                ? { ...finding, message: `${finding.message}, but ${OUTSIDE_REPO}` }
                : finding) }
        }
        return { findings: checkPackage(fixed, output) }
    },
})

/**
 * The findings for one parsed `package.json` and its text, which gives the lines.
 *
 * @param {object} pkg - The parsed manifest.
 * @param {string} text - The manifest's text.
 * @param {object} [options]
 * @param {string} [options.pluginUtilsRange] - The range a repo must not go below;
 *     default nera-stan's own `@nera-static/plugin-utils` dependency.
 * @returns {{ file: string, line: number, rule: string, message: string, fixable: boolean }[]}
 */
export function checkPackage(pkg, text, { pluginUtilsRange = ownPluginUtilsRange() } = {}) {
    const lineOf = keyLines(text)
    const published = pkg.private !== true
    return [
        ...keyOrder(pkg, lineOf),
        ...engines(pkg, lineOf),
        ...pluginUtils(pkg, lineOf, pluginUtilsRange),
        ...(published ? [...changelogInFiles(pkg, lineOf), ...npmPkgFix(pkg, lineOf)] : []),
    ].map((finding) => ({ file: FILE, ...finding }))
}

/**
 * The `@nera-static/plugin-utils` range nera-stan itself depends on.
 *
 * @returns {string}
 */
export function ownPluginUtilsRange() {
    return readPackage(fileURLToPath(new URL('../..', import.meta.url))).dependencies[PLUGIN_UTILS]
}

function keyOrder(pkg, lineOf) {
    const keys = Object.keys(pkg)
    const expected = orderedKeys(keys)
    const index = keys.findIndex((key, i) => key !== expected[i])
    if (index === -1) {
        return []
    }
    const found = keys[index]
    const where = KEY_ORDER.includes(found)
        ? `"${expected[index]}" belongs here, before "${found}"`
        : `"${found}" is no skeleton key and belongs after every skeleton key`
    return [{
        line: lineOf(found),
        rule: PACKAGE_RULES.keyOrder,
        message: `key "${found}" is out of order: ${where}; the order is ${KEY_ORDER.join(', ')}, ` +
            `then any other key: ${FIX_HINT} to reorder`,
        fixable: true,
    }]
}

function engines(pkg, lineOf) {
    const node = isPlainObject(pkg.engines) ? pkg.engines.node : undefined
    if (ENGINES.includes(node)) {
        return []
    }
    const allowed = ENGINES.map((value) => `"${value}"`).join(' or ')
    const problem = node === undefined ? '"engines.node" is missing' : `"engines.node" is ${JSON.stringify(node)}`
    return [{
        line: lineOf('engines', 'node'),
        rule: PACKAGE_RULES.engines,
        message: `${problem}: set it to ${allowed} (the second only where a dependency needs more than Node 22.12)`,
        fixable: false,
    }]
}

function pluginUtils(pkg, lineOf, ownRange) {
    const [, major] = CARET_RANGE.exec(ownRange)
    const floor = ownRange.slice(1)
    return DEPENDENCY_FIELDS
        .filter((field) => isPlainObject(pkg[field]) && Object.hasOwn(pkg[field], PLUGIN_UTILS))
        .flatMap((field) => {
            const range = pkg[field][PLUGIN_UTILS]
            const match = typeof range === 'string' ? CARET_RANGE.exec(range) : null
            if (match && match[1] === major && satisfiesFloor(range.slice(1), floor)) {
                return []
            }
            return [{
                line: lineOf(field, PLUGIN_UTILS),
                rule: PACKAGE_RULES.pluginUtilsRange,
                message: `"${field}.${PLUGIN_UTILS}" is ${JSON.stringify(range)}: use a caret range of major ` +
                    `${major} no lower than "${ownRange}", e.g. "${ownRange}", then run npm install`,
                fixable: false,
            }]
        })
}

function changelogInFiles(pkg, lineOf) {
    if (!Array.isArray(pkg.files) || isPublished(publishedPatterns(pkg), CHANGELOG)) {
        return []
    }
    const fixed = { ...pkg, files: [...pkg.files, CHANGELOG] }
    return [{
        line: lineOf('files'),
        rule: PACKAGE_RULES.changelogInFiles,
        message: `"files" does not ship ${CHANGELOG}: add "${CHANGELOG}" to "files" (${FIX_HINT})`,
        fixable: isPublished(publishedPatterns(fixed), CHANGELOG),
    }]
}

function npmPkgFix(pkg, lineOf) {
    const findings = binEntries(pkg.bin)
        .filter(({ target }) => RELATIVE_PREFIX.test(target))
        .map(({ keys, target }) => ({
            line: lineOf(...keys),
            rule: PACKAGE_RULES.npmPkgFix,
            message: `"${keys.join('.')}" is ${JSON.stringify(target)}: write it without the leading "./", ` +
                `as npm pkg fix does: "${stripRelative(target)}" (${FIX_HINT})`,
            fixable: true,
        }))

    const url = isPlainObject(pkg.repository) ? pkg.repository.url : undefined
    if (typeof url === 'string' && !url.startsWith('git+')) {
        const fixable = GIT_PLUS_SCHEMES.test(url)
        findings.push({
            line: lineOf('repository', 'url'),
            rule: PACKAGE_RULES.npmPkgFix,
            message: `"repository.url" is ${JSON.stringify(url)}: write it with the "git+" prefix, as npm pkg fix ` +
                (fixable ? `does: "git+${url}" (${FIX_HINT})` : 'does, e.g. "git+https://github.com/<owner>/<repo>.git"'),
            fixable,
        })
    }
    return findings
}

/**
 * The manifest with the fixes of D7 applied for every rule `active` accepts: the `npm pkg fix`
 * forms, `CHANGELOG.md` in `files`, then the key order. Values are copied, never changed otherwise.
 */
function fixPackage(pkg, active) {
    const fixed = { ...pkg }
    const published = pkg.private !== true
    if (published && active(PACKAGE_RULES.npmPkgFix)) {
        if (typeof fixed.bin === 'string') {
            fixed.bin = stripRelative(fixed.bin)
        } else if (isPlainObject(fixed.bin)) {
            fixed.bin = Object.fromEntries(Object.entries(fixed.bin)
                .map(([name, target]) => [name, typeof target === 'string' ? stripRelative(target) : target]))
        }
        const url = isPlainObject(fixed.repository) ? fixed.repository.url : undefined
        if (typeof url === 'string' && GIT_PLUS_SCHEMES.test(url)) {
            fixed.repository = { ...fixed.repository, url: `git+${url}` }
        }
    }
    if (published && active(PACKAGE_RULES.changelogInFiles) &&
        changelogInFiles(fixed, () => 1).some((finding) => finding.fixable)) {
        fixed.files = [...fixed.files, CHANGELOG]
    }
    if (!active(PACKAGE_RULES.keyOrder)) {
        return fixed
    }
    return Object.fromEntries(orderedKeys(Object.keys(fixed)).map((key) => [key, fixed[key]]))
}

function stripRelative(target) {
    return target.replace(RELATIVE_PREFIX, '')
}

/** The skeleton keys in `KEY_ORDER`, then every other key in the order given. */
function orderedKeys(keys) {
    const known = KEY_ORDER.filter((key) => keys.includes(key))
    return [...known, ...keys.filter((key) => !KEY_ORDER.includes(key))]
}

function binEntries(bin) {
    if (typeof bin === 'string') {
        return [{ keys: ['bin'], target: bin }]
    }
    if (isPlainObject(bin)) {
        return Object.entries(bin)
            .filter(([, target]) => typeof target === 'string')
            .map(([name, target]) => ({ keys: ['bin', name], target }))
    }
    return []
}

/**
 * The manifest as JSON in the style of `text`: its indent (default 4 spaces), its line
 * ending, and a final newline when it had one.
 *
 * @param {object} pkg - The manifest to write.
 * @param {string} text - The manifest's current text, whose style is kept.
 * @returns {string}
 */
export function serialize(pkg, text) {
    const indent = /^([ \t]+)"/m.exec(text)?.[1] ?? '    '
    const eol = text.includes('\r\n') ? '\r\n' : '\n'
    const json = JSON.stringify(pkg, null, indent).replaceAll('\n', eol)
    return /\r?\n$/.test(text) ? `${json}${eol}` : json
}

/**
 * The line of a key path in the manifest's text, e.g. `lineOf('engines', 'node')`. A path
 * that is not in the text falls back to its nearest parent's line, the root to line 1.
 *
 * @param {string} text - The manifest's text.
 * @returns {(...keys: string[]) => number}
 */
export function keyLines(text) {
    const lines = new Map()
    let ast
    try {
        // The parentheses make the JSON an expression; they add no line.
        ast = espree.parse(`(${text}\n)`, { ecmaVersion: 'latest', loc: true })
    } catch {
        ast = null
    }
    const visit = (node, keys) => {
        for (const property of node.properties) {
            const key = property.key.type === 'Literal' ? String(property.key.value) : property.key.name
            const at = [...keys, key]
            lines.set(at.join('\0'), property.key.loc.start.line)
            if (property.value.type === 'ObjectExpression') {
                visit(property.value, at)
            }
        }
    }
    const root = ast?.body[0]?.expression
    if (root?.type === 'ObjectExpression') {
        visit(root, [])
    }

    return (...keys) => {
        for (let length = keys.length; length > 0; length--) {
            const line = lines.get(keys.slice(0, length).join('\0'))
            if (line !== undefined) {
                return line
            }
        }
        return 1
    }
}
