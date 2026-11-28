import { readFileSync } from 'node:fs'
import path from 'node:path'

import lex from 'pug-lexer'
import parse from 'pug-parser'

import { BEM_HINT, CLASS_NAME } from '../bem.js'
import { listFiles } from '../eslint/files.js'
import { OUTSIDE_REPO, repoFile, writeInside } from '../repo-files.js'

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

/** The level width of the files `--fix` re-indents. */
const HALF_INDENT = INDENT / 2

/** What `--fix` adds to the message of a `pug/indent` finding it removes. */
const FIX_HINT = `, or run nera-stan --fix to re-indent this ${HALF_INDENT}-space file`

/** The AST keys that only say where a node stands, which re-indenting changes. */
const POSITION_KEYS = new Set(['line', 'column', 'filename'])

/** Line breaks, kept by `split` so that re-indenting leaves them as they are. */
const LINE_BREAK = /(\r\n|\r|\n)/

/** Tokens that start a line of Pug structure; the lines of a text block get none of them. */
const LINE_STARTS = new Set(['indent', 'outdent', 'newline'])

/** An attribute value that is one double-quoted string literal and nothing else. */
const DOUBLE_QUOTED = /^"((?:[^"\\]|\\.)*)"$/

/** An attribute value that is one quoted string literal and nothing else. */
const STRING_LITERAL = /^(['"])((?:(?!\1)[^\\]|\\.)*)\1$/

/**
 * The Pug check (D6): every template is lexed and parsed, never linked, so an `include`
 * or `extends` of a file that only a site's theme or vendor layer provides is no finding.
 * On the tokens: indentation a multiple of 4 and without tabs, attribute values in single
 * quotes, class literals BEM. Text blocks (`p.`, `script.`, `style.`, comments), pipe text,
 * dynamic attributes (`class=cls`) and `&attributes` produce no token these rules read.
 * A file that does not parse gets only its `pug/syntax` finding; the other files are still
 * checked. A file whose real path lies outside the repo is not reported. `--fix` re-indents
 * only a file indented by 2 spaces per level (D7, amended), see `reindented`.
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
     * Check the repo's Pug templates; with `fix`, re-indent the 2-space ones. With
     * `pug/indent` under `nera-stan.skip`, nothing is re-indented.
     *
     * @param {{ root: string, settings: object, fix?: boolean }} context
     * @returns {Promise<{ findings: { file: string, line: number, column: number, rule: string,
     *     message: string, fixable: boolean }[] }>}
     */
    async run({ root, settings, fix = false }) {
        const files = await listFiles({ root, settings }, PUG_FILES)
        const write = fix && !Object.hasOwn(settings.skip, PUG_RULES.indent)
        const findings = files.flatMap((file) => templateFindings(root, file, write)
            .map((finding) => ({ file: repoFile(root, file), fixable: false, ...finding })))
        return { findings }
    },
})

/**
 * The findings of one template file, after re-indenting it when `write` is set and the fix
 * applies. Without `write`, the `pug/indent` findings of a file the fix applies to are fixable.
 */
function templateFindings(root, file, write) {
    const { findings, fixed } = inspect(readFileSync(file, 'utf8'), file)
    if (fixed === null) {
        return findings
    }
    const isIndent = (finding) => finding.rule === PUG_RULES.indent
    if (!write) {
        return findings.map((finding) => isIndent(finding)
            ? { ...finding, fixable: true, message: `${finding.message}${FIX_HINT}` }
            : finding)
    }
    if (!writeInside(root, repoFile(root, file), fixed)) {
        return findings.map((finding) => isIndent(finding)
            ? { ...finding, message: `${finding.message}, but ${OUTSIDE_REPO}` }
            : finding)
    }
    return checkTemplate(fixed, file)
}

/**
 * The findings of one template.
 *
 * @param {string} source - The template's text.
 * @param {string} filename - Its path, for Pug's error messages.
 * @returns {{ line: number, column: number, rule: string, message: string }[]}
 */
export function checkTemplate(source, filename) {
    return inspect(source, filename).findings
}

/**
 * The findings of one template, and its re-indented text when it has a `pug/indent`
 * finding the fix removes, else `null`.
 */
function inspect(source, filename) {
    let parsed
    try {
        parsed = parseTemplate(source, filename)
    } catch (error) {
        return { findings: [syntaxFinding(error)], fixed: null }
    }
    const findings = [...indentFindings(source, parsed.tokens), ...tokenFindings(parsed.tokens)]
    const fixed = findings.some((finding) => finding.rule === PUG_RULES.indent)
        ? reindented(source, parsed, filename)
        : null
    return { findings, fixed }
}

/** The template's tokens and its AST; throws Pug's error when it does not lex or parse. */
function parseTemplate(source, filename) {
    const tokens = lex(source, { filename })
    const ast = parse(tokens.map(withDefaultExtension), { filename, src: source })
    return { tokens, ast }
}

/**
 * The template re-indented from 2 to 4 spaces per level, or `null` when the fix does not
 * apply. It applies when every line of Pug structure is indented with spaces only and every
 * nested level lies exactly 2 spaces deeper than its parent. A structure line's indentation
 * doubles; a continuation line of an attribute list moves with its structure line; the lines
 * of a text block (`p.`, `script.`, a filter, a `//` comment, a `-` code block) move by the
 * block's own indentation, so the block's base doubles like a code line and the whitespace
 * inside it stays as it was. A fix whose result does not parse to the same tree as the
 * template, positions aside, is no fix: the result is `null`.
 *
 * @param {string} source - The template's text.
 * @param {{ tokens: object[], ast: object }} parsed - From `parseTemplate(source)`.
 * @param {string} filename - Its path, for Pug's error messages.
 * @returns {string | null}
 */
function reindented(source, { tokens, ast }, filename) {
    const parts = source.split(LINE_BREAK)
    const lines = lineTexts(parts)
    const { starts, blocks } = lineRoles(tokens)
    if (!isHalfIndented(lines, starts)) {
        return null
    }

    const shifts = new Map()
    let shift = 0
    for (const [index, text] of lines.entries()) {
        const line = index + 1
        if (starts.has(line) && text.trim() !== '') {
            shift = leadingWhitespace(text).length
        }
        shifts.set(line, shift)
    }
    for (const block of blocks) {
        const base = Math.min(...block.filter((line) => lines[line - 1].trim() !== '')
            .map((line) => /^ */.exec(lines[line - 1])[0].length))
        block.forEach((line) => shifts.set(line, Number.isFinite(base) ? base : 0))
    }

    const textLines = new Set(blocks.flat())
    const text = parts.map((part, index) => {
        const line = index / 2 + 1
        const isBlankCode = part.trim() === '' && !textLines.has(line)
        return index % 2 === 1 || part === '' || isBlankCode ? part : ' '.repeat(shifts.get(line)) + part
    }).join('')
    try {
        return sameTree(parseTemplate(text, filename).ast, ast) ? text : null
    } catch {
        return null
    }
}

/**
 * The lines that start a line of Pug structure, and the lines of each text block.
 *
 * @returns {{ starts: Set<number>, blocks: number[][] }}
 */
function lineRoles(tokens) {
    const starts = new Set()
    const blocks = []
    let block = null
    for (const token of tokens) {
        const line = token.loc.start.line
        if (token.type === 'start-pipeless-text') {
            block = []
        } else if (token.type === 'end-pipeless-text') {
            blocks.push(block)
            block = null
        } else if (block !== null) {
            if (token.type === 'text') {
                block.push(line)
            }
        } else if (LINE_STARTS.has(token.type)) {
            starts.add(line)
        }
    }
    return { starts, blocks }
}

/** Whether every structure line is indented with spaces, each level 2 deeper than its parent. */
function isHalfIndented(lines, starts) {
    const levels = [0]
    for (const line of [...starts].sort((a, b) => a - b)) {
        const text = lines[line - 1] ?? ''
        const indent = leadingWhitespace(text)
        if (indent === text) {
            continue
        }
        if (indent.includes('\t')) {
            return false
        }
        while (levels.at(-1) > indent.length) {
            levels.pop()
        }
        if (indent.length > levels.at(-1)) {
            if (indent.length - levels.at(-1) !== HALF_INDENT) {
                return false
            }
            levels.push(indent.length)
        }
    }
    return true
}

/** The lines of a source split by `LINE_BREAK`, without the line breaks between them. */
function lineTexts(parts) {
    return parts.filter((_, index) => index % 2 === 0)
}

/** The spaces and tabs a line starts with. */
function leadingWhitespace(text) {
    return /^[ \t]*/.exec(text)[0]
}

/** Whether two Pug ASTs are the same tree, ignoring where their nodes stand. */
function sameTree(a, b) {
    const withoutPositions = (key, value) => (POSITION_KEYS.has(key) ? undefined : value)
    return JSON.stringify(a, withoutPositions) === JSON.stringify(b, withoutPositions)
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
    const lines = lineTexts(source.split(LINE_BREAK))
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
        const indent = leadingWhitespace(text)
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
