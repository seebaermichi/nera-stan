import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

import { isPlainObject } from '@nera-static/plugin-utils/values'
import * as espree from 'espree'

/** The package whose exports `nera/no-local-helper` protects (D6). */
export const PLUGIN_UTILS = '@nera-static/plugin-utils'

/** The repos that define the helpers themselves, where `nera/no-local-helper` is off (D6). */
export const HELPER_REPOS = Object.freeze([PLUGIN_UTILS, '@nera-static/test-utils'])

const SCRIPT = /\.(?:js|mjs|cjs)$/
const PARSE_OPTIONS = Object.freeze({ ecmaVersion: 'latest', sourceType: 'module' })

/**
 * The helper names `nera/no-local-helper` knows: the union of the exports of
 * nera-stan's own `@nera-static/plugin-utils` and of the copy installed in the
 * checked repo's `node_modules` (D6). Files are parsed, never imported.
 *
 * @param {object} options
 * @param {string} options.root - The checked repo's root directory.
 * @param {string|null} [options.own] - The directory of nera-stan's own plugin-utils copy;
 *     `null` leaves it out.
 * @returns {Record<string, string>} Each export name mapped to the import specifier that
 *     provides it; the checked repo's copy wins where the two disagree.
 */
export function helperNames({ root, own = ownPluginUtils() }) {
    const copies = [own, path.join(root, 'node_modules', ...PLUGIN_UTILS.split('/'))]
    return Object.assign({}, ...copies
        .filter((copy) => copy && existsSync(path.join(copy, 'package.json')))
        .map(packageExports))
}

/**
 * The directory of the `@nera-static/plugin-utils` nera-stan itself resolves.
 *
 * @returns {string|null} The directory, or `null` when it cannot be resolved.
 */
export function ownPluginUtils() {
    let entry
    try {
        entry = createRequire(import.meta.url).resolve(PLUGIN_UTILS)
    } catch {
        return null
    }
    for (let dir = path.dirname(entry); dir !== path.dirname(dir); dir = path.dirname(dir)) {
        if (readManifest(dir)?.name === PLUGIN_UTILS) {
            return dir
        }
    }
    return null
}

/**
 * The named exports of the package at `dir`, by walking its `exports` map (or `main`)
 * and parsing each target file with espree.
 *
 * @param {string} dir - The package directory.
 * @returns {Record<string, string>} Each export name mapped to its import specifier; a name
 *     a subpath exports wins over the root's.
 */
export function packageExports(dir) {
    const pkg = readManifest(dir) ?? {}
    const name = typeof pkg.name === 'string' ? pkg.name : PLUGIN_UTILS
    const exports = {}
    for (const [subpath, target] of entryPoints(pkg)) {
        const specifier = subpath === '.' ? name : `${name}/${subpath.slice(2)}`
        for (const exported of exportedNames(path.resolve(dir, target), new Set())) {
            if (!exports[exported] || subpath !== '.') {
                exports[exported] = specifier
            }
        }
    }
    return exports
}

function readManifest(dir) {
    try {
        return JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'))
    } catch {
        return null
    }
}

/** `[subpath, file]` pairs of the `exports` map (or `main`), wildcard subpaths skipped. */
function entryPoints(pkg) {
    const { exports } = pkg
    if (exports === undefined || exports === null) {
        return [['.', typeof pkg.main === 'string' ? pkg.main : 'index.js']]
    }
    const map = typeof exports === 'string' || Array.isArray(exports) || !hasSubpaths(exports)
        ? { '.': exports }
        : exports
    return Object.entries(map)
        .filter(([subpath]) => !subpath.includes('*'))
        .flatMap(([subpath, target]) => targets(target).map((file) => [subpath, file]))
}

function hasSubpaths(exports) {
    return Object.keys(exports).some((key) => key.startsWith('.'))
}

/** The script files a target names: a string, a fallback array or a (nested) conditions object. */
function targets(target) {
    if (typeof target === 'string') {
        return SCRIPT.test(target) ? [target] : []
    }
    if (Array.isArray(target)) {
        return target.flatMap(targets)
    }
    if (isPlainObject(target)) {
        return Object.entries(target)
            .filter(([condition]) => condition !== 'types')
            .flatMap(([, nested]) => targets(nested))
    }
    return []
}

/** The names `file` exports, following `export * from` into relative files. */
function exportedNames(file, seen) {
    if (seen.has(file)) {
        return []
    }
    seen.add(file)

    let ast
    try {
        ast = espree.parse(readFileSync(file, 'utf8'), PARSE_OPTIONS)
    } catch {
        return []
    }

    return ast.body.flatMap((node) => {
        if (node.type === 'ExportNamedDeclaration') {
            return node.declaration ? declaredNames(node.declaration) : node.specifiers.map((s) => nameOf(s.exported))
        }
        if (node.type === 'ExportAllDeclaration') {
            if (node.exported) {
                return [nameOf(node.exported)]
            }
            const source = node.source.value
            return source.startsWith('.') ? exportedNames(path.resolve(path.dirname(file), source), seen) : []
        }
        return []
    }).filter((exported) => exported !== 'default')
}

function declaredNames(declaration) {
    if (declaration.type === 'VariableDeclaration') {
        return declaration.declarations.filter((d) => d.id.type === 'Identifier').map((d) => d.id.name)
    }
    return declaration.id ? [declaration.id.name] : []
}

function nameOf(node) {
    return node.type === 'Identifier' ? node.name : String(node.value)
}
