import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

import { isPluginPackage } from '@nera-static/plugin-utils/packages'
import { isPlainObject, isText } from '@nera-static/plugin-utils/values'
import * as espree from 'espree'

import { kindOf } from '../kind.js'
import { headings } from '../markdown.js'
import { entryFile, isDirectory, isPublished, normalize, publishedPatterns } from '../repo-files.js'
import { HOOKS } from '../rules/hook-shape.js'
import { CONFIG_KEY, isExportName } from '../settings.js'
import { STRUCTURE_PREFIX, keyLines } from './package.js'
import { VARIANTS_DIR, declaresVariants, starterVariants } from './starter-variants.js'

/** The rule ids the tree check reports, one per repo kind. */
export const TREE_RULES = Object.freeze({
    plugin: `${STRUCTURE_PREFIX}plugin-tree`,
    theme: `${STRUCTURE_PREFIX}theme-tree`,
    starter: `${STRUCTURE_PREFIX}starter-tree`,
})

/** The one bin a plugin with `views/` ships (2-plugin-anatomy §4.1). */
export const PUBLISH_TEMPLATE = 'bin/publish-template.js'

/** The layout every theme ships (4-tooling-themes §2.1). */
export const THEME_LAYOUT = 'views/layouts/layout.pug'

/**
 * The seams every contract theme ships under `views/partials/`: the ones blog, business,
 * stack, ansitz and umwege all have (4-tooling-themes §2.1). The blog seams (`post-media`,
 * `tag-cloud`, …) and business's (`hero-media`, `contact-form`) belong to one contract each.
 */
export const THEME_SEAMS = Object.freeze(['head-extra', 'scripts-extra', 'footer-extra', 'nav-main'])

/**
 * What `nera new --starter` copies from a starter (`STARTER_ENTRIES` in nera-cli's
 * `src/starter.js`); with `CHANGELOG.md` the only entries a starter's `files` may hold.
 */
export const STARTER_ENTRIES = Object.freeze(['pages', 'config', 'theme', 'assets', 'plugins', '.neraignore'])

/** The H2 that closes a starter's README: the CLI prints the section after `nera new`. */
export const FIRST_STEPS = '## First steps'

const PLUGIN_PREFIX = '@nera-static/plugin-'
const SCOPE = /^@[^/]+\//
const THEME_PREFIX = /^theme-/
const CHANGELOG = 'CHANGELOG.md'
const README = 'README.md'
const FONT_FACE = /@font-face\s*\{([^}]*)\}/g
const CSS_URL = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g
const CSS_COMMENT = /\/\*[\s\S]*?\*\//g
const REMOTE_URL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i
const LICENCE_FILE = /^(?:OFL|LICEN[CS]E|COPYING)/i
const SKIPPED_DIRS = new Set(['node_modules', '.git'])

/**
 * The tree check: what a plugin, theme or starter repo must hold beyond its `package.json`
 * keys. Other repo kinds get no finding. Nothing is fixed: each finding needs a file written
 * or moved by hand. The copied-plugin-file part of the starter rule reads the checked repo's
 * `node_modules`; without an install it finds nothing to compare against.
 */
export const treeCheck = Object.freeze({
    name: 'tree',

    /**
     * Every rule id this check can report.
     *
     * @returns {string[]}
     */
    rules() {
        return Object.values(TREE_RULES)
    },

    /**
     * Check the repo's tree for its kind.
     *
     * @param {{ root: string, pkg: object,
     *     settings: { configless: string | null, exports: Record<string, string> } }} context
     * @returns {{ findings: { file: string, line: number, rule: string, message: string,
     *     fixable: boolean }[] }}
     */
    run({ root, pkg, settings }) {
        const check = TREES[kindOf(pkg)]
        const findings = check ? check(root, pkg, packageLines(root), settings) : []
        return { findings: findings.map((finding) => ({ ...finding, fixable: false })) }
    },
})

const TREES = Object.freeze({ plugin: pluginTree, theme: themeTree, starter: starterTree })

/**
 * `structure/plugin-tree`: the entry exports hooks only, `src/` exists, `config/<name>.yaml`
 * exists and is published, `bin/publish-template.js` exists iff `views/` does and is the
 * only bin, named `nera-<name>`. Two settings narrow it and are reported once they no longer
 * hold: `nera-stan.configless` (no config file) and `nera-stan.exports` (entry exports beside
 * the hooks).
 */
function pluginTree(root, pkg, lineOf, settings) {
    const rule = TREE_RULES.plugin
    const name = pkg.name.slice(PLUGIN_PREFIX.length)
    const findings = [...entryExports(root, entryFile(pkg), settings.exports, lineOf)]

    if (!isDirectory(root, 'src')) {
        findings.push({
            file: 'src',
            line: 1,
            rule,
            message: 'the folder "src/" is missing: move every function but the hooks out of the entry into ' +
                'one module per concern under src/ (e.g. src/config.js)',
        })
    }

    findings.push(...pluginConfig(root, pkg, name, lineOf, settings.configless !== null))
    findings.push(...pluginBins(root, pkg, name, lineOf, settings.configless !== null))
    return findings
}

/** The config file part: `config/<name>.yaml` exists and is published, or neither with `configless`. */
function pluginConfig(root, pkg, name, lineOf, configless) {
    const rule = TREE_RULES.plugin
    const config = `config/${name}.yaml`
    const exists = existsSync(path.join(root, config))

    if (configless) {
        return exists
            ? [{
                file: 'package.json',
                line: lineOf(CONFIG_KEY, 'configless'),
                rule,
                message: `"${CONFIG_KEY}.configless" says the plugin has no config file, but "${config}" exists: ` +
                    'remove the setting, or the file if the plugin reads none',
            }]
            : []
    }
    if (!exists) {
        return [{
            file: config,
            line: 1,
            rule,
            message: `"${config}" is missing: ship every config key with its default (or commented) there, ` +
                'since nera add copies it into the site; a plugin that reads no config file says so ' +
                `under "${CONFIG_KEY}.configless" with the reason`,
        }]
    }
    if (!isPublished(publishedPatterns(pkg), config)) {
        return [{
            file: 'package.json',
            line: lineOf('files'),
            rule,
            message: `"files" does not ship "${config}": add "config" to "files"`,
        }]
    }
    return []
}

/**
 * The entry part: every export is a hook or named under `nera-stan.exports`, and every name
 * there is an export of the entry that is no hook.
 */
function entryExports(root, entry, extra, lineOf) {
    const rule = TREE_RULES.plugin
    const file = path.join(root, entry)
    if (!existsSync(file)) {
        return [{
            file: entry,
            line: 1,
            rule,
            message: `the entry "${entry}" is missing: create it with the plugin's hooks (${HOOKS.join(', ')})`,
        }]
    }

    let ast
    try {
        ast = espree.parse(readFileSync(file, 'utf8'), { ecmaVersion: 'latest', sourceType: 'module', loc: true })
    } catch {
        // The code check reports the parse error.
        return []
    }
    const exported = ast.body.flatMap(exportedNames)
    const findings = exported
        .filter(({ name }) => !HOOKS.includes(name) && !(isExportName(name) && Object.hasOwn(extra, name)))
        .map(({ name, line }) => ({
            file: entry,
            line,
            rule,
            message: `the entry exports "${name}", but a plugin entry exports only its hooks ` +
                `(${HOOKS.join(', ')}): ${exportAdvice(name)}`,
        }))

    for (const name of Object.keys(extra)) {
        const stale = HOOKS.includes(name)
            ? 'which is a hook and needs no exception'
            : `but the entry "${entry}" does not export it`
        if (HOOKS.includes(name) || !exported.some((item) => item.name === name)) {
            findings.push({
                file: 'package.json',
                line: lineOf(CONFIG_KEY, 'exports', name),
                rule,
                message: `"${CONFIG_KEY}.exports" names "${name}", ${stale}: remove the entry`,
            })
        }
    }
    return findings
}

/** What to do about an entry export that is no hook: only an export name can go under `nera-stan.exports`. */
function exportAdvice(name) {
    if (isExportName(name)) {
        return `move "${name}" into a module under src/ and import it from there, ` +
            `or, if it is public API, name it under "${CONFIG_KEY}.exports" with the reason`
    }
    if (name === 'default') {
        return 'remove the default export, since core calls the hooks by name ' +
            `("${CONFIG_KEY}.exports" covers named exports only)`
    }
    return 're-export by name what is public API and name each under ' +
        `"${CONFIG_KEY}.exports" with the reason ("${CONFIG_KEY}.exports" takes one export name per key)`
}

/** The names one top-level statement exports, each with its line. */
function exportedNames(node) {
    const line = node.loc.start.line
    if (node.type === 'ExportDefaultDeclaration') {
        return [{ name: 'default', line }]
    }
    if (node.type === 'ExportAllDeclaration') {
        return [{ name: node.exported ? moduleName(node.exported) : `* from '${node.source.value}'`, line }]
    }
    if (node.type !== 'ExportNamedDeclaration') {
        return []
    }
    if (node.declaration?.type === 'VariableDeclaration') {
        return node.declaration.declarations.flatMap((declarator) => boundNames(declarator.id))
            .map((name) => ({ name, line }))
    }
    if (node.declaration) {
        return [{ name: node.declaration.id.name, line }]
    }
    return node.specifiers.map((specifier) => ({
        name: moduleName(specifier.exported),
        line: specifier.loc.start.line,
    }))
}

function moduleName(node) {
    return node.type === 'Literal' ? String(node.value) : node.name
}

/** The identifiers a binding pattern declares. */
function boundNames(pattern) {
    switch (pattern.type) {
        case 'Identifier':
            return [pattern.name]
        case 'ObjectPattern':
            return pattern.properties.flatMap((property) => boundNames(property.value ?? property.argument))
        case 'ArrayPattern':
            return pattern.elements.filter(Boolean).flatMap(boundNames)
        case 'RestElement':
            return boundNames(pattern.argument)
        case 'AssignmentPattern':
            return boundNames(pattern.left)
        default:
            return []
    }
}

function pluginBins(root, pkg, name, lineOf, configless) {
    const rule = TREE_RULES.plugin
    const binName = `nera-${name}`
    const hasViews = isDirectory(root, 'views')
    const hasScript = existsSync(path.join(root, PUBLISH_TEMPLATE))
    const findings = []

    if (hasViews && !hasScript) {
        findings.push({
            file: PUBLISH_TEMPLATE,
            line: 1,
            rule,
            message: `"${PUBLISH_TEMPLATE}" is missing although the plugin ships views/: add it ` +
                '(publishAllTemplates from @nera-static/plugin-utils), since nera add runs it',
        })
    }
    if (!hasViews && hasScript) {
        findings.push({
            file: PUBLISH_TEMPLATE,
            line: 1,
            rule,
            message: `"${PUBLISH_TEMPLATE}" exists, but the plugin ships no views/: delete it and its "bin" entry`,
        })
    }

    const bins = binEntries(pkg)
    for (const { key, target } of bins) {
        if (hasViews && key === binName && target === PUBLISH_TEMPLATE) {
            continue
        }
        const allowed = hasViews
            ? `the only bin is { "${binName}": "${PUBLISH_TEMPLATE}" }`
            : 'a plugin without views/ has no bin'
        const why = target === PUBLISH_TEMPLATE || configless
            ? ''
            : ` (nera add copies config/${name}.yaml itself, so no other script is needed)`
        findings.push({
            file: 'package.json',
            line: lineOf('bin', key),
            rule,
            message: `the bin "${key}" → "${target}" is not allowed: ${allowed}; remove it${why}`,
        })
    }
    if (hasViews && !bins.some(({ key, target }) => key === binName && target === PUBLISH_TEMPLATE)) {
        findings.push({
            file: 'package.json',
            line: lineOf('bin'),
            rule,
            message: `"bin" lacks { "${binName}": "${PUBLISH_TEMPLATE}" }: add it, since nera add runs it`,
        })
    }
    return findings
}

/** The `bin` entries as `{ key, target }`, a string `bin` under the package's own name. */
function binEntries(pkg) {
    if (typeof pkg.bin === 'string') {
        return [{ key: pkg.name.replace(SCOPE, ''), target: normalize(pkg.bin) }]
    }
    if (!isPlainObject(pkg.bin)) {
        return []
    }
    return Object.entries(pkg.bin).map(([key, target]) => ({ key, target: normalize(String(target)) }))
}

/**
 * `structure/theme-tree`: the layout, the contract seams, a `nera.generator` range, and for
 * every `@font-face` its file and a licence file under `assets/fonts/<theme>/`.
 */
function themeTree(root, pkg, lineOf) {
    const rule = TREE_RULES.theme
    const findings = []

    if (!existsSync(path.join(root, THEME_LAYOUT))) {
        findings.push({
            file: THEME_LAYOUT,
            line: 1,
            rule,
            message: `"${THEME_LAYOUT}" is missing: every page layout of the theme extends this one layout`,
        })
    }
    for (const seam of THEME_SEAMS) {
        const file = `views/partials/${seam}.pug`
        if (!existsSync(path.join(root, file))) {
            findings.push({
                file,
                line: 1,
                rule,
                message: `the seam "${file}" is missing: ship it empty (or with a plugin-free default), ` +
                    `so a site can fill it by overriding the file; the seams are ${THEME_SEAMS.join(', ')}`,
            })
        }
    }

    const nera = isPlainObject(pkg.nera) ? pkg.nera : {}
    if (!isText(nera.generator)) {
        findings.push({
            file: 'package.json',
            line: lineOf('nera', 'generator'),
            rule,
            message: '"nera.generator" is missing: set it to the core range the theme needs, e.g. ">=4.15.0"',
        })
    }

    findings.push(...themeFonts(root, themeName(pkg.name)))
    return findings
}

function themeName(name) {
    return String(name ?? '').replace(SCOPE, '').replace(THEME_PREFIX, '')
}

function themeFonts(root, theme) {
    const rule = TREE_RULES.theme
    const folder = `assets/fonts/${theme}`
    const findings = []
    let first = null

    for (const file of filesUnder(root, 'assets').filter((name) => name.endsWith('.css'))) {
        const text = readFileSync(path.join(root, file), 'utf8').replace(CSS_COMMENT, (comment) => blank(comment))
        for (const face of text.matchAll(FONT_FACE)) {
            for (const url of face[1].matchAll(CSS_URL)) {
                const value = url[2].trim()
                if (value.startsWith('data:')) {
                    continue
                }
                const line = lineAt(text, face.index + face[0].indexOf(face[1]) + url.index)
                first ??= { file, line }
                const target = fontTarget(file, value)
                const inside = target !== null && target.startsWith(`${folder}/`)
                if (inside && existsSync(path.join(root, target))) {
                    continue
                }
                findings.push({
                    file,
                    line,
                    rule,
                    message: inside
                        ? `the font "${value}" points to "${target}", which does not exist: add the file or fix the url`
                        : `the font "${value}" is not a file under ${folder}/: self-host it there, ` +
                            'with its licence text next to it',
                })
            }
        }
    }

    const hasLicence = isDirectory(root, folder) &&
        readdirSync(path.join(root, folder)).some((name) => LICENCE_FILE.test(name))
    if (first && !hasLicence) {
        findings.push({
            ...first,
            rule,
            message: `the theme ships fonts, but ${folder}/ holds no licence file: add each font's licence ` +
                '(e.g. OFL-<font>.txt) there',
        })
    }
    return findings
}

/** The repo path a font url in `cssFile` points to, `null` for a remote url. */
function fontTarget(cssFile, url) {
    const clean = url.replace(/[?#].*$/, '')
    if (REMOTE_URL.test(clean)) {
        return null
    }
    // A root-relative url is served from public/, which the theme's assets/ become.
    const target = clean.startsWith('/')
        ? path.posix.join('assets', clean)
        : path.posix.join(path.posix.dirname(cssFile), clean)
    return path.posix.normalize(target)
}

/**
 * `structure/starter-tree`: `nera.starter.label` and `description`, `files` with only what
 * `nera new` copies, a README whose last H2 is `## First steps`, and no file byte-identical
 * to an installed plugin's `views/` file. A starter that declares `nera.starter.variants`
 * also ships `variants`, and its manifest and `variants/<id>/` folders are checked the same
 * way (`starter-variants.js`).
 */
function starterTree(root, pkg, lineOf) {
    const rule = TREE_RULES.starter
    const findings = []

    const starter = isPlainObject(pkg.nera?.starter) ? pkg.nera.starter : {}
    for (const key of ['label', 'description']) {
        if (!isText(starter[key])) {
            findings.push({
                file: 'package.json',
                line: lineOf('nera', 'starter', key),
                rule,
                message: `"nera.starter.${key}" is missing: nera new --starter lists the starter by its label ` +
                    'and description, so set both as non-empty strings',
            })
        }
    }

    const declared = declaresVariants(starter)
    const variants = starterVariants(root, starter, pkg.dependencies, lineOf, { rule, entries: STARTER_ENTRIES })
    const variantRoots = variants.folders.map((id) => `${VARIANTS_DIR}/${id}`)
    const readmes = variantRoots.map((folder) => `${folder}/${README}`)
        .filter((file) => existsSync(path.join(root, file)))
    const entries = [
        ...STARTER_ENTRIES,
        ...variantRoots.flatMap((folder) => STARTER_ENTRIES.map((entry) => `${folder}/${entry}`)),
    ]

    findings.push(
        ...starterFiles(pkg, lineOf, declared),
        ...firstSteps(root, README),
        ...variants.findings,
        ...readmes.flatMap((file) => firstSteps(root, file)),
        ...copiedPluginFiles(root, entries),
    )
    return findings
}

function starterFiles(pkg, lineOf, declared) {
    const rule = TREE_RULES.starter
    const folders = [...STARTER_ENTRIES, ...(declared ? [VARIANTS_DIR] : [])]
    const allowed = [...folders, CHANGELOG]
    if (!Array.isArray(pkg.files)) {
        return [{
            file: 'package.json',
            line: 1,
            rule,
            message: `"files" is missing, so npm ships the whole repo: list only ${allowed.join(', ')}`,
        }]
    }

    const targets = pkg.files.map((entry) => {
        if (typeof entry !== 'string') {
            return { entry, negated: false, target: null }
        }
        const negated = entry.startsWith('!')
        return { entry, negated, target: normalize(negated ? entry.slice(1) : entry).replace(/\/$/, '') }
    })
    const findings = targets.filter(({ negated, target }) => {
        if (target === null) {
            return true
        }
        if (negated) {
            return !folders.some((folder) => target.startsWith(`${folder}/`))
        }
        return !allowed.includes(target)
    }).map(({ entry, target }) => ({
        file: 'package.json',
        line: lineOf('files'),
        rule,
        message: !declared && isVariantPath(target)
            ? `"files" lists ${JSON.stringify(entry)}, but the starter declares no "nera.starter.variants": ` +
                'declare the variants there, or remove the entry'
            : `"files" lists ${JSON.stringify(entry)}, which nera new does not copy: list only ` +
                `${allowed.join(', ')}, and "!…" exclusions inside them`,
    }))

    if (declared && !targets.some(({ negated, target }) => !negated && target === VARIANTS_DIR)) {
        findings.push({
            file: 'package.json',
            line: lineOf('files'),
            rule,
            message: `"files" lacks "${VARIANTS_DIR}", so npm ships none of the variants declared under ` +
                `"nera.starter.variants": add "${VARIANTS_DIR}" to "files"`,
        })
    }
    return findings
}

/** Whether a `files` target (`null` for an entry that is no string) is `variants` or inside it. */
function isVariantPath(target) {
    return target === VARIANTS_DIR || target?.startsWith(`${VARIANTS_DIR}/`)
}

/** The `readme` (the starter's or a variant's) ends in `## First steps`; only the starter's must exist. */
function firstSteps(root, readme) {
    const rule = TREE_RULES.starter
    const file = path.join(root, readme)
    if (!existsSync(file)) {
        return [{
            file: readme,
            line: 1,
            rule,
            message: `"${readme}" is missing: nera new prints its last section, "${FIRST_STEPS}"`,
        }]
    }

    const last = headings(readFileSync(file, 'utf8'))
        .filter(({ level }) => level === 2)
        .map(({ text, line }) => ({ text: `## ${text}`, line }))
        .at(-1)
    if (last?.text === FIRST_STEPS) {
        return []
    }
    return [{
        file: readme,
        line: last?.line ?? 1,
        rule,
        message: last
            ? `the last H2 is "${last.text}", but it must be "${FIRST_STEPS}", which nera new prints: ` +
                'move that section to the end'
            : `the README has no "${FIRST_STEPS}" section: add it as the last H2, since nera new prints it`,
    }]
}

/** Files under the copied `entries` whose bytes equal a file under an installed plugin's `views/`. */
function copiedPluginFiles(root, entries) {
    const views = pluginViewHashes(root)
    if (views.size === 0) {
        return []
    }
    return entries.flatMap((entry) => filesUnder(root, entry))
        .map((file) => ({ file, source: views.get(hashOf(path.join(root, file))) }))
        .filter(({ source }) => source !== undefined)
        .map(({ file, source }) => ({
            file,
            line: 1,
            rule: TREE_RULES.starter,
            message: `the file is a copy of ${source} and goes stale with every plugin release: ` +
                'delete it and let the plugin provide it (its getAssets, or npx nera-<name> in the site)',
        }))
}

/** `sha256 → "<package>/views/<file>"` for every non-empty file of an installed plugin's `views/`. */
function pluginViewHashes(root) {
    const scope = path.join(root, 'node_modules', '@nera-static')
    const hashes = new Map()
    if (!isDirectory(scope, '.')) {
        return hashes
    }
    for (const dir of readdirSync(scope).sort()) {
        const name = `@nera-static/${dir}`
        if (!isPluginPackage(name)) {
            continue
        }
        for (const file of filesUnder(path.join(scope, dir), 'views')) {
            const hash = hashOf(path.join(scope, dir, file))
            if (hash !== null && !hashes.has(hash)) {
                hashes.set(hash, `${name}/${file}`)
            }
        }
    }
    return hashes
}

/** The sha256 of a file's bytes, `null` for an empty file (an empty seam equals every empty file). */
function hashOf(file) {
    const bytes = readFileSync(file)
    return bytes.length === 0 ? null : createHash('sha256').update(bytes).digest('hex')
}

/** Every file under `<base>/<dir>`, as paths relative to `base` with `/`, skipping `node_modules` and `.git`. */
function filesUnder(base, dir) {
    if (!isDirectory(base, dir)) {
        return []
    }
    const files = []
    const walk = (relative) => {
        for (const entry of readdirSync(path.join(base, relative), { withFileTypes: true })) {
            const child = `${relative}/${entry.name}`
            if (entry.isDirectory() && !SKIPPED_DIRS.has(entry.name)) {
                walk(child)
            } else if (entry.isFile()) {
                files.push(child)
            }
        }
    }
    walk(dir)
    return files.sort()
}

function packageLines(root) {
    return keyLines(readFileSync(path.join(root, 'package.json'), 'utf8'))
}

/** The comment with every character but its line breaks replaced, so offsets and lines stay. */
function blank(comment) {
    return comment.replace(/[^\n]/g, ' ')
}

function lineAt(text, offset) {
    return text.slice(0, offset).split('\n').length
}
