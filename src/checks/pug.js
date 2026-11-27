import { readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'

import { isInside } from '@nera-static/plugin-utils/urls'
import { ESLint } from 'eslint'
import lex from 'pug-lexer'
import parse from 'pug-parser'

import { BEM_HINT, CLASS_NAME } from '../bem.js'
import { ignoreConfigs } from '../eslint/config.js'
import { repoFile } from '../repo-files.js'

/** The files the Pug check reads. */
const PUG_FILES = '**/*.pug'

/** The prefix of every Pug rule id (D4). */
export const PUG_PREFIX = 'pug/'

/** The rule ids the Pug check reports. */
export const PUG_RULES = Object.freeze({
    syntax: `${PUG_PREFIX}syntax`,
    indent: `${PUG_PREFIX}indent`,
    noTabs: `${PUG_PREFIX}no-tabs`,
    quotes: `${PUG_PREFIX}quotes`,
    classPattern: `${PUG_PREFIX}class-pattern`,
})

/** The width of one indentation level. */
const INDENT = 4

/** Tokens that start a line of Pug structure; the lines of a text block get none of them. */
const LINE_STARTS = new Set(['indent', 'outdent', 'newline'])

/** An attribute value that is one double-quoted string literal and nothing else. */
const DOUBLE_QUOTED = /^"((?:[^"\\]|\\.)*)"$/

/** An attribute value that is one quoted string literal and nothing else. */
const STRING_LITERAL = /^(['"])((?:(?!\1)[^\\]|\\.)*)\1$/

/**
 * Lets ESLint find the Pug files without parsing them: no code block, no message.
 * ESLint is used only to list the files, so `.gitignore`, `ALWAYS_IGNORED` and
 * `nera-stan.ignores` mean the same for templates as for code.
 */
const LIST_ONLY = Object.freeze({ preprocess: () => [], postprocess: () => [] })

/**
 * The Pug check (D6): every template is lexed and parsed, never linked, so an `include`
 * or `extends` of a file that only a site's theme or vendor layer provides is no finding.
 * On the tokens: indentation a multiple of 4 and without tabs, attribute values in single
 * quotes, class literals BEM. Text blocks (`p.`, `script.`, `style.`, comments), pipe text,
 * dynamic attributes (`class=cls`) and `&attributes` produce no token these rules read.
 * A file that does not parse gets only its `pug/syntax` finding; the other files are still
 * checked. A file whose real path lies outside the repo is not reported. Nothing is fixed
 * (D7): re-indenting can change what a text block renders.
 */
export const pugCheck = Object.freeze({
    name: 'pug',

    /**
     * Every rule id this check can report.
     *
     * @returns {string[]}
     */
    rules() {
        return Object.values(PUG_RULES)
    },

    /**
     * Check the repo's Pug templates.
     *
     * @param {{ root: string, settings: object }} context
     * @returns {Promise<{ findings: { file: string, line: number, column: number, rule: string,
     *     message: string, fixable: boolean }[] }>}
     */
    async run({ root, settings }) {
        const eslint = new ESLint({
            cwd: root,
            overrideConfigFile: true,
            overrideConfig: [
                ...ignoreConfigs({ root, settings }),
                { name: 'nera-stan/pug-files', files: [PUG_FILES], processor: LIST_ONLY },
            ],
            errorOnUnmatchedPattern: false,
        })
        const realRoot = realpathSync(root)
        const files = (await eslint.lintFiles([PUG_FILES]))
            .map((result) => result.filePath)
            .filter((file) => isInside(realRoot, realpathSync(file), { self: false }))

        const findings = files.flatMap((file) => checkTemplate(readFileSync(file, 'utf8'), file)
            .map((finding) => ({ file: repoFile(root, file), fixable: false, ...finding })))
        return { findings }
    },
})

/**
 * The findings of one template.
 *
 * @param {string} source - The template's text.
 * @param {string} filename - Its path, for Pug's error messages.
 * @returns {{ line: number, column: number, rule: string, message: string }[]}
 */
export function checkTemplate(source, filename) {
    let tokens
    try {
        tokens = lex(source, { filename })
        parse(tokens.map(withDefaultExtension), { filename, src: source })
    } catch (error) {
        return [syntaxFinding(error)]
    }
    return [...indentFindings(source, tokens), ...tokenFindings(tokens)]
}

/**
 * A copy of the token, with `.pug` added to an `include` or `extends` path without an
 * extension, as Pug's own compiler does before it parses; without it the parser takes
 * `include ./setup` for a raw include. The copy also keeps the parser, which consumes
 * the tokens it is given, off the array the rules read.
 */
function withDefaultExtension(token) {
    if (token.type === 'path' && path.extname(token.val) === '') {
        return { ...token, val: `${token.val}.pug` }
    }
    return { ...token }
}

function syntaxFinding(error) {
    const what = error.msg ? `${error.msg} (${error.code})` : error.message
    return {
        line: error.line ?? 1,
        column: error.column ?? 1,
        rule: PUG_RULES.syntax,
        message: `Pug cannot parse the template: ${what}: fix the template at this line`,
    }
}

/** One finding per line of Pug structure whose indentation has a tab or is no multiple of 4. */
function indentFindings(source, tokens) {
    const lines = source.split(/\r\n|\r|\n/)
    const seen = new Set()
    const findings = []
    let inText = false
    for (const token of tokens) {
        if (token.type === 'start-pipeless-text' || token.type === 'end-pipeless-text') {
            inText = token.type === 'start-pipeless-text'
            continue
        }
        const line = token.loc.start.line
        if (inText || !LINE_STARTS.has(token.type) || seen.has(line)) {
            continue
        }
        seen.add(line)
        const text = lines[line - 1] ?? ''
        const indent = /^[ \t]*/.exec(text)[0]
        if (indent === text) {
            continue
        }
        if (indent.includes('\t')) {
            findings.push({
                line,
                column: indent.indexOf('\t') + 1,
                rule: PUG_RULES.noTabs,
                message: `Indentation uses a tab: indent with ${INDENT} spaces per level`,
            })
        } else if (indent.length % INDENT !== 0) {
            findings.push({
                line,
                column: 1,
                rule: PUG_RULES.indent,
                message: `Indentation of ${indent.length} spaces is not a multiple of ${INDENT}: ` +
                    `indent each level by ${INDENT} spaces`,
            })
        }
    }
    return findings
}

/** The quote and class findings of the attribute and class tokens. */
function tokenFindings(tokens) {
    const findings = []
    for (const token of tokens) {
        const { line, column } = token.loc.start
        if (token.type === 'class') {
            findings.push(...classFindings([token.val], line, column, `.${token.val}`))
        }
        if (token.type !== 'attribute' || typeof token.val !== 'string') {
            continue
        }
        const double = DOUBLE_QUOTED.exec(token.val)
        if (double && !double[1].includes('\'')) {
            findings.push({
                line,
                column,
                rule: PUG_RULES.quotes,
                message: `Attribute "${token.name}" has the double-quoted value ${token.val}: ` +
                    'write it in single quotes, double quotes only around a value that contains a single quote',
            })
        }
        const literal = token.name === 'class' && STRING_LITERAL.exec(token.val)
        if (literal) {
            const names = literal[2].split(/\s+/).filter(Boolean)
            findings.push(...classFindings(names, line, column, `class=${token.val}`))
        }
    }
    return findings
}

function classFindings(names, line, column, written) {
    return names.filter((name) => !CLASS_NAME.test(name)).map((name) => ({
        line,
        column,
        rule: PUG_RULES.classPattern,
        message: `Expected class "${name}" (${written}) to be BEM, ${BEM_HINT}: ` +
            'rename the class (renaming a published class is a major release)',
    }))
}
