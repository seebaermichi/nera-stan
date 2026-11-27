import { realpathSync } from 'node:fs'
import path from 'node:path'

import { isInside } from '@nera-static/plugin-utils/urls'
import { ESLint } from 'eslint'

import { configuredRules, createConfig } from './config.js'

/** Rule names for ESLint messages that carry no rule id. */
export const PARSE_ERROR = 'parse-error'
export const DIRECTIVE = 'eslint-directive'

/**
 * The code check: ESLint with the shipped config; the repo's own `eslint.config.js`
 * is never read (D3). A file whose real path lies outside the repo (a symlink out of
 * it) is neither reported nor fixed, so `fix` never writes outside the repo.
 */
export const eslintCheck = Object.freeze({
    name: 'eslint',

    /**
     * Every rule id this check can report for the repo.
     *
     * @param {{ root: string, pkg: object, settings: object }} context
     * @returns {string[]}
     */
    rules({ root, pkg, settings }) {
        return [...configuredRules(createConfig({ root, pkg, settings })), PARSE_ERROR, DIRECTIVE]
    },

    /**
     * Lint the repo.
     *
     * @param {{ root: string, pkg: object, settings: object, fix: boolean }} context
     * @returns {Promise<{ findings: { file: string, line: number, column: number, rule: string,
     *     message: string, fixable: boolean }[] }>}
     */
    async run({ root, pkg, settings, fix }) {
        const eslint = new ESLint({
            cwd: root,
            overrideConfigFile: true,
            overrideConfig: createConfig({ root, pkg, settings }),
            errorOnUnmatchedPattern: false,
            fix,
        })

        const realRoot = realpathSync(root)
        const results = (await eslint.lintFiles(['.']))
            .filter((result) => isInside(realRoot, realpathSync(result.filePath), { self: false }))
        if (fix) {
            await ESLint.outputFixes(results)
        }

        const findings = results.flatMap((result) => result.messages.map((message) => ({
            file: path.relative(root, result.filePath).split(path.sep).join('/'),
            line: message.line ?? 1,
            column: message.column ?? 1,
            rule: message.ruleId ?? (message.fatal ? PARSE_ERROR : DIRECTIVE),
            message: message.message,
            fixable: message.fix !== undefined,
        })))
        return { findings }
    },
})
