import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import stylelint from 'stylelint'

import { ALWAYS_IGNORED } from '../eslint/config.js'
import { listFiles } from '../eslint/files.js'
import { repoFile } from '../repo-files.js'
import { CSS_PREFIX, OWN_IDS, createStylelintConfig } from '../stylelint/config.js'

/** The files the CSS check reads. */
const CSS_FILES = '**/*.css'

/** The report id of a file stylelint cannot parse. */
export const CSS_PARSE_ERROR = OWN_IDS.CssSyntaxError.id

/**
 * The CSS check: stylelint with the shipped config. A repo's own stylelint config and
 * `.stylelintignore` are never read; `.gitignore`, `ALWAYS_IGNORED` and `nera-stan.ignores`
 * apply. The files come from `listFiles`, as for every other check: stylelint's own glob
 * walks into ignored folders and follows a symlink loop there until the path is too long.
 * A file whose real path lies outside the repo (a symlink out of it) is neither reported
 * nor fixed. Every rule id carries the `css/` prefix (D4).
 */
export const cssCheck = Object.freeze({
    name: 'css',

    /**
     * Every rule id this check can report for the repo.
     *
     * @param {{ root: string, pkg: object }} context
     * @returns {Promise<string[]>}
     */
    async rules({ root, pkg }) {
        const config = await stylelint.resolveConfig(path.join(root, 'nera-stan.css'), {
            config: createStylelintConfig({ pkg }),
            cwd: root,
        })
        return [...Object.keys(config?.rules ?? {}), ...Object.keys(OWN_IDS)].map(reportId)
    },

    /**
     * Check the repo's CSS.
     *
     * @param {{ root: string, pkg: object, settings: object, fix: boolean }} context
     * @returns {Promise<{ findings: { file: string, line: number, column: number, rule: string,
     *     message: string, fixable: boolean }[] }>}
     */
    async run({ root, pkg, settings, fix }) {
        const options = {
            config: createStylelintConfig({ pkg, settings }),
            cwd: root,
            // Naming the repo's .gitignore keeps stylelint from reading a .stylelintignore.
            ignorePath: path.join(root, '.gitignore'),
            ignorePattern: [...ALWAYS_IGNORED, ...settings.ignores],
        }
        const findings = []
        for (const source of await listFiles({ root, settings }, CSS_FILES)) {
            const file = repoFile(root, source)
            const fixed = await fixedSource(source, options)
            if (fix && fixed.code !== fixed.original) {
                writeFileSync(source, fixed.code)
            }
            const warnings = fix
                ? fixed.warnings
                : markFixable(await checkedSource(fixed.original, source, options), fixed.warnings)
            findings.push(...warnings.map((warning) => ({
                file,
                line: warning.line ?? 1,
                column: warning.column ?? 1,
                rule: reportId(warning.rule),
                message: warning.text.endsWith(` (${warning.rule})`)
                    ? warning.text.slice(0, -` (${warning.rule})`.length)
                    : warning.text,
                fixable: warning.fixable === true,
            })))
        }
        return { findings }
    },
})

/** Lint a file's text as it is: the warnings. */
async function checkedSource(code, file, options) {
    const { results: [result] } = await stylelint.lint({ ...options, code, codeFilename: file })
    return result.warnings
}

/**
 * Lint a file's text with `fix` on, in memory: the fixed text and the warnings left after it.
 * nera-stan writes the text itself, so stylelint never writes a file.
 */
async function fixedSource(file, options) {
    const original = readFileSync(file, 'utf8')
    const { results: [result], code } = await stylelint.lint({
        ...options,
        code: original,
        codeFilename: file,
        fix: true,
    })
    return { original, code: code ?? original, warnings: result.warnings }
}

/**
 * Mark as fixable as many warnings of each rule as `--fix` removes: the count before
 * the fix minus the count after it. stylelint reports no per-warning fix when one fix
 * changes a node another rule fixes too, so the counts are compared instead.
 */
function markFixable(before, after) {
    const left = new Map()
    for (const warning of after) {
        left.set(warning.rule, (left.get(warning.rule) ?? 0) + 1)
    }
    const removed = new Map()
    for (const warning of before) {
        removed.set(warning.rule, (removed.get(warning.rule) ?? 0) + 1)
    }
    for (const [rule, count] of left) {
        removed.set(rule, Math.max(0, (removed.get(rule) ?? 0) - count))
    }
    return before.map((warning) => {
        const fixable = removed.get(warning.rule) > 0
        if (fixable) {
            removed.set(warning.rule, removed.get(warning.rule) - 1)
        }
        return { ...warning, fixable }
    })
}

function reportId(rule) {
    return OWN_IDS[rule]?.id ?? `${CSS_PREFIX}${rule}`
}
