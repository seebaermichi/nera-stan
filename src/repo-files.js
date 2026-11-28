import { lstatSync, mkdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { escapeRegExp } from '@nera-static/plugin-utils/html'
import { isInside } from '@nera-static/plugin-utils/urls'
import { isPlainObject } from '@nera-static/plugin-utils/values'

/** Top-level folders that hold no plugin runtime code (D8). */
const NON_RUNTIME = Object.freeze(['test', 'bin', 'scripts', 'views', 'assets'])
const TEST_FILE = /\.test\.[cm]?js$/
const GLOB = /[*?]/
const GLOB_PARTS = Object.freeze({ '**/': '(?:.*/)?', '**': '.*', '*': '[^/]*', '?': '[^/]' })
const CONDITIONS = Object.freeze(['import', 'node', 'default'])

/** What to do when `writeInside` refused a write. */
export const OUTSIDE_REPO = 'nera-stan --fix writes only inside the repo, and this path leads out of it through a ' +
    'symlink: replace the symlink with the file'

/**
 * The path of `filename` relative to the repo root, with `/` separators.
 *
 * @param {string} root - The repo's root directory.
 * @param {string} filename - An absolute file path, as ESLint's `context.filename`.
 * @returns {string}
 */
export function repoFile(root, filename) {
    return path.relative(root, filename).split(path.sep).join('/')
}

/**
 * Whether a repo file is a test: under `test/` or named `*.test.js` (D8).
 *
 * @param {string} file - A repo-relative path.
 * @returns {boolean}
 */
export function isTestFile(file) {
    return file.startsWith('test/') || TEST_FILE.test(file)
}

/**
 * Whether a repo file is runtime code: not a test and not under `bin/`,
 * `scripts/`, `views/` or `assets/` (D8).
 *
 * @param {string} file - A repo-relative path.
 * @returns {boolean}
 */
export function isRuntimeFile(file) {
    return !isTestFile(file) && !NON_RUNTIME.includes(file.split('/')[0])
}

/**
 * The module core imports a plugin's hooks from: `main`, else the `exports`
 * root, else `index.js`.
 *
 * @param {object} pkg - A parsed `package.json`.
 * @returns {string} A repo-relative path.
 */
export function entryFile(pkg) {
    const target = typeof pkg.main === 'string' ? pkg.main : exportTarget(rootExport(pkg.exports))
    return target ? normalize(target) : 'index.js'
}

/**
 * The patterns of the files `npm publish` ships: `files` plus `main`, every `bin`
 * and every `exports` target; `null` when `files` is absent, because npm then
 * ships everything.
 *
 * @param {object} pkg - A parsed `package.json`.
 * @returns {string[] | null}
 */
export function publishedPatterns(pkg) {
    if (!Array.isArray(pkg.files)) {
        return null
    }
    const bins = typeof pkg.bin === 'string' ? [pkg.bin] : Object.values(pkg.bin ?? {})
    return [pkg.main, ...pkg.files, ...bins, ...exportTargets(pkg.exports)]
        .filter((entry) => typeof entry === 'string' && entry !== '')
}

/**
 * Whether `npm publish` ships a repo file. Without `files` (`patterns` is `null`)
 * that is every file but the tests (D8).
 *
 * @param {string[] | null} patterns - From `publishedPatterns`.
 * @param {string} file - A repo-relative path.
 * @returns {boolean}
 */
export function isPublished(patterns, file) {
    if (patterns === null) {
        return !isTestFile(file)
    }
    const excluded = patterns.filter((entry) => entry.startsWith('!')).map((entry) => entry.slice(1))
    const included = patterns.filter((entry) => !entry.startsWith('!'))
    return included.some((entry) => matches(entry, file)) && !excluded.some((entry) => matches(entry, file))
}

/** A `files` entry matches the file itself or, as a folder, everything inside it. */
function matches(entry, file) {
    const pattern = normalize(entry).replace(/\/$/, '')
    if (!GLOB.test(pattern)) {
        return file === pattern || file.startsWith(`${pattern}/`)
    }
    return globToRegExp(pattern).test(file)
}

/** `**` spans folders, `*` and `?` stay inside one; a match may be a folder, so its contents match too. */
function globToRegExp(pattern) {
    const source = pattern.split(/(\*\*\/|\*\*|\*|\?)/)
        .map((part) => GLOB_PARTS[part] ?? escapeRegExp(part)).join('')
    return new RegExp(`^${source}(?:/.*)?$`)
}

/**
 * Whether `<base>/<dir>` is a directory.
 *
 * @param {string} base - A directory.
 * @param {string} dir - A path relative to `base`.
 * @returns {boolean}
 */
export function isDirectory(base, dir) {
    try {
        return statSync(path.join(base, dir)).isDirectory()
    } catch {
        return false
    }
}

/**
 * Write `text` to `<root>/<file>` when the target stays inside the repo, also through a
 * symlinked folder or file; a dangling symlink on the way is never written through.
 *
 * @param {string} root - The repo's root directory.
 * @param {string} file - A repo-relative path.
 * @param {string} text - The file's new content.
 * @returns {boolean} Whether the file was written.
 */
export function writeInside(root, file, text) {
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

/** Whether a path exists as a file, folder or symlink (a dangling one included). */
function isEntry(target) {
    try {
        lstatSync(target)
        return true
    } catch {
        return false
    }
}

/** A `files`/`bin` path without its leading `./`. */
export function normalize(entry) {
    return entry.replace(/^\.\//, '')
}

function rootExport(exports) {
    if (isPlainObject(exports) && Object.keys(exports).some((key) => key.startsWith('.'))) {
        return exports['.']
    }
    return exports
}

/** The file a conditional export resolves to for an ESM import. */
function exportTarget(target) {
    if (typeof target === 'string') {
        return target
    }
    if (Array.isArray(target)) {
        return target.map(exportTarget).find(Boolean)
    }
    if (isPlainObject(target)) {
        return CONDITIONS.map((condition) => exportTarget(target[condition])).find(Boolean)
    }
    return undefined
}

function exportTargets(target) {
    if (typeof target === 'string') {
        return [target]
    }
    if (target && typeof target === 'object') {
        return Object.values(target).flatMap(exportTargets)
    }
    return []
}
