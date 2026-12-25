import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import stylelint from 'stylelint'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { isBemClass } from '../src/bem.js'
import { CSS_PARSE_ERROR, cssCheck } from '../src/checks/css.js'
import { lint } from '../src/cli.js'
import { TASTE_RULES, createStylelintConfig, customPropertyPrefixes } from '../src/stylelint/config.js'
import editorConfig from '../src/stylelint/index.js'

const BIN = fileURLToPath(new URL('../bin/nera-stan.js', import.meta.url))
const CHECKS = [cssCheck]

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
            'structure/plugin-tree': 'a css fixture, not a whole plugin',
            'structure/canonical-file': 'a css fixture without the canonical files',
            'structure/test-scripts': 'a css fixture without tests',
        },
    },
})

let root
let elsewhere

beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'nera-stan-css-'))
    elsewhere = mkdtempSync(path.join(tmpdir(), 'nera-stan-css-out-'))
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

function read(file) {
    return readFileSync(path.join(root, file), 'utf8')
}

function pkg(manifest) {
    write('package.json', JSON.stringify({ type: 'module', ...manifest }))
}

/** One rule: the CSS file's text as `<selector> {\n    <declaration>\n}\n`. */
function css(selector, declaration = 'color: red;') {
    return `${selector} {\n    ${declaration}\n}\n`
}

async function report(options = {}) {
    const { findings, fixable } = await lint(root, { checks: CHECKS, ...options })
    return { lines: findings.map(({ file, line, rule }) => `${file}:${line} ${rule}`), findings, fixable }
}

describe('the BEM class pattern', () => {
    it.each(['tag-cloud', 'tag-cloud__item', 'tag-cloud__item--active', 'nera-code__bar', 'a', 'x--y-z'])(
        'accepts %s',
        (name) => expect(isBemClass(name)).toBe(true),
    )

    it.each(['tagCloud', 'Tag', 'a__b__c', 'a--b--c', 'a_b', '1a', 'a-', 'a__'])(
        'rejects %s',
        (name) => expect(isBemClass(name)).toBe(false),
    )

    it('passes BEM classes and the classes highlight.js writes', async () => {
        write('assets/a.css', [
            css('.tag-cloud__item--active'),
            css('.hljs-built_in'),
            css('.hljs-title.class_'),
            css('.hljs-title.function_'),
            css('.hljs-variable.language_'),
            css('.inherited__'),
        ].join('\n'))
        expect((await report()).lines).toEqual([])
    })

    it('reports a class that is not BEM, with what to do', async () => {
        write('assets/a.css', `${css('.tagCloud')}\n${css('.tag__item__link')}`)
        const { findings } = await report()
        expect(findings.map(({ file, line, rule }) => `${file}:${line} ${rule}`)).toEqual([
            'assets/a.css:1 css/selector-class-pattern',
            'assets/a.css:5 css/selector-class-pattern',
        ])
        expect(findings[0].message).toBe(
            'Expected class ".tagCloud" to be BEM, block__element--modifier in lower case, words joined by "-" ' +
            '(e.g. "tag-cloud__item--active"): rename the class (renaming a published class is a major release)',
        )
    })
})

describe('the custom-property prefixes', () => {
    it.each([
        [{ name: '@nera-static/theme-stack' }, ['theme', 'stack', 'nera']],
        [{ name: '@nera-static/theme-blog', nera: { generator: '^4.0.0' } }, ['theme', 'blog', 'nera']],
        [{ name: 'my-site-theme', nera: { generator: '^4.0.0' } }, ['theme', 'my-site-theme', 'nera']],
        [{ name: '@nera-static/plugin-consent' }, ['theme', 'nera-consent']],
        [{ name: '@nera-static/plugin-code-blocks' }, ['theme', 'nera-code-blocks']],
        [{ name: '@nera-static/stan' }, null],
        [{ name: '@nera-static/starter-blog', nera: { starter: {} } }, null],
        [{ name: 'my-site', dependencies: { '@nera-static/nera': '^1.0.0' } }, null],
    ])('derives the prefixes of %j', (manifest, prefixes) => {
        expect(customPropertyPrefixes(manifest)).toEqual(prefixes)
    })

    it('lets a theme declare and read its own, the --theme-* and any plugin\'s properties', async () => {
        pkg({ name: '@nera-static/theme-stack' })
        write('assets/css/theme.css', css(':root', [
            '--stack-ink: var(--theme-color-text, #111);',
            '    --nera-code-bg: var(--stack-ink);',
        ].join('\n')))
        expect((await report()).lines).toEqual([])
    })

    it('reports an unprefixed property in a theme, declared or read', async () => {
        pkg({ name: '@nera-static/theme-stack' })
        write('assets/css/theme.css', `${css(':root', '--ink: #111;')}\n${css('.post', 'color: var(--ink);')}`)
        const { findings } = await report()
        expect(findings.map(({ file, line, rule }) => `${file}:${line} ${rule}`)).toEqual([
            'assets/css/theme.css:2 css/custom-property-pattern',
            'assets/css/theme.css:6 css/custom-property-pattern',
        ])
        expect(findings[0].message).toBe(
            'Expected custom property "--ink" to start with "--theme-*" or "--stack-*" or "--nera-*", lower case, ' +
            'words joined by "-": rename it, or move a value meant for sites into "--theme-*"',
        )
    })

    it('lets a plugin use its own --nera-<name>-* and the --theme-* properties only', async () => {
        write('assets/consent.css', [
            css(':root', '--nera-consent-bg: var(--theme-color-surface, #fff);'),
            css('.nera-consent', 'color: var(--nera-code-ink);'),
            css('.nera-consent__button', 'color: var(--accent);'),
        ].join('\n'))
        expect((await report()).lines).toEqual([
            'assets/consent.css:6 css/custom-property-pattern',
            'assets/consent.css:10 css/custom-property-pattern',
        ])
    })

    it('leaves custom properties of other repo kinds alone', async () => {
        pkg({ name: 'my-site', dependencies: { '@nera-static/nera': '^1.0.0' } })
        write('theme/assets/css/main.css', css(':root', '--space: 1rem;'))
        expect((await report()).lines).toEqual([])
    })
})

describe('the shipped rule set', () => {
    it('switches the taste rules off', async () => {
        write('assets/a.css', css('.box', 'color: rgba(0, 0, 0, 0.5);'))
        const config = createStylelintConfig({ pkg: { name: '@nera-static/plugin-consent' } })
        expect(TASTE_RULES.every((rule) => config.rules[rule] === null)).toBe(true)
        expect((await report()).lines).toEqual([])
    })

    // stylelint reports a rule it does not know in every CSS file, even when the config sets it to `null`.
    it('names only taste rules the installed stylelint knows', () => {
        const known = Object.keys(stylelint.rules)
        expect(TASTE_RULES.filter((rule) => !known.includes(rule))).toEqual([])
    })

    it.each([
        ['at-charset-rule-no-invalid', `${css('.box')}\n@charset "utf-8";\n`, 5],
        ['selector-no-deprecated', css('.box::shadow'), 1],
        ['selector-no-invalid', css('.box::before .box__item'), 1],
        ['selector-no-unmatchable', css('.box:is(::before)'), 1],
        ['value-no-invalid', css('.box', 'width: 10px);'), 2],
    ])('reports %s', async (rule, content, line) => {
        write('assets/a.css', content)
        expect((await report()).lines).toEqual([`assets/a.css:${line} css/${rule}`])
    })

    it('passes the valid forms of what those five rules report', async () => {
        write('assets/a.css', [
            '@charset "utf-8";\n',
            css('.box:not(.box--open)::before', "content: '';"),
            css('.box:has(> .box__item)', 'width: calc(100% - 10px);'),
        ].join('\n'))
        expect((await report()).lines).toEqual([])
    })

    it('reports 2-space indentation and double quotes as fixable', async () => {
        write('assets/a.css', '.box {\n  content: "x";\n}\n')
        const result = await report()
        expect(result.lines).toEqual([
            'assets/a.css:2 css/@stylistic/indentation',
            'assets/a.css:2 css/@stylistic/string-quotes',
        ])
        expect(result.findings[0].message).toBe('Expected indentation of 4 spaces')
        expect(result.fixable).toBe(2)
    })

    it('reports a parse error', async () => {
        write('assets/a.css', '.box {\n    color: red;\n')
        expect((await report()).lines).toEqual([`assets/a.css:1 ${CSS_PARSE_ERROR}`])
    })

    it('reports a stylelint-disable comment without a reason, and one that disables nothing', async () => {
        write('assets/a.css', [
            '/* stylelint-disable-next-line selector-class-pattern */\n',
            css('.Box'),
            '/* stylelint-disable-next-line color-hex-length -- a fixture */\n',
            css('.tile'),
        ].join(''))
        expect((await report()).lines).toEqual([
            'assets/a.css:1 css/descriptionless-disable',
            'assets/a.css:5 css/needless-disable',
        ])
    })

    it('lists every rule it can report, with the css/ prefix', async () => {
        const rules = await cssCheck.rules({ root, pkg: { name: '@nera-static/plugin-consent' } })
        expect(rules).toEqual(expect.arrayContaining([
            'css/selector-class-pattern',
            'css/custom-property-pattern',
            'css/@stylistic/indentation',
            'css/color-hex-length',
            CSS_PARSE_ERROR,
            'css/needless-disable',
            'css/descriptionless-disable',
        ]))
        expect(rules.every((rule) => rule.startsWith('css/'))).toBe(true)
    })

    it('exports the config of the repo it is loaded in, for editors', () => {
        expect(editorConfig.rules['selector-class-pattern']).toBeDefined()
        expect(editorConfig.rules['no-descending-specificity']).toBeNull()
    })
})

describe('files and settings', () => {
    it('checks no file under the ignores of .gitignore, nera-stan.ignores and the always-ignored folders', async () => {
        pkg({ name: '@nera-static/plugin-consent', 'nera-stan': { ignores: ['demo/'] } })
        write('.gitignore', 'design/\n')
        const broken = '.Bad {\n  color: red;\n}\n'
        for (const file of ['design/a.css', 'demo/a.css', 'public/a.css', 'node_modules/x/a.css', 'dist/a.css']) {
            write(file, broken)
        }
        write('assets/a.css', broken)
        expect((await report()).lines).toEqual([
            'assets/a.css:1 css/selector-class-pattern',
            'assets/a.css:2 css/@stylistic/indentation',
        ])
    })

    it('never walks into an ignored folder, so a symlink loop there ends no run', async () => {
        write('.gitignore', '/vendor\n')
        // Like a Composer path repository: vendor/ links out of the repo, to a folder that links back to
        // itself. The long name makes the path too long before the kernel counts too many symlinks.
        const deep = path.join(elsewhere, 'a'.repeat(100))
        mkdirSync(deep)
        symlinkSync(elsewhere, path.join(deep, 'vendor'))
        mkdirSync(path.join(root, 'vendor'))
        symlinkSync(elsewhere, path.join(root, 'vendor', 'package'))
        write('assets/a.css', css('.Bad'))
        expect((await report()).lines).toEqual(['assets/a.css:1 css/selector-class-pattern'])
    })

    it('reads neither the repo\'s stylelint config nor its .stylelintignore', async () => {
        write('.stylelintrc.json', JSON.stringify({ rules: { 'selector-class-pattern': null } }))
        write('stylelint.config.js', 'export default { rules: { \'selector-class-pattern\': null } }\n')
        write('.stylelintignore', 'assets/\n')
        write('assets/a.css', css('.Bad'))
        expect((await report()).lines).toEqual(['assets/a.css:1 css/selector-class-pattern'])
    })

    it('neither reports nor fixes a rule under nera-stan.skip', async () => {
        pkg({ name: '@nera-static/plugin-consent', 'nera-stan': { skip: { 'css/color-hex-length': 'a fixture' } } })
        write('assets/a.css', css('.box', 'color: #ffffff;'))
        expect((await report({ fix: true })).lines).toEqual([])
        expect(read('assets/a.css')).toBe(css('.box', 'color: #ffffff;'))
    })

    it('switches the disable-comment reports off through nera-stan.skip', async () => {
        pkg({
            name: '@nera-static/plugin-consent',
            'nera-stan': { skip: { 'css/needless-disable': 'a fixture', 'css/descriptionless-disable': 'a fixture' } },
        })
        write('assets/a.css', `/* stylelint-disable-next-line color-hex-length */\n${css('.box')}`)
        expect((await report()).lines).toEqual([])
    })

    it('refuses a css/ rule id under nera-stan.skip that no check reports', async () => {
        pkg({ name: '@nera-static/plugin-consent', 'nera-stan': { skip: { 'css/no-such-rule': 'a fixture' } } })
        await expect(lint(root, { checks: CHECKS })).rejects.toThrow(
            /"nera-stan\.skip" names rule ids no check reports, "css\/no-such-rule"/,
        )
    })
})

describe('--fix', () => {
    it('applies stylelint\'s fixes and reports what is left', async () => {
        write('assets/a.css', '.Box {\n  color: #FFFFFF;\n  content: "x";\n}\n')
        const result = await report({ fix: true })
        expect(read('assets/a.css')).toBe(".Box {\n    color: #FFF;\n    content: 'x';\n}\n")
        expect(result.lines).toEqual(['assets/a.css:1 css/selector-class-pattern'])
        expect(result.fixable).toBe(0)
    })

    it('leaves files untouched without --fix', async () => {
        write('assets/a.css', '.box {\n  color: red;\n}\n')
        await report()
        expect(read('assets/a.css')).toBe('.box {\n  color: red;\n}\n')
    })

    it('never writes or reports a file that a symlink points to outside the repo', async () => {
        const unfixed = '.box {\n  color: red;\n}\n'
        writeFileSync(path.join(elsewhere, 'outside.css'), unfixed)
        symlinkSync(path.join(elsewhere, 'outside.css'), path.join(root, 'linked.css'))
        write('assets/a.css', unfixed)

        const result = await report({ fix: true })

        expect(readFileSync(path.join(elsewhere, 'outside.css'), 'utf8')).toBe(unfixed)
        expect(read('assets/a.css')).toBe(css('.box'))
        expect(result.lines).toEqual([])
    })
})

describe('the bin', () => {
    // A spawned bin loads ESLint and stylelint; under a parallel test run that can take seconds.
    it('reports CSS findings next to the code findings', { timeout: 20_000 }, () => {
        write('package.json', JSON.stringify(CLEAN_PACKAGE))
        write('index.js', 'export const twice = [1].map(x => x * 2)\n')
        write('assets/a.css', css('.Box'))
        const { stdout, status } = spawnSync(process.execPath, [BIN, root], { cwd: elsewhere, encoding: 'utf8' })
        expect(stdout.split('\n').filter(Boolean).map((line) => line.split(' ').slice(0, 2).join(' '))).toEqual([
            'assets/a.css:1 css/selector-class-pattern',
            'index.js:1 @stylistic/arrow-parens',
        ])
        expect(status).toBe(1)
    })
})
