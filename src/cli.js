import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs as parseNodeArgs } from 'node:util'

import { canonicalCheck } from './checks/canonical.js'
import { cssCheck } from './checks/css.js'
import { docsCheck } from './checks/docs.js'
import { packageCheck } from './checks/package.js'
import { pugCheck } from './checks/pug.js'
import { treeCheck } from './checks/tree.js'
import { eslintCheck } from './eslint/check.js'
import { readPackage } from './kind.js'
import { assertKnownRules, readSettings } from './settings.js'

/** Exit codes of the `nera-stan` bin (D2). */
export const EXIT = Object.freeze({ clean: 0, findings: 1, error: 2 })

/** The `--help` text. */
export const USAGE = `Usage: nera-stan [dir] [--fix]

Check the Nera repo at <dir> (default: the current directory) and print one
finding per line as "<file>:<line> <rule> <message>".

Options:
  --fix       apply the fixes that have one obviously correct result
  --help      show this text
  --version   show the nera-stan version

Exit codes: 0 clean, 1 findings, 2 usage or internal error.`

/** An error in how nera-stan was called; the bin prints it with the usage hint. */
export class UsageError extends Error {}

/**
 * Parse the bin's arguments.
 *
 * @param {string[]} argv - The arguments after `node nera-stan`.
 * @returns {{ dir: string, fix: boolean, help: boolean, version: boolean }}
 * @throws {UsageError} On an unknown option or more than one directory.
 */
export function parseArgs(argv) {
    let parsed
    try {
        parsed = parseNodeArgs({
            args: argv,
            allowPositionals: true,
            strict: true,
            options: {
                fix: { type: 'boolean', default: false },
                help: { type: 'boolean', default: false },
                version: { type: 'boolean', default: false },
            },
        })
    } catch (error) {
        throw new UsageError(error.message, { cause: error })
    }

    const { positionals, values } = parsed
    if (positionals.length > 1) {
        throw new UsageError(`expected at most one directory, got ${positionals.length}: ${positionals.join(' ')}`)
    }
    return { dir: positionals[0] ?? '.', ...values }
}

/**
 * The version of this nera-stan package.
 *
 * @returns {string}
 */
export function version() {
    return readPackage(fileURLToPath(new URL('..', import.meta.url))).version
}

/**
 * The checks `lint` runs, in order. A check is `{ name, rules(context), run(context) }`:
 * `rules` returns (or resolves to) every rule id it can report and is called only when
 * `nera-stan.skip` names any, `run` resolves to `{ findings }`, each finding
 * `{ file, line, column?, rule, message, fixable }`, with `file` relative to the repo root.
 * The canonical check comes after the package check, since both may rewrite `package.json`.
 */
export const CHECKS = Object.freeze([
    eslintCheck,
    cssCheck,
    pugCheck,
    packageCheck,
    treeCheck,
    docsCheck,
    canonicalCheck,
])

/**
 * Check the repo at `dir` with every check and merge their findings into one report.
 * Findings of a rule id under `nera-stan.skip` are dropped.
 *
 * @param {string} dir - The repo's root directory.
 * @param {object} [options]
 * @param {boolean} [options.fix=false] - Write fixes back to disk.
 * @param {object[]} [options.checks=CHECKS] - The checks to run.
 * @returns {Promise<{ findings: { file: string, line: number, rule: string, message: string }[], fixable: number }>}
 *     The remaining findings, sorted by file, line and column, and how many of them `--fix` would remove.
 * @throws {Error} When the repo's `package.json` or its `nera-stan` key is invalid, or `skip`
 *     names a rule id no check reports.
 */
export async function lint(dir, { fix = false, checks = CHECKS } = {}) {
    const root = path.resolve(dir)
    const pkg = readPackage(root)
    const settings = readSettings(pkg, root)
    const context = { root, pkg, settings, fix }
    if (Object.keys(settings.skip).length > 0) {
        const ruleIds = await Promise.all(checks.map((check) => check.rules(context)))
        assertKnownRules(settings, ruleIds.flat(), root)
    }

    const findings = []
    for (const check of checks) {
        const result = await check.run(context)
        findings.push(...result.findings.filter((finding) => !Object.hasOwn(settings.skip, finding.rule)))
    }
    findings.sort((a, b) => compare(a.file, b.file) || a.line - b.line || (a.column ?? 1) - (b.column ?? 1))

    return {
        findings: findings.map(({ file, line, rule, message }) => ({ file, line, rule, message })),
        fixable: findings.filter((finding) => finding.fixable).length,
    }
}

/**
 * One report line: `<file>:<line> <rule> <message>`.
 *
 * @param {{ file: string, line: number, rule: string, message: string }} finding
 * @returns {string}
 */
export function formatFinding({ file, line, rule, message }) {
    return `${file}:${line} ${rule} ${message}`
}

/**
 * The summary line printed to stderr.
 *
 * @param {number} problems - The number of findings.
 * @param {number} fixable - How many of them `--fix` would remove.
 * @returns {string}
 */
export function formatSummary(problems, fixable) {
    return `nera-stan: ${problems} problems (${fixable} fixable with --fix)`
}

function compare(a, b) {
    if (a === b) {
        return 0
    }
    return a < b ? -1 : 1
}
