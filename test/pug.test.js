import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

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
    type: 'module',
    engines: { node: '>=22.12.0' },
    // Private, so the docs check asks for no README, CHANGELOG or LICENSE.
    private: true,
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

    it('fixes nothing', async () => {
        write('views/a.pug', pug('div', '  p(title="x")'))
        const { lines, fixable } = await report({ fix: true })
        expect(readFileSync(path.join(root, 'views/a.pug'), 'utf8')).toBe(pug('div', '  p(title="x")'))
        expect(lines).toEqual(['views/a.pug:2 pug/indent', 'views/a.pug:2 pug/quotes'])
        expect(fixable).toBe(0)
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
