import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import lex from 'pug-lexer'
import parse from 'pug-parser'

import { PUG_RULES, pugCheck } from '../src/checks/pug.js'
import { lint } from '../src/cli.js'

const BIN = fileURLToPath(new URL('../bin/nera-stan.js', import.meta.url))
const CHECKS = [pugCheck]

/**
 * A manifest the package check passes, with the plugin tree skipped, so the bin reports only this
 * check's and ESLint's findings.
 */
const CLEAN_PACKAGE = Object.freeze({
    name: '@nera-static/plugin-consent',
    // Private, so the docs check asks for no README, CHANGELOG or LICENSE.
    private: true,
    type: 'module',
    engines: { node: '>=22.12.0' },
    'nera-stan': {
        skip: {
            'structure/plugin-tree': 'a pug fixture, not a whole plugin',
            'structure/canonical-file': 'a pug fixture without the canonical files',
            'structure/test-scripts': 'a pug fixture without tests',
        },
    },
})

let root
let elsewhere

beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'nera-stan-pug-'))
    elsewhere = mkdtempSync(path.join(tmpdir(), 'nera-stan-pug-out-'))
    pkg({ name: '@nera-static/plugin-consent' })
})

afterEach(() => {
    rmSync(root, { recursive: true, force: true })
    rmSync(elsewhere, { recursive: true, force: true })
})

function write(file, content) {
    const target = path.join(root, file)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, content)
}

function pkg(manifest) {
    write('package.json', JSON.stringify({ type: 'module', ...manifest }))
}

/** A template from its lines. */
function pug(...lines) {
    return `${lines.join('\n')}\n`
}

async function report(options = {}) {
    const { findings, fixable } = await lint(root, { checks: CHECKS, ...options })
    return { lines: findings.map(({ file, line, rule }) => `${file}:${line} ${rule}`), findings, fixable }
}

/** The report lines of one template written to `views/a.pug`. */
async function linesOf(...lines) {
    write('views/a.pug', pug(...lines))
    return (await report()).lines
}

describe('pug/syntax', () => {
    it('passes a template that parses', async () => {
        expect(await linesOf('ul.list', '    li.list__item= item')).toEqual([])
    })

    it('reports a syntax error at its line, with what to do', async () => {
        write('views/a.pug', pug('div', '    p', '  a'))
        const { lines, findings } = await report()
        expect(lines).toEqual(['views/a.pug:3 pug/syntax'])
        expect(findings[0].message).toBe(
            'Pug cannot parse the template: Inconsistent indentation. Expecting either 0 or 4 spaces/tabs. ' +
            '(PUG:INCONSISTENT_INDENTATION): fix the template at this line',
        )
    })

    it('reports an error the parser finds after the lexer let the template through', async () => {
        write('views/a.pug', pug('div', 'block'))
        const { lines, findings } = await report()
        expect(lines).toEqual(['views/a.pug:2 pug/syntax'])
        expect(findings[0].message).toContain('(PUG:BLOCK_OUTISDE_MIXIN)')
    })

    it('finds no error in an include or extends of a file that is not there', async () => {
        expect(await linesOf(
            'extends /layouts/missing',
            'block content',
            '    include ../partials/missing',
            '    include /vendor/plugin-consent/index',
        )).toEqual([])
    })

    it('takes an include without an extension for a Pug file, as Pug does', async () => {
        expect(await linesOf('ul', '    include ./setup', '        li.list__item')).toEqual([])
        expect(await linesOf('ul', '    include ./setup.txt', '        li.list__item')).toEqual([
            'views/a.pug:3 pug/syntax',
        ])
    })

    it('checks the other files when one does not parse', async () => {
        write('views/a.pug', pug('div', '    p.Bad', '  a'))
        write('views/b.pug', pug('p.Bad'))
        expect((await report()).lines).toEqual(['views/a.pug:3 pug/syntax', 'views/b.pug:1 pug/class-pattern'])
    })
})

describe('pug/indent and pug/no-tabs', () => {
    it('passes indentation by 4 spaces', async () => {
        expect(await linesOf('div', '    p', '        a', '    p', 'footer')).toEqual([])
    })

    it('reports every line indented by a width that is no multiple of 4', async () => {
        write('views/a.pug', pug('div', '  p', '  p', '      a'))
        const { lines, findings } = await report()
        expect(lines).toEqual(['views/a.pug:2 pug/indent', 'views/a.pug:3 pug/indent', 'views/a.pug:4 pug/indent'])
        expect(findings[0].message).toBe(
            'Indentation of 2 spaces is not a multiple of 4: indent each level by 4 spaces',
        )
    })

    it('reports a tab in the indentation', async () => {
        write('views/a.pug', pug('div', '\tp', '\t\ta'))
        const { lines, findings } = await report()
        expect(lines).toEqual(['views/a.pug:2 pug/no-tabs', 'views/a.pug:3 pug/no-tabs'])
        expect(findings[0].message).toBe('Indentation uses a tab: indent with 4 spaces per level')
    })

    it('leaves the lines of text blocks, comments and pipe text alone', async () => {
        expect(await linesOf(
            'div',
            '    p.',
            '      two spaces of text',
            '      \tand a tab',
            '    script.',
            '      var a = "b"',
            '    style.',
            '      .Box { color: red; }',
            '    //- a comment',
            '      indented by 2',
            '    | pipe text "x" .Bad',
        )).toEqual([])
    })

    it('leaves the continuation lines of an attribute list alone', async () => {
        expect(await linesOf('a(', '  href=\'x\'', '      title=\'y\'', ')')).toEqual([])
    })

    it('leaves blank lines with spaces alone', async () => {
        expect(await linesOf('div', '  ', '    p')).toEqual([])
    })
})

describe('pug/quotes', () => {
    it('passes single quotes, double quotes around a single quote, and expressions', async () => {
        expect(await linesOf(
            'a(href=\'/x\' title="it\'s" data-n=count data-s=`t${n}` data-o={ a: "b" } download)',
            '+card("mixin arguments are code", 2)',
        )).toEqual([])
    })

    it('reports a double-quoted attribute value, with what to do', async () => {
        write('views/a.pug', pug('a(href="/x")'))
        const { lines, findings } = await report()
        expect(lines).toEqual(['views/a.pug:1 pug/quotes'])
        expect(findings[0].message).toBe(
            'Attribute "href" has the double-quoted value "/x": write it in single quotes, ' +
            'double quotes only around a value that contains a single quote',
        )
    })

    it('reports each attribute at its own line of a multi-line list', async () => {
        expect(await linesOf('a(', '    href=\'x\'', '    title="y"', ')')).toEqual(['views/a.pug:3 pug/quotes'])
    })
})

describe('pug/class-pattern', () => {
    it('passes BEM class literals, static class values and the classes highlight.js writes', async () => {
        expect(await linesOf(
            'div.tag-cloud.tag-cloud--wide',
            '    a.tag-cloud__item(class=\'tag-cloud__item--active is-x\')',
            '    span.hljs-built_in',
        )).toEqual([])
    })

    it('reports a class literal that is not BEM, with what to do', async () => {
        write('views/a.pug', pug('div.tagCloud'))
        const { lines, findings } = await report()
        expect(lines).toEqual(['views/a.pug:1 pug/class-pattern'])
        expect(findings[0].message).toBe(
            'Expected class "tagCloud" (.tagCloud) to be BEM, block__element--modifier in lower case, ' +
            'words joined by "-" (e.g. "tag-cloud__item--active"): rename the class ' +
            '(renaming a published class is a major release)',
        )
    })

    it('reports each class of a static class value that is not BEM', async () => {
        expect(await linesOf('div(class=\'ok tag__item__link Bad\')')).toEqual([
            'views/a.pug:1 pug/class-pattern',
            'views/a.pug:1 pug/class-pattern',
        ])
    })

    it('reports a class in tag interpolation, which is markup', async () => {
        expect(await linesOf('p', '    | see #[span.Bad x]')).toEqual(['views/a.pug:2 pug/class-pattern'])
    })

    it('leaves dynamic class expressions and &attributes alone', async () => {
        expect(await linesOf(
            'div(class=cls)',
            'div(class=[\'Bad\', cls])',
            'div(class={ Bad: on })',
            'div&attributes(attributes)',
            'div&attributes({ class: \'Bad\' })',
        )).toEqual([])
    })
})

describe('files and settings', () => {
    it('checks no file under the ignores of .gitignore, nera-stan.ignores and the always-ignored folders', async () => {
        pkg({ name: '@nera-static/plugin-consent', 'nera-stan': { ignores: ['demo/'] } })
        write('.gitignore', 'design/\n')
        const broken = pug('p.Bad')
        for (const file of ['design/a.pug', 'demo/a.pug', 'public/a.pug', 'node_modules/x/a.pug', 'dist/a.pug']) {
            write(file, broken)
        }
        write('views/a.pug', broken)
        expect((await report()).lines).toEqual(['views/a.pug:1 pug/class-pattern'])
    })

    it('neither reports nor follows a symlink out of the repo', async () => {
        writeFileSync(path.join(elsewhere, 'outside.pug'), pug('p.Bad'))
        symlinkSync(path.join(elsewhere, 'outside.pug'), path.join(root, 'linked.pug'))
        expect((await report()).lines).toEqual([])
    })

    it('drops a rule under nera-stan.skip and refuses an unknown pug/ rule id', async () => {
        write('views/a.pug', pug('p.Bad(title="x")'))
        pkg({ name: '@nera-static/plugin-consent', 'nera-stan': { skip: { 'pug/quotes': 'a fixture' } } })
        expect((await report()).lines).toEqual(['views/a.pug:1 pug/class-pattern'])

        pkg({ name: '@nera-static/plugin-consent', 'nera-stan': { skip: { 'pug/no-such-rule': 'a fixture' } } })
        await expect(lint(root, { checks: CHECKS })).rejects.toThrow(
            /"nera-stan\.skip" names rule ids no check reports, "pug\/no-such-rule"/,
        )
    })

    it('lists every rule it can report, with the pug/ prefix', () => {
        expect(pugCheck.rules()).toEqual(Object.values(PUG_RULES))
        expect(pugCheck.rules()).toEqual(['pug/syntax', 'pug/indent', 'pug/no-tabs', 'pug/quotes', 'pug/class-pattern'])
    })
})

/** A template's AST without the positions of its nodes, which re-indenting moves. */
function tree(source) {
    const ast = parse(lex(source), { src: source })
    const positions = ['line', 'column', 'filename']
    return JSON.parse(JSON.stringify(ast, (key, value) => (positions.includes(key) ? undefined : value)))
}

/** Write a template to `views/a.pug`, run `--fix`, and return the report and the file's new text. */
async function fixed(source) {
    write('views/a.pug', source)
    const result = await report({ fix: true })
    return { ...result, text: readFileSync(path.join(root, 'views/a.pug'), 'utf8') }
}

describe('--fix re-indents a 2-space file', () => {
    it('doubles every level and leaves no finding', async () => {
        const source = pug('div', '  ul.list', '    li.list__item', '      a(href=\'/\') home', '  footer', '    | pipe text')
        write('views/a.pug', source)
        expect((await report()).fixable).toBe(3)

        const { lines, fixable, text } = await fixed(source)
        expect(text).toBe(pug('div', '    ul.list', '        li.list__item', '            a(href=\'/\') home',
            '    footer', '        | pipe text'))
        expect(lines).toEqual([])
        expect(fixable).toBe(0)
        expect(tree(text)).toEqual(tree(source))
    })

    it('names --fix in the message of a finding it removes', async () => {
        write('views/a.pug', pug('div', '  p'))
        expect((await report()).findings[0].message).toBe('Indentation of 2 spaces is not a multiple of 4: ' +
            'indent each level by 4 spaces, or run nera-stan --fix to re-indent this 2-space file')
    })

    it('keeps the whitespace inside text blocks, filters, comments and code blocks', async () => {
        const source = pug(
            'div',
            '  pre.',
            '    line one',
            '',
            '        indented by 4 more',
            '      \tand a tab',
            '  script.',
            '    if (a) {',
            '      b("x")',
            '    }',
            '  :verbatim',
            '      two levels',
            '  //',
            '    a comment',
            '  -',
            '    const x = 1',
            '  p= x',
        )
        const { lines, text } = await fixed(source)
        expect(text).toBe(pug(
            'div',
            '    pre.',
            '        line one',
            '',
            '            indented by 4 more',
            '          \tand a tab',
            '    script.',
            '        if (a) {',
            '          b("x")',
            '        }',
            '    :verbatim',
            '            two levels',
            '    //',
            '        a comment',
            '    -',
            '        const x = 1',
            '    p= x',
        ))
        expect(lines).toEqual([])
        expect(tree(text)).toEqual(tree(source))
    })

    it('moves the continuation lines of an attribute list with their tag and keeps line breaks', async () => {
        const source = ['div', '  a(', '    href=\'x\'', '  ) link', '  p', ''].join('\r\n')
        const { lines, text } = await fixed(source)
        expect(text).toBe(['div', '    a(', '      href=\'x\'', '    ) link', '    p', ''].join('\r\n'))
        expect(lines).toEqual([])
        expect(tree(text)).toEqual(tree(source))
    })

    it('leaves a file alone whose levels are not 2 spaces each, or that has a tab', async () => {
        const files = {
            'views/odd.pug': pug('div', '   p'),
            'views/mixed.pug': pug('div', '    p', '      a'),
            'views/tabs.pug': pug('div', '\tp', '\t\ta'),
        }
        for (const [file, source] of Object.entries(files)) {
            write(file, source)
        }
        const { lines, fixable } = await report({ fix: true })
        for (const [file, source] of Object.entries(files)) {
            expect(readFileSync(path.join(root, file), 'utf8')).toBe(source)
        }
        expect(lines).toEqual([
            'views/mixed.pug:3 pug/indent',
            'views/odd.pug:2 pug/indent',
            'views/tabs.pug:2 pug/no-tabs',
            'views/tabs.pug:3 pug/no-tabs',
        ])
        expect(fixable).toBe(0)
    })

    it('leaves a file alone when re-indenting would change what it renders', async () => {
        const source = pug('div', '  a(title=`one', '  two`) x')
        const { lines, fixable, text } = await fixed(source)
        expect(text).toBe(source)
        expect(lines).toEqual(['views/a.pug:2 pug/indent'])
        expect(fixable).toBe(0)
    })

    it('fixes nothing else and nothing of a template that does not parse', async () => {
        const { lines, text } = await fixed(pug('div', '  p(title="x")'))
        expect(text).toBe(pug('div', '    p(title="x")'))
        expect(lines).toEqual(['views/a.pug:2 pug/quotes'])

        const broken = pug('div', '  p', ' a')
        expect((await fixed(broken)).text).toBe(broken)
    })

    it('writes no file under a symlink out of the repo', async () => {
        const source = pug('div', '  p')
        writeFileSync(path.join(elsewhere, 'outside.pug'), source)
        mkdirSync(path.join(root, 'views'))
        symlinkSync(path.join(elsewhere, 'outside.pug'), path.join(root, 'views/linked.pug'))
        expect((await report({ fix: true })).lines).toEqual([])
        expect(readFileSync(path.join(elsewhere, 'outside.pug'), 'utf8')).toBe(source)
    })

    it('re-indents nothing with pug/indent under nera-stan.skip', async () => {
        pkg({ name: '@nera-static/plugin-consent', 'nera-stan': { skip: { 'pug/indent': 'a fixture' } } })
        const source = pug('div', '  p')
        const { lines, text } = await fixed(source)
        expect(text).toBe(source)
        expect(lines).toEqual([])
    })
})

describe('the bin', () => {
    // A spawned bin loads ESLint and stylelint; under a parallel test run that can take seconds.
    it('reports Pug findings next to the code findings', { timeout: 20_000 }, () => {
        write('package.json', JSON.stringify(CLEAN_PACKAGE))
        write('index.js', 'export const twice = [1].map(x => x * 2)\n')
        write('views/a.pug', pug('p.Bad'))
        const { stdout, status } = spawnSync(process.execPath, [BIN, root], { cwd: elsewhere, encoding: 'utf8' })
        expect(stdout.split('\n').filter(Boolean).map((line) => line.split(' ').slice(0, 2).join(' '))).toEqual([
            'index.js:1 @stylistic/arrow-parens',
            'views/a.pug:1 pug/class-pattern',
        ])
        expect(status).toBe(1)
    })
})
