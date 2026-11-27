import { realpathSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs as parseNodeArgs } from 'node:util'

import { ESLint } from 'eslint'

import { createConfig } from './eslint/config.js'
import { readPackage } from './kind.js'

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

/** Rule names for ESLint messages that carry no rule id. */
const PARSE_ERROR = 'parse-error'
const DIRECTIVE = 'eslint-directive'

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
 * Lint the repo at `dir` with the shipped config; its own `eslint.config.js` is
 * never read (D3). A file whose real path lies outside `dir` (a symlink out of the
 * repo) is neither reported nor fixed, so `fix` never writes outside `dir`.
 *
 * @param {string} dir - The repo's root directory.
 * @param {object} [options]
 * @param {boolean} [options.fix=false] - Write fixes back to disk.
 * @returns {Promise<{ findings: { file: string, line: number, rule: string, message: string }[], fixable: number }>}
 *     The remaining findings, sorted by file and line, and how many of them `--fix` would remove.
 * @throws {Error} When the repo's `package.json` or its `nera-stan` key is invalid.
 */
export async function lint(dir, { fix = false } = {}) {
    const root = path.resolve(dir)
    const eslint = new ESLint({
        cwd: root,
        overrideConfigFile: true,
        overrideConfig: createConfig({ root }),
        errorOnUnmatchedPattern: false,
        fix,
    })

    const realRoot = realpathSync(root)
    const results = (await eslint.lintFiles(['.']))
        .filter((result) => isInside(realRoot, realpathSync(result.filePath)))
    if (fix) {
        await ESLint.outputFixes(results)
    }

    const findings = results.flatMap((result) => result.messages.map((message) => ({
        file: path.relative(root, result.filePath).split(path.sep).join('/'),
        line: message.line ?? 1,
        column: message.column ?? 1,
        rule: message.ruleId ?? (message.fatal ? PARSE_ERROR : DIRECTIVE),
        message: message.message,
    })))
    findings.sort((a, b) => compare(a.file, b.file) || a.line - b.line || a.column - b.column)

    const fixable = results.reduce((sum, result) => sum + result.fixableErrorCount + result.fixableWarningCount, 0)
    return { findings: findings.map(({ file, line, rule, message }) => ({ file, line, rule, message })), fixable }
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

function isInside(root, file) {
    const relative = path.relative(root, file)
    return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)
}

function compare(a, b) {
    if (a === b) {
        return 0
    }
    return a < b ? -1 : 1
}
