import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { DOCS_RULES, docsCheck } from '../src/checks/docs.js'
import { CHECKS, lint } from '../src/cli.js'

const REPOSITORY = { type: 'git', url: 'git+https://github.com/seebaermichi/nera-plugin-sitemap.git' }
const TEST_BADGE = '[![Test](https://github.com/seebaermichi/nera-plugin-sitemap/actions/workflows/test.yml/badge.svg)]' +
    '(https://github.com/seebaermichi/nera-plugin-sitemap/actions/workflows/test.yml)'
const NPM_BADGE = '[![npm version](https://img.shields.io/npm/v/@nera-static/plugin-sitemap)]' +
    '(https://www.npmjs.com/package/@nera-static/plugin-sitemap)'

/** A README head: the title, a blank line, both badges, a blank line and the intro (lines 1 to 6). */
const HEAD = `# @nera-static/plugin-sitemap\n\n${TEST_BADGE}\n${NPM_BADGE}\n\nA plugin.\n`

/** The H2s of a plugin README without views/, one feature section, a fenced fake heading. */
const PLUGIN_SECTIONS = [
    '✨ Features',
    '🚀 Installation\n\n```md\n## Not a heading\n```',
    '🧩 Usage',
    '⚙️ Configuration',
    'Multilingual sites',
    '📊 Generated Output',
    'Known limitations',
    '🧩 Compatibility',
    '🧪 Development',
    '🤝 Contributing',
    '📦 License',
]

const CHANGELOG = [
    '# Changelog',
    '',
    'All notable changes to this project will be documented in this file.',
    '',
    '## [Unreleased]',
    '',
    '## [2.0.0] - 2026-11-27',
    '',
    '### Changed',
    '',
    '-   **BREAKING**: renamed a key.',
    '    A continuation line.',
    '',
    '### Migration from v1.x',
    '',
    '```yaml',
    '- not: a list item',
    '## not a heading',
    '```',
    '',
    '## [1.0.1] - 2026-01-03 [YANKED]',
    '',
    '## [1.0.0-beta.1] - 2026-01-02',
    '',
    '### Added',
    '',
    '-   First release.',
    '    -   A nested item.',
    '',
].join('\n')

const LICENSE = 'MIT License\n\nCopyright (c) 2026 Michael Becker\n\nPermission is hereby granted, free of charge, …\n'

/** A plugin without views/ that passes every docs rule. */
const PLUGIN = Object.freeze({
    'package.json': { name: '@nera-static/plugin-sitemap', type: 'module', repository: REPOSITORY },
    'README.md': readme(PLUGIN_SECTIONS),
    'CHANGELOG.md': CHANGELOG,
    'LICENSE': LICENSE,
})

/** A published tool, whose README has no outline. */
const TOOL_PACKAGE = Object.freeze({ ...PLUGIN, 'package.json': { name: '@nera-static/validate' } })

const THEME_SECTIONS = [
    'Installation',
    'Page types',
    'Seams: where plugin output goes',
    'Search',
    'Configuration: `config/theme.yaml`',
    'Translations',
    'Overriding the theme',
    'What your site must do',
    'Accessibility and privacy',
    'Versioning',
    'Development',
    'License',
]

/** A theme that passes every docs rule. */
const THEME = Object.freeze({
    ...PLUGIN,
    'package.json': { name: '@nera-static/theme-stack', type: 'module', nera: { generator: '>=4.15.0' } },
    'README.md': readme(THEME_SECTIONS, '@nera-static/theme-stack'),
})

const STARTER_SECTIONS = ['Usage', 'What you get', 'German texts for `--lang de`', 'Requirements', 'License',
    'First steps']

/** A starter that passes every docs rule. */
const STARTER = Object.freeze({
    ...PLUGIN,
    'package.json': {
        name: '@nera-static/starter-blog',
        type: 'module',
        nera: { starter: { label: 'Blog', description: 'A blog.' } },
    },
    'README.md': readme(STARTER_SECTIONS, '@nera-static/starter-blog'),
})

let root

beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'nera-stan-docs-'))
})

afterEach(() => {
    rmSync(root, { recursive: true, force: true })
})

/** A README with the given H2s; a name other than the plugin's gets badges that match no repo field. */
function readme(sections, name = '@nera-static/plugin-sitemap') {
    const head = HEAD.replaceAll('@nera-static/plugin-sitemap', name)
    return `${head}\n${sections.map((section) => `## ${section}\n\nText.\n`).join('\n')}`
}

/** The plugin README with its head (lines 1 to 6) replaced. */
function withHead(head) {
    return PLUGIN['README.md'].replace(HEAD, head)
}

/** Write a fixture: `package.json` as JSON, every other value as text; `null` leaves a file out. */
function writeRepo(fixture, changes = {}) {
    for (const [file, content] of Object.entries({ ...fixture, ...changes })) {
        if (content === null) {
            continue
        }
        const target = path.join(root, file)
        mkdirSync(path.dirname(target), { recursive: true })
        writeFileSync(target, typeof content === 'string' ? content : `${JSON.stringify(content, null, 4)}\n`)
    }
}

function withPackage(fixture, changes) {
    return { 'package.json': { ...fixture['package.json'], ...changes } }
}

async function report() {
    const { findings } = await lint(root, { checks: [docsCheck] })
    return findings
}

async function lines() {
    return (await report()).map(({ file, line, rule }) => `${file}:${line} ${rule}`)
}

/** The 1-based line of the first README line that equals `text`. */
function lineOf(content, text) {
    return content.split('\n').indexOf(text) + 1
}

describe('the docs check', () => {
    it('is registered in the default checks', () => {
        expect(CHECKS).toContain(docsCheck)
    })

    it('lists its structure/ rule ids', () => {
        expect(docsCheck.rules()).toEqual([
            'structure/readme-badges',
            'structure/readme-outline',
            'structure/changelog-format',
            'structure/license',
        ])
    })

    it('reports nothing for a site, even without README, CHANGELOG and LICENSE', async () => {
        writeRepo({ 'package.json': { name: 'my-site', dependencies: { '@nera-static/nera': '^1.0.0' } } })

        expect(await report()).toEqual([])
    })

    it('reports nothing for a private tool without README, CHANGELOG and LICENSE', async () => {
        writeRepo({ 'package.json': { name: '@nera-static/scratch', private: true } })

        expect(await report()).toEqual([])
    })

    it('fixes nothing', async () => {
        writeRepo(PLUGIN, { LICENSE: null })

        const { fixable } = await lint(root, { checks: [docsCheck] })

        expect(fixable).toBe(0)
    })

    it('drops a skipped rule', async () => {
        writeRepo(PLUGIN, {
            ...withPackage(PLUGIN, { 'nera-stan': { skip: { [DOCS_RULES.license]: 'third-party text' } } }),
            LICENSE: null,
        })

        expect(await report()).toEqual([])
    })
})

describe('structure/readme-badges', () => {
    it('passes both badges under the title, after a blank line', async () => {
        writeRepo(PLUGIN)

        expect(await report()).toEqual([])
    })

    it('reports a missing README of a published tool', async () => {
        writeRepo(TOOL_PACKAGE, { 'README.md': null })

        const findings = await report()

        expect(findings.map(({ file, line, rule }) => `${file}:${line} ${rule}`))
            .toEqual(['README.md:1 structure/readme-badges'])
        expect(findings[0].message).toContain('"README.md" is missing')
    })

    it('leaves a starter\'s missing README to structure/starter-tree', async () => {
        writeRepo(STARTER, { 'README.md': null })

        expect(await report()).toEqual([])
    })

    it('reports a README without a title', async () => {
        writeRepo(PLUGIN, { 'README.md': withHead(`${TEST_BADGE}\n${NPM_BADGE}\n`) })

        const findings = await report()

        expect(findings.map(({ line, rule }) => `${line} ${rule}`)).toEqual(['1 structure/readme-badges'])
        expect(findings[0].message).toContain('start it with "# @nera-static/plugin-sitemap"')
    })

    it('reports a Test badge of another repo and a missing npm badge, one finding per line', async () => {
        const other = TEST_BADGE.replaceAll('nera-plugin-sitemap', 'nera-plugin-tags')
        writeRepo(PLUGIN, { 'README.md': withHead(`# @nera-static/plugin-sitemap\n\n${other}\n\nA plugin.\n`) })

        const findings = await report()

        expect(findings.map(({ line }) => line)).toEqual([3, 4])
        expect(findings[0].message).toContain('line 3 must be the Test badge on the first line under the title')
        expect(findings[0].message).toContain(TEST_BADGE)
        expect(findings[1].message).toContain('but holds nothing')
        expect(findings[1].message).toContain(NPM_BADGE)
    })

    it('reports badges in swapped order on both lines', async () => {
        writeRepo(PLUGIN, { 'README.md': withHead(`# @nera-static/plugin-sitemap\n\n${NPM_BADGE}\n${TEST_BADGE}\n`) })

        expect(await lines()).toEqual(['README.md:3 structure/readme-badges', 'README.md:4 structure/readme-badges'])
    })

    it('reports badges missing at the end of the file at the title line', async () => {
        writeRepo(TOOL_PACKAGE, { 'README.md': '# @nera-static/validate\n' })

        expect(await lines()).toEqual(['README.md:1 structure/readme-badges', 'README.md:1 structure/readme-badges'])
    })

    it('accepts the Test badge of any GitHub repo when "repository" names none', async () => {
        writeRepo(PLUGIN, withPackage(PLUGIN, { repository: undefined }))

        expect(await report()).toEqual([])
    })

    it('does not check the badges of a private package', async () => {
        writeRepo(PLUGIN, { ...withPackage(PLUGIN, { private: true }), 'README.md': readme(PLUGIN_SECTIONS, 'x') })

        expect(await report()).toEqual([])
    })
})

describe('structure/readme-outline', () => {
    it('passes a plugin README and ignores headings inside code fences', async () => {
        writeRepo(PLUGIN)

        expect(await report()).toEqual([])
    })

    it('ignores headings in tilde, longer and indented fences', async () => {
        const fences = '````md\n```\n## Inner\n```\n## Still inside\n````\n\n1.  Step:\n\n    ~~~sh\n## Shell\n    ~~~\n'
        writeRepo(PLUGIN, { 'README.md': PLUGIN['README.md'].replace('## 🧩 Usage\n', `## 🧩 Usage\n\n${fences}`) })

        expect(await report()).toEqual([])
    })

    it('requires Template Publishing and Styling of a plugin with views/', async () => {
        writeRepo(PLUGIN, { 'views/sitemap.pug': 'p\n' })

        const findings = await report()
        const line = lineOf(PLUGIN['README.md'], '## 📊 Generated Output')

        expect(findings.map((finding) => finding.line)).toEqual([line, line])
        expect(findings[0].message).toContain('"## 🛠️ Template Publishing" is missing, since the plugin ships views/')
        expect(findings[1].message).toContain('"## 🎨 Styling" is missing')
    })

    it('reports Template Publishing in a plugin without views/', async () => {
        const sections = PLUGIN_SECTIONS.toSpliced(5, 0, '🛠️ Template Publishing')
        writeRepo(PLUGIN, { 'README.md': readme(sections) })

        const findings = await report()

        expect(findings.map(({ line }) => line)).toEqual([lineOf(readme(sections), '## 🛠️ Template Publishing')])
        expect(findings[0].message).toContain('belongs to a plugin with views/ only')
    })

    it('reports a known section without its emoji or in another case at its line', async () => {
        const sections = PLUGIN_SECTIONS.with(7, 'Compatibility').with(5, '📊 Generated output')
        writeRepo(PLUGIN, { 'README.md': readme(sections) })

        const findings = await report()

        expect(findings.map(({ line }) => line)).toEqual([
            lineOf(readme(sections), '## 📊 Generated output'),
            lineOf(readme(sections), '## Compatibility'),
        ])
        expect(findings[0].message).toContain('must read "## 📊 Generated Output"')
        expect(findings[1].message).toContain('must read "## 🧩 Compatibility"')
    })

    it('reports a feature section with an emoji', async () => {
        const sections = PLUGIN_SECTIONS.with(4, '🌍 Multilingual sites')
        writeRepo(PLUGIN, { 'README.md': readme(sections) })

        const findings = await report()

        expect(findings.map(({ line }) => line)).toEqual([lineOf(readme(sections), '## 🌍 Multilingual sites')])
        expect(findings[0].message).toContain('write it as a plain heading, "## Multilingual sites"')
    })

    it('reports a feature section before Configuration or after Generated Output', async () => {
        const sections = PLUGIN_SECTIONS.toSpliced(4, 1).toSpliced(2, 0, 'Which pages are listed')
            .toSpliced(-1, 0, 'Author')
        writeRepo(PLUGIN, { 'README.md': readme(sections) })

        const findings = await report()

        expect(findings.map(({ line }) => line)).toEqual([
            lineOf(readme(sections), '## Which pages are listed'),
            lineOf(readme(sections), '## Author'),
        ])
        expect(findings[0].message).toContain('go between "## ⚙️ Configuration" and "## 🛠️ Template Publishing"')
    })

    it('reports a section out of order and a section that comes twice', async () => {
        const sections = PLUGIN_SECTIONS.toSpliced(2, 1).toSpliced(3, 0, '🧩 Usage').concat('✨ Features')
        writeRepo(PLUGIN, { 'README.md': readme(sections) })

        const findings = await report()
        const content = readme(sections)

        expect(findings.map(({ line }) => line)).toEqual([
            lineOf(content, '## 🧩 Usage'),
            content.split('\n').lastIndexOf('## ✨ Features') + 1,
        ])
        expect(findings[0].message).toContain('"## 🧩 Usage" is out of order: move it before "## ⚙️ Configuration"')
        expect(findings[1].message).toContain('comes twice (first on line 8)')
    })

    it('reports a missing required section at the line of the section that follows it', async () => {
        const sections = PLUGIN_SECTIONS.filter((section) => section !== '🤝 Contributing')
        writeRepo(PLUGIN, { 'README.md': readme(sections) })

        const findings = await report()

        expect(findings.map(({ line }) => line)).toEqual([lineOf(readme(sections), '## 📦 License')])
        expect(findings[0].message).toContain('"## 🤝 Contributing" is missing: add it before "## 📦 License"')
    })

    it('passes a theme README and reports an unknown or misordered theme section', async () => {
        writeRepo(THEME, withPackage(THEME, { repository: undefined }))
        expect(await report()).toEqual([])

        const sections = THEME_SECTIONS.toSpliced(3, 1).toSpliced(5, 0, 'Search').toSpliced(2, 0, 'Screenshots')
        const content = readme(sections, '@nera-static/theme-stack')
        writeRepo(THEME, { 'README.md': content })

        const findings = await report()

        expect(findings.map(({ line }) => line)).toEqual([lineOf(content, '## Screenshots'), lineOf(content, '## Search')])
        expect(findings[0].message).toContain('is not a section of a theme README')
        expect(findings[1].message).toContain('out of order: move it before "## Configuration: `config/theme.yaml`"')
    })

    it('passes the business contract\'s "## Business facts" section after "## Page types"', async () => {
        const sections = THEME_SECTIONS.toSpliced(2, 0, 'Business facts: `app.business`')
        writeRepo(THEME, {
            ...withPackage(THEME, { repository: undefined }),
            'README.md': readme(sections, '@nera-static/theme-stack'),
        })
        expect(await report()).toEqual([])
    })

    it('passes a starter README with an extra section and leaves "## First steps" to the tree check', async () => {
        writeRepo(STARTER)
        expect(await report()).toEqual([])

        const sections = STARTER_SECTIONS.toSpliced(2, 1).toSpliced(4, 0, 'German texts')
        writeRepo(STARTER, { 'README.md': readme(sections, '@nera-static/starter-blog') })

        const findings = await report()

        expect(findings.map(({ line }) => line)).toEqual([
            lineOf(readme(sections, '@nera-static/starter-blog'), '## German texts'),
        ])
        expect(findings[0].message).toContain('one of the extra sections, which go between "## What you get" and ' +
            '"## Requirements"')
    })

    it('does not outline the README of a tool', async () => {
        writeRepo(PLUGIN, withPackage(PLUGIN, { name: '@nera-static/plugin-utils' }))
        writeRepo({ 'README.md': readme(['Anything'], '@nera-static/plugin-utils') })

        expect(await report()).toEqual([])
    })
})

describe('structure/changelog-format', () => {
    it('passes Keep a Changelog and skips code blocks', async () => {
        writeRepo(PLUGIN)

        expect(await report()).toEqual([])
    })

    it('reports a missing title, a second title and bad version headings', async () => {
        const changelog = '## [1.x] - Previous Versions\n\n# Changelog\n\n## [1.0.0]\n\n## [Unreleased] - 2026-01-01\n'
        writeRepo(PLUGIN, { 'CHANGELOG.md': changelog })

        const findings = await report()

        expect(findings.map(({ line }) => line)).toEqual([1, 1, 3, 5, 7])
        expect(findings[0].message).toContain('must start with "# Changelog"')
        expect(findings[1].message).toContain('"## [1.x] - Previous Versions" is not a version heading')
        expect(findings[2].message).toContain('is a second title')
    })

    it('reports unknown groups and a group before any version', async () => {
        const changelog = '# Changelog\n\n### Added\n\n## [1.0.0] - 2026-01-01\n\n### Breaking Changes\n\n' +
            '### Migration Guide\n\n### Fix\n'
        writeRepo(PLUGIN, { 'CHANGELOG.md': changelog })

        const findings = await report()

        expect(findings.map(({ line }) => line)).toEqual([3, 7, 9, 11])
        expect(findings[0].message).toContain('stands before any version')
        expect(findings[1].message).toContain('"### Breaking Changes" is not a Keep a Changelog group')
    })

    it('reports every list item without "-   ", one finding per line', async () => {
        const changelog = '# Changelog\n\n## [1.0.0] - 2026-01-01\n\n### Added\n\n- one\n* two\n-  three\n+ four\n' +
            '-   five\n    - nested\n'
        writeRepo(PLUGIN, { 'CHANGELOG.md': changelog })

        const findings = await report()

        expect(findings.map(({ line }) => line)).toEqual([7, 8, 9, 10])
        expect(findings[0].message).toContain('the list item "- one" must start with "-   "')
    })

    it('reports an indented list item right under a heading, which renders as a code block', async () => {
        const changelog = '# Changelog\n\n## [1.0.0] - 2026-01-01\n\n### Added\n\n    - code\n    - block\n'
        writeRepo(PLUGIN, { 'CHANGELOG.md': changelog })

        const findings = await report()

        expect(findings.map(({ line }) => line)).toEqual([7])
        expect(findings[0].message).toContain('the list item "- code" is indented right under a heading')
    })

    it('cuts a long list item in the message', async () => {
        writeRepo(PLUGIN, { 'CHANGELOG.md': `# Changelog\n\n## [1.0.0] - 2026-01-01\n\n- ${'word '.repeat(20)}\n` })

        const [finding] = await report()

        expect(finding.message).toContain(`"- ${'word '.repeat(20).slice(0, 38)}…"`)
    })

    it('reports a missing CHANGELOG of a published package only', async () => {
        writeRepo(PLUGIN, { 'CHANGELOG.md': null })
        expect(await lines()).toEqual(['CHANGELOG.md:1 structure/changelog-format'])

        writeRepo(PLUGIN, { ...withPackage(PLUGIN, { private: true }), 'CHANGELOG.md': null })
        expect(await report()).toEqual([])
    })
})

describe('structure/license', () => {
    it('passes the MIT licence with a filled-in copyright line', async () => {
        writeRepo(PLUGIN)

        expect(await report()).toEqual([])
    })

    it('reports the template placeholder at its line', async () => {
        writeRepo(PLUGIN, { LICENSE: LICENSE.replace('2026 Michael Becker', '[2025] [Michael Becker]') })

        const findings = await report()

        expect(findings.map(({ file, line, rule }) => `${file}:${line} ${rule}`))
            .toEqual(['LICENSE:3 structure/license'])
        expect(findings[0].message).toContain('"Copyright (c) [2025] [Michael Becker]" is not a filled-in copyright line')
    })

    it('reports another holder and a year after this one', async () => {
        writeRepo(PLUGIN, { LICENSE: LICENSE.replace('Michael Becker', 'Someone Else') })
        expect(await lines()).toEqual(['LICENSE:3 structure/license'])

        writeRepo(PLUGIN, { LICENSE: LICENSE.replace('2026', String(new Date().getFullYear() + 1)) })
        expect(await lines()).toEqual(['LICENSE:3 structure/license'])
    })

    it('reports another licence on line 1 and a missing copyright line', async () => {
        writeRepo(PLUGIN, { LICENSE: 'ISC License\n\nPermission to use …\n' })

        const findings = await report()

        expect(findings.map(({ line }) => line)).toEqual([1, 1])
        expect(findings[0].message).toContain('line 1 is "ISC License"')
        expect(findings[1].message).toContain('has no copyright line')
    })

    it('reports a missing LICENSE of a published package only', async () => {
        writeRepo(PLUGIN, { LICENSE: null })
        expect(await lines()).toEqual(['LICENSE:1 structure/license'])

        writeRepo(PLUGIN, { ...withPackage(PLUGIN, { private: true }), LICENSE: null })
        expect(await report()).toEqual([])
    })
})
