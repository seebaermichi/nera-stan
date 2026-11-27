import { readFileSync } from 'node:fs'
import path from 'node:path'

const SCOPE = '@nera-static/'
const CORE = `${SCOPE}core`
const CLI = `${SCOPE}nera`
const PLUGIN_PREFIX = `${SCOPE}plugin-`
const PLUGIN_UTILS = `${SCOPE}plugin-utils`
const THEME_PREFIX = `${SCOPE}theme-`

/**
 * The repo kinds nera-stan knows, in detection order (D1). Rules declare which
 * of them they apply to.
 */
export const KINDS = Object.freeze(['core', 'starter', 'theme', 'plugin', 'site', 'tool'])

/**
 * Read and parse `<root>/package.json`.
 *
 * @param {string} root - The repo's root directory.
 * @returns {object} The parsed manifest.
 * @throws {Error} When the file is missing, unreadable, not JSON or not an object.
 */
export function readPackage(root) {
    const file = path.join(root, 'package.json')
    let text
    try {
        text = readFileSync(file, 'utf8')
    } catch (error) {
        const reason = error.code === 'ENOENT' ? 'not found' : `cannot be read (${error.code || error.message})`
        throw new Error(
            `${file} ${reason}: run nera-stan in a repo's root or pass the repo's directory`,
            { cause: error },
        )
    }

    let pkg
    try {
        pkg = JSON.parse(text)
    } catch (error) {
        throw new Error(
            `${file} is not valid JSON (${error.message}): fix the file, then run nera-stan again`,
            { cause: error },
        )
    }

    if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) {
        throw new Error(`${file} must hold a JSON object: fix the file, then run nera-stan again`)
    }

    return pkg
}

/**
 * Classify a parsed `package.json` as one of `KINDS`. The first match wins:
 * core, starter (`nera.starter`), theme (`theme-` name or `nera.generator`),
 * plugin (`plugin-` name except plugin-utils), site (unscoped name with a
 * dependency on `@nera-static/nera`), tool (everything else).
 *
 * @param {object} pkg - A parsed `package.json`.
 * @returns {string} The repo kind.
 */
export function kindOf(pkg) {
    const name = typeof pkg.name === 'string' ? pkg.name : ''
    const nera = pkg.nera && typeof pkg.nera === 'object' ? pkg.nera : {}

    if (name === CORE) {
        return 'core'
    }
    if (nera.starter !== undefined) {
        return 'starter'
    }
    if (name.startsWith(THEME_PREFIX) || nera.generator !== undefined) {
        return 'theme'
    }
    if (name.startsWith(PLUGIN_PREFIX) && name !== PLUGIN_UTILS) {
        return 'plugin'
    }
    if (!name.startsWith(SCOPE) && dependsOn(pkg, CLI)) {
        return 'site'
    }
    return 'tool'
}

/**
 * Detect the kind of the repo at `root` from its `package.json`.
 *
 * @param {string} root - The repo's root directory.
 * @returns {string} One of `KINDS`.
 * @throws {Error} When `package.json` is missing or invalid.
 */
export function detectKind(root) {
    return kindOf(readPackage(root))
}

function dependsOn(pkg, name) {
    return ['dependencies', 'devDependencies'].some((field) => {
        const deps = pkg[field]
        return Boolean(deps && typeof deps === 'object' && Object.hasOwn(deps, name))
    })
}
