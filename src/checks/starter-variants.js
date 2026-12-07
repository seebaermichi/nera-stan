import { readdirSync } from 'node:fs'
import path from 'node:path'

import { isPlainObject, isText } from '@nera-static/plugin-utils/values'

import { isDirectory } from '../repo-files.js'

/** The folder that holds one folder per declared variant of a starter. */
export const VARIANTS_DIR = 'variants'

/** What `nera.starter.variants[].id` accepts (`VARIANT_ID` in nera-cli's `src/starter.js`). */
export const VARIANT_ID = /^[a-z0-9][a-z0-9-]*$/

const README = 'README.md'

/**
 * Whether a starter declares variants: `nera.starter.variants` is set, whatever its value,
 * as in nera-cli.
 *
 * @param {object} starter - The `nera.starter` object.
 * @returns {boolean}
 */
export function declaresVariants(starter) {
    return starter.variants !== undefined
}

/**
 * The variant part of `structure/starter-tree`: the manifest under `nera.starter.variants`
 * and `default`, checked rule for rule as nera-cli's `variantsProblem` but reporting every
 * problem, then the tree under `variants/` against the well-formed declared ids. Each defect
 * is one finding: a malformed or repeated id is not also an undeclared folder, and a missing
 * folder has no content to report.
 *
 * @param {string} root - The repo's root directory.
 * @param {object} starter - The `nera.starter` object.
 * @param {object | undefined} dependencies - The package's `dependencies`.
 * @param {(...keys: string[]) => number} lineOf - The line of a `package.json` key.
 * @param {{ rule: string, entries: readonly string[] }} options - The rule id to report and
 *     the entries `nera new` copies from a variant folder (beside its README).
 * @returns {{ findings: { file: string, line: number, rule: string, message: string }[],
 *     folders: string[] }} The findings, and the declared variants whose folder exists.
 */
export function starterVariants(root, starter, dependencies, lineOf, { rule, entries }) {
    if (!declaresVariants(starter)) {
        return {
            findings: starter.default === undefined
                ? []
                : [{
                    file: 'package.json',
                    line: lineOf('nera', 'starter', 'default'),
                    rule,
                    message: '"nera.starter.default" names a variant, but there is no "nera.starter.variants": ' +
                        'declare the variants there, or remove "default"',
                }],
            folders: [],
        }
    }

    const { findings, ids, named } = manifest(starter, dependencies, lineOf, rule)
    if (ids.length === 0 && named.size === 0) {
        return { findings, folders: [] }
    }
    const tree = variantTree(root, ids, named, lineOf, { rule, entries })
    return { findings: [...findings, ...tree.findings], folders: tree.folders }
}

/**
 * The manifest findings, the well-formed ids declared first (`ids`) and every string id
 * declared at all (`named`), so a folder named by a malformed or repeated id is no
 * second finding.
 */
function manifest(starter, dependencies, lineOf, rule) {
    const { variants } = starter
    const line = lineOf('nera', 'starter', 'variants')
    const found = (message) => ({ file: 'package.json', line, rule, message })
    const ids = []
    const named = new Set()

    if (!Array.isArray(variants) || variants.length === 0) {
        return {
            findings: [found('"nera.starter.variants" must be a non-empty list of variants, each with an "id" ' +
                'and a "label": declare them, or remove the key for a starter without variants')],
            ids,
            named,
        }
    }

    const findings = []
    for (const [index, variant] of variants.entries()) {
        const where = `"nera.starter.variants[${index}]"`
        if (!isPlainObject(variant)) {
            findings.push(found(`${where} must be a mapping with an "id" and a "label"`))
            continue
        }
        const { id } = variant
        if (typeof id === 'string') {
            named.add(id)
        }
        if (typeof id !== 'string' || !VARIANT_ID.test(id)) {
            findings.push(found(`${where}.id is ${JSON.stringify(id)}, but a variant id is lowercase letters, ` +
                'digits and dashes (e.g. werkbank), and names its folder under variants/'))
        } else if (ids.includes(id)) {
            findings.push(found(`the variant id "${id}" is declared twice: give each variant its own id`))
            continue
        } else {
            ids.push(id)
        }
        const name = typeof id === 'string' ? `the variant "${id}"` : where
        findings.push(...variantFields(variant, name, dependencies).map(found))
    }

    findings.push(...defaultVariant(starter.default, ids, named, lineOf, rule))
    return { findings, ids, named }
}

/** The messages for one variant's `label`, `description` and `dependencies`. */
function variantFields(variant, name, dependencies) {
    const messages = []
    if (!isText(variant.label)) {
        messages.push(`${name} needs a "label": nera new lists the variant by it, so set a non-empty string`)
    }
    if (variant.description !== undefined && typeof variant.description !== 'string') {
        messages.push(`the "description" of ${name} must be text`)
    }
    const names = variant.dependencies ?? []
    if (!Array.isArray(names) || !names.every((dependency) => typeof dependency === 'string')) {
        messages.push(`the "dependencies" of ${name} must be a list of package names`)
        return messages
    }
    for (const dependency of names) {
        if (typeof dependencies?.[dependency] !== 'string') {
            messages.push(`${name} names "${dependency}", which is not in the package's "dependencies": ` +
                'add it there with its range, since nera new takes the range from there')
        }
    }
    return messages
}

/** `nera.starter.default` names a well-formed declared id; a malformed one has its own finding. */
function defaultVariant(value, ids, named, lineOf, rule) {
    if (ids.includes(value) || (named.has(value) && !VARIANT_ID.test(value))) {
        return []
    }
    return [{
        file: 'package.json',
        line: lineOf('nera', 'starter', 'default'),
        rule,
        message: value === undefined
            ? '"nera.starter.default" is missing: name the variant nera new takes without a choice ' +
                `(declared: ${ids.join(', ') || 'none'})`
            : `"nera.starter.default" names ${JSON.stringify(value)}, which is no declared variant: ` +
                `name one of them (declared: ${ids.join(', ') || 'none'})`,
    }]
}

/**
 * The tree under `variants/`: one folder per well-formed declared id and nothing else, each
 * holding only the copied entries and a README.
 */
function variantTree(root, ids, named, lineOf, { rule, entries }) {
    const findings = []
    const folders = []
    const present = isDirectory(root, VARIANTS_DIR)
        ? readdirSync(path.join(root, VARIANTS_DIR), { withFileTypes: true })
        : []

    for (const entry of present.sort((a, b) => a.name.localeCompare(b.name))) {
        const file = `${VARIANTS_DIR}/${entry.name}`
        if (!entry.isDirectory()) {
            findings.push({
                file,
                line: 1,
                rule,
                message: `"${file}" is not a folder: ${VARIANTS_DIR}/ holds one folder per declared variant ` +
                    'and nothing else, so move or delete it',
            })
        } else if (ids.includes(entry.name)) {
            folders.push(entry.name)
            findings.push(...variantEntries(root, entry.name, { rule, entries }))
        } else if (!named.has(entry.name)) {
            findings.push({
                file,
                line: 1,
                rule,
                message: `the folder "${file}" belongs to no variant under "nera.starter.variants": declare it ` +
                    `there, or delete the folder (declared: ${ids.join(', ') || 'none'})`,
            })
        }
    }

    for (const id of ids.filter((name) => !folders.includes(name))) {
        findings.push({
            file: 'package.json',
            line: lineOf('nera', 'starter', 'variants'),
            rule,
            message: `the variant "${id}" has no folder "${VARIANTS_DIR}/${id}/": create it with the files ` +
                'that variant lays over the shared ones, or remove the variant',
        })
    }
    return { findings, folders }
}

/** The entries of `variants/<id>/` that are neither a copied entry nor the variant's README. */
function variantEntries(root, id, { rule, entries }) {
    const allowed = [...entries, README]
    return readdirSync(path.join(root, VARIANTS_DIR, id))
        .filter((name) => !allowed.includes(name))
        .sort()
        .map((name) => ({
            file: `${VARIANTS_DIR}/${id}/${name}`,
            line: 1,
            rule,
            message: `nera new does not copy "${name}" from a variant: a variant folder holds only ` +
                `${allowed.join(', ')}, so move or delete it`,
        }))
}
