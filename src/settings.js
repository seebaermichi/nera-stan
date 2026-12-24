import path from 'node:path'

import { isPlainObject } from '@nera-static/plugin-utils/values'

import { kindOf } from './kind.js'

/** The package.json key that holds a repo's exceptions (D4). */
export const CONFIG_KEY = 'nera-stan'

/** The keys the `nera-stan` object may hold. */
export const SETTINGS_KEYS = Object.freeze(['ignores', 'variants', 'skip', 'nested', 'configless', 'exports'])

/** The keys that change what `structure/plugin-tree` wants, so only a plugin repo may set them. */
const PLUGIN_KEYS = Object.freeze(['configless', 'exports'])

/**
 * The named variants of the canonical files, as `{ <canonical file>: [<variant>, ...] }`:
 * the deviations the 2026-11-27 inventory names (4-tooling-themes §1.4). A repo picks one
 * through `nera-stan.variants`; the README lists every entry. `image-cache`: the
 * `actions/cache` step for plugin-images' `.nera-cache` (theme-ansitz, theme-umwege and
 * their starters); `windows-smoke`, `desktop-release`: nera-mcp's Windows job and release
 * job; `dist-check`: highlightjs-pug's stale-`dist/` check; `validate-templates`:
 * theme-example, which compiles its templates instead of linting and testing;
 * `chokidar-major`: nera-cli's Dependabot ignore of chokidar majors; `plugin-floors`: a
 * theme's Dependabot ignore of plugin minors and majors, which its peer floors hold back.
 */
export const VARIANTS = Object.freeze({
    '.github/workflows/test.yml': Object.freeze(['image-cache', 'windows-smoke', 'dist-check', 'validate-templates']),
    '.github/workflows/publish.yml': Object.freeze(['image-cache', 'desktop-release', 'validate-templates']),
    '.github/dependabot.yml': Object.freeze(['chokidar-major', 'plugin-floors']),
})

/** What a key under `nera-stan.exports` must be: a JavaScript identifier, the name of one export. */
const EXPORT_NAME = /^[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*$/u

/**
 * Whether `nera-stan.exports` can name an export: a JavaScript identifier other than `default`.
 * A wildcard re-export (`export * from`), a default export and a string-literal export name are
 * none, so no setting covers them.
 *
 * @param {string} name - An export name, or a key under `nera-stan.exports`.
 * @returns {boolean} Whether the name may stand under `nera-stan.exports`.
 */
export function isExportName(name) {
    return name !== 'default' && EXPORT_NAME.test(name)
}

/**
 * Read and validate the `nera-stan` key of a parsed `package.json`. Rule ids under
 * `skip` are checked against the checks' rules by `assertKnownRules`.
 *
 * @param {object} pkg - The repo's parsed `package.json`.
 * @param {string} root - The repo's root directory, for the error messages.
 * @returns {{ ignores: string[], variants: Record<string, string>, skip: Record<string, string>,
 *     nested: string | null, configless: string | null, exports: Record<string, string> }}
 *     `nested` is the reason the package lives inside a larger repo, or `null`; `configless` the
 *     reason the plugin has no config file, or `null`; `exports` the entry exports a plugin has
 *     beside its hooks, each with its reason.
 * @throws {Error} When the key is not an object, holds an unknown key, a key only a plugin may
 *     set, or one of its values is invalid.
 */
export function readSettings(pkg, root) {
    const file = path.join(root, 'package.json')
    const own = pkg[CONFIG_KEY] === undefined ? {} : pkg[CONFIG_KEY]
    if (!isPlainObject(own)) {
        throw invalidIgnores(file)
    }

    const unknown = Object.keys(own).filter((key) => !SETTINGS_KEYS.includes(key))
    if (unknown.length > 0) {
        throw new Error(
            `${file}: "${CONFIG_KEY}" allows only the keys ${quoteList(SETTINGS_KEYS)}, ` +
            `not ${quoteList(unknown)}: rename or remove them`,
        )
    }

    const misplaced = kindOf(pkg) === 'plugin' ? [] : PLUGIN_KEYS.filter((key) => own[key] !== undefined)
    if (misplaced.length > 0) {
        throw new Error(
            `${file}: "${CONFIG_KEY}" allows ${quoteList(misplaced)} only in a plugin repo, ` +
            `and this is a ${kindOf(pkg)}: remove ${misplaced.length > 1 ? 'them' : 'it'}`,
        )
    }

    return {
        ignores: readIgnores(own.ignores, file),
        variants: readVariants(own.variants, file),
        skip: readSkip(own.skip, file),
        nested: readNested(own.nested, file),
        configless: readConfigless(own.configless, file),
        exports: readExports(own.exports, file),
    }
}

/**
 * Make sure every rule id under `nera-stan.skip` names a rule one of the checks reports.
 *
 * @param {{ skip: Record<string, string> }} settings - The result of `readSettings`.
 * @param {Iterable<string>} ruleIds - Every rule id the checks can report.
 * @param {string} root - The repo's root directory, for the error message.
 * @throws {Error} When `skip` names a rule id no check knows.
 */
export function assertKnownRules(settings, ruleIds, root) {
    const known = new Set(ruleIds)
    const unknown = Object.keys(settings.skip).filter((id) => !known.has(id))
    if (unknown.length > 0) {
        throw new Error(
            `${path.join(root, 'package.json')}: "${CONFIG_KEY}.skip" names rule ids no check reports, ` +
            `${quoteList(unknown)}: use a rule id exactly as a nera-stan report line prints it, or remove the entry`,
        )
    }
}

function readIgnores(ignores = [], file) {
    const valid = Array.isArray(ignores) && ignores.every((glob) => typeof glob === 'string' && glob !== '')
    if (!valid) {
        throw invalidIgnores(file)
    }
    return [...ignores]
}

function readVariants(variants = {}, file) {
    const where = `${file}: "${CONFIG_KEY}.variants"`
    if (!isPlainObject(variants)) {
        throw new Error(
            `${where} must be an object of canonical file → variant name, e.g. { ".editorconfig": "<variant>" }`,
        )
    }

    for (const [canonical, variant] of Object.entries(variants)) {
        const allowed = VARIANTS[canonical]
        if (allowed === undefined) {
            throw new Error(
                `${where} names "${canonical}", which has no variants: remove the entry; ` +
                `files with variants: ${quoteList(Object.keys(VARIANTS))}`,
            )
        }
        if (!allowed.includes(variant)) {
            throw new Error(
                `${where} sets "${canonical}" to ${JSON.stringify(variant)}: ` +
                `use one of ${quoteList(allowed)}`,
            )
        }
    }
    return { ...variants }
}

function readSkip(skip = {}, file) {
    const where = `${file}: "${CONFIG_KEY}.skip"`
    if (!isPlainObject(skip)) {
        throw new Error(
            `${where} must be an object of rule id → reason, e.g. { "css/<rule>": "<why this repo differs>" }`,
        )
    }

    for (const [id, reason] of Object.entries(skip)) {
        if (typeof reason !== 'string' || reason.trim() === '') {
            throw new Error(`${where} skips "${id}" without a reason: give the reason as a non-empty string`)
        }
    }
    return { ...skip }
}

/**
 * `nera-stan.nested`: why the package lives inside a larger repo, which owns the repo-level
 * files (`.husky/`, `.github/`). Absent is `null`.
 */
function readNested(nested, file) {
    if (nested === undefined) {
        return null
    }
    if (typeof nested !== 'string' || nested.trim() === '') {
        throw new Error(
            `${file}: "${CONFIG_KEY}.nested" must give the reason as a non-empty string, ` +
            'e.g. "the file service of the nera-pro repo, whose CI and hooks cover it"',
        )
    }
    return nested
}

/**
 * `nera-stan.configless`: why the plugin has no config file, so `structure/plugin-tree` wants
 * no `config/<name>.yaml`. Absent is `null`.
 */
function readConfigless(configless, file) {
    if (configless === undefined) {
        return null
    }
    if (typeof configless !== 'string' || configless.trim() === '') {
        throw new Error(
            `${file}: "${CONFIG_KEY}.configless" must give the reason as a non-empty string, ` +
            'e.g. "stacks are set up in frontmatter only, so there is no config file to ship"',
        )
    }
    return configless
}

/**
 * `nera-stan.exports`: the names a plugin's entry exports beside its hooks, each with the
 * reason it is public API. A key is the name of one export, so neither `default` nor the
 * made-up name of a wildcard re-export can stand there.
 */
function readExports(extra = {}, file) {
    const where = `${file}: "${CONFIG_KEY}.exports"`
    if (!isPlainObject(extra)) {
        throw new Error(
            `${where} must be an object of export name → reason, ` +
            'e.g. { "slugifyTag": "<why the entry exports it beside the hooks>" }',
        )
    }

    for (const [name, reason] of Object.entries(extra)) {
        if (name === 'default') {
            throw new Error(
                `${where} names "default", but a plugin entry has no default export ` +
                '(core calls the hooks by name): remove the entry and export the value by name',
            )
        }
        if (!isExportName(name)) {
            throw new Error(
                `${where} names ${JSON.stringify(name)}, which is no export name: a key is the name of one ` +
                'export (a JavaScript identifier), so a wildcard re-export is listed name by name',
            )
        }
        if (typeof reason !== 'string' || reason.trim() === '') {
            throw new Error(`${where} names "${name}" without a reason: give the reason as a non-empty string`)
        }
    }
    return { ...extra }
}

function invalidIgnores(file) {
    return new Error(
        `${file}: "${CONFIG_KEY}" must be an object whose "ignores" is a list ` +
        `of globs relative to the repo root, e.g. { "${CONFIG_KEY}": { "ignores": ["test/markup/"] } }`,
    )
}

function quoteList(values) {
    return values.length > 0 ? values.map((value) => `"${value}"`).join(', ') : 'none'
}
