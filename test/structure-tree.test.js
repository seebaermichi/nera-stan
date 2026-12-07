import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { THEME_SEAMS, TREE_RULES, treeCheck } from '../src/checks/tree.js'
import { CHECKS, lint } from '../src/cli.js'

/** A plugin with views that passes every part of `structure/plugin-tree`. */
const PLUGIN = Object.freeze({
    'package.json': {
        name: '@nera-static/plugin-sitemap',
        type: 'module',
        bin: { 'nera-sitemap': 'bin/publish-template.js' },
        files: ['bin', 'config', 'index.js', 'src', 'views', 'CHANGELOG.md'],
    },
    'index.js': 'export function getAppData({ app = {} } = {}) {\n    return app\n}\n' +
        'export async function getMetaData({ pagesData = [] } = {}) {\n    return pagesData\n}\n' +
        'export function getAssets() {\n    return []\n}\n',
    'src/config.js': 'export const CONFIG_FILE = \'sitemap.yaml\'\n',
    'config/sitemap.yaml': 'enabled: true\n',
    'views/sitemap.pug': 'p sitemap\n',
    'bin/publish-template.js': '// publishes the views\n',
})

const FONT_CSS = '@font-face {\n    font-family: \'Inter\';\n' +
    '    src: url(\'../fonts/stack/inter.woff2\') format(\'woff2\');\n}\n'

/** A theme that passes every part of `structure/theme-tree`. */
const THEME = Object.freeze({
    'package.json': { name: '@nera-static/theme-stack', type: 'module', nera: { generator: '>=4.15.0' } },
    'views/layouts/layout.pug': 'doctype html\n',
    ...Object.fromEntries(THEME_SEAMS.map((seam) => [`views/partials/${seam}.pug`, ''])),
    'assets/css/theme.css': FONT_CSS,
    'assets/fonts/stack/inter.woff2': 'woff2',
    'assets/fonts/stack/OFL-inter.txt': 'SIL Open Font License',
})

/** A starter that passes every part of `structure/starter-tree`. */
const STARTER = Object.freeze({
    'package.json': {
        name: '@nera-static/starter-blog',
        type: 'module',
        files: ['config', 'pages', 'theme', '!theme/assets/search-index*.json', '.neraignore', 'CHANGELOG.md'],
        nera: { starter: { label: 'Blog', description: 'A blog.' } },
    },
    'README.md': '# Starter\n\n## Usage\n\n```md\n## Not a heading\n```\n\n## First steps\n\nEdit pages/.\n',
    'pages/index.md': '---\nlayout: pages/home.pug\n---\n',
    'theme/views/partials/nav-main.pug': 'nav\n',
    'node_modules/@nera-static/plugin-search/views/search.js': 'export const search = 1\n',
    'node_modules/@nera-static/plugin-search/views/empty.pug': '',
})

let root

beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'nera-stan-tree-'))
})

afterEach(() => {
    rmSync(root, { recursive: true, force: true })
})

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
    const { findings } = await lint(root, { checks: [treeCheck] })
    return findings
}

async function lines() {
    return (await report()).map(({ file, line, rule }) => `${file}:${line} ${rule}`)
}

describe('the tree check', () => {
    it('is registered in the default checks', () => {
        expect(CHECKS).toContain(treeCheck)
    })

    it('lists one structure/ rule id per repo kind', () => {
        expect(treeCheck.rules()).toEqual([
            'structure/plugin-tree',
            'structure/theme-tree',
            'structure/starter-tree',
        ])
    })

    it('reports nothing for a tool repo', async () => {
        writeRepo({ 'package.json': { name: '@nera-static/validate', type: 'module' } })

        expect(await report()).toEqual([])
    })

    it('fixes nothing', async () => {
        writeRepo(PLUGIN, { 'src/config.js': null })

        const { fixable } = await lint(root, { checks: [treeCheck] })

        expect(fixable).toBe(0)
    })

    it('drops a skipped rule', async () => {
        writeRepo(PLUGIN, {
            ...withPackage(PLUGIN, { 'nera-stan': { skip: { [TREE_RULES.plugin]: 'legacy layout' } } }),
            'src/config.js': null,
        })

        expect(await report()).toEqual([])
    })
})

describe('structure/plugin-tree', () => {
    it('passes a plugin with views', async () => {
        writeRepo(PLUGIN)

        expect(await report()).toEqual([])
    })

    it('passes a plugin without views and without a bin', async () => {
        writeRepo(PLUGIN, {
            ...withPackage(PLUGIN, { bin: undefined }),
            'views/sitemap.pug': null,
            'bin/publish-template.js': null,
        })

        expect(await report()).toEqual([])
    })

    it('reports every export of the entry that is no hook, at its line', async () => {
        writeRepo(PLUGIN, {
            'index.js': 'export function getAppData() {}\nexport const VERSION = 1\n' +
                'export default {}\nconst a = 1\nexport { a as helper }\nexport * from \'./src/config.js\'\n',
        })

        const findings = await report()

        expect(findings.map(({ file, line }) => `${file}:${line}`)).toEqual([
            'index.js:2', 'index.js:3', 'index.js:5', 'index.js:6',
        ])
        expect(findings[0].message).toContain('the entry exports "VERSION"')
        expect(findings[0].message).toContain('move "VERSION" into a module under src/')
        expect(findings[3].message).toContain('"* from \'./src/config.js\'"')
    })

    it('points only a named export to the exports setting', async () => {
        writeRepo(PLUGIN, {
            'index.js': 'export const VERSION = 1\nexport default {}\nexport * from \'./src/config.js\'\n' +
                'const a = 1\nexport { a as \'not a name\' }\n',
        })

        const messages = (await report()).map(({ message }) => message.split('): ')[1])

        expect(messages).toEqual([
            'move "VERSION" into a module under src/ and import it from there, ' +
            'or, if it is public API, name it under "nera-stan.exports" with the reason',
            'remove the default export, since core calls the hooks by name ' +
            '("nera-stan.exports" covers named exports only)',
            ...Array(2).fill(
                're-export by name what is public API and name each under "nera-stan.exports" with the reason ' +
                '("nera-stan.exports" takes one export name per key)',
            ),
        ])
    })

    it('reads the entry from "main"', async () => {
        writeRepo(PLUGIN, {
            ...withPackage(PLUGIN, { main: 'lib/main.js', files: [...PLUGIN['package.json'].files, 'lib'] }),
            'lib/main.js': 'export const helper = 1\n',
        })

        expect(await lines()).toEqual(['lib/main.js:1 structure/plugin-tree'])
    })

    it('reports a missing entry', async () => {
        writeRepo(PLUGIN, { 'index.js': null })

        const findings = await report()

        expect(findings.map(({ file }) => file)).toEqual(['index.js'])
        expect(findings[0].message).toContain('the entry "index.js" is missing')
    })

    it('leaves an entry that does not parse to the code check', async () => {
        writeRepo(PLUGIN, { 'index.js': 'export function (\n' })

        expect(await report()).toEqual([])
    })

    it('reports a missing src/ folder', async () => {
        writeRepo(PLUGIN, { 'src/config.js': null })

        const findings = await report()

        expect(findings.map(({ file }) => file)).toEqual(['src'])
        expect(findings[0].message).toContain('the folder "src/" is missing')
    })

    it('reports a missing config file', async () => {
        writeRepo(PLUGIN, { 'config/sitemap.yaml': null })

        const findings = await report()

        expect(findings.map(({ file }) => file)).toEqual(['config/sitemap.yaml'])
        expect(findings[0].message).toContain('"config/sitemap.yaml" is missing')
    })

    it('reports a config file that "files" does not ship, at the "files" line', async () => {
        writeRepo(PLUGIN, withPackage(PLUGIN, { files: ['bin', 'index.js', 'src', 'views', 'CHANGELOG.md'] }))

        const findings = await report()

        expect(findings.map(({ file, line }) => `${file}:${line}`)).toEqual(['package.json:7'])
        expect(findings[0].message).toBe('"files" does not ship "config/sitemap.yaml": add "config" to "files"')
    })

    it('ships the config file when "files" is absent', async () => {
        writeRepo(PLUGIN, withPackage(PLUGIN, { files: undefined }))

        expect(await report()).toEqual([])
    })

    it('reports a missing config file and names the configless setting', async () => {
        writeRepo(PLUGIN, { 'config/sitemap.yaml': null })

        expect((await report())[0].message).toContain('says so under "nera-stan.configless" with the reason')
    })

    it('passes a plugin without a config file under configless', async () => {
        writeRepo(PLUGIN, {
            ...withPackage(PLUGIN, {
                files: ['bin', 'index.js', 'src', 'views', 'CHANGELOG.md'],
                'nera-stan': { configless: 'set up in frontmatter only' },
            }),
            'config/sitemap.yaml': null,
        })

        expect(await report()).toEqual([])
    })

    it('still checks the entry, src/ and the bin under configless', async () => {
        writeRepo(PLUGIN, {
            ...withPackage(PLUGIN, {
                bin: { 'nera-sitemap-config': 'bin/publish-config.js' },
                'nera-stan': { configless: 'set up in frontmatter only' },
            }),
            'index.js': 'export const helper = 1\n',
            'config/sitemap.yaml': null,
            'src/config.js': null,
        })

        const findings = await report()

        expect(findings.map(({ file, line }) => `${file}:${line}`)).toEqual([
            'index.js:1', 'package.json:4', 'package.json:5', 'src:1',
        ])
        expect(findings[1].message).toContain('"bin" lacks { "nera-sitemap": "bin/publish-template.js" }')
        expect(findings[2].message).toContain('the bin "nera-sitemap-config" → "bin/publish-config.js" is not allowed')
        expect(findings[2].message).not.toContain('nera add copies')
    })

    it('reports a config file that exists under configless, at the setting', async () => {
        writeRepo(PLUGIN, withPackage(PLUGIN, { 'nera-stan': { configless: 'set up in frontmatter only' } }))

        const findings = await report()

        expect(findings.map(({ file, line }) => `${file}:${line}`)).toEqual(['package.json:16'])
        expect(findings[0].message).toBe(
            '"nera-stan.configless" says the plugin has no config file, but "config/sitemap.yaml" exists: ' +
            'remove the setting, or the file if the plugin reads none',
        )
    })

    it('passes an entry export named under exports', async () => {
        writeRepo(PLUGIN, {
            ...withPackage(PLUGIN, { 'nera-stan': { exports: { slugify: 'public API since 3.0.0' } } }),
            'index.js': `export { slugify } from './src/config.js'\n${PLUGIN['index.js']}`,
        })

        expect(await report()).toEqual([])
    })

    it('still reports every other export and the rest of the rule under exports', async () => {
        writeRepo(PLUGIN, {
            ...withPackage(PLUGIN, { 'nera-stan': { exports: { slugify: 'public API since 3.0.0' } } }),
            'index.js': 'export { slugify } from \'./src/slug.js\'\nexport const VERSION = 1\n',
            'config/sitemap.yaml': null,
        })

        const findings = await report()

        expect(findings.map(({ file, line }) => `${file}:${line}`)).toEqual(['config/sitemap.yaml:1', 'index.js:2'])
        expect(findings[1].message).toContain('the entry exports "VERSION"')
        expect(findings[1].message).toContain('name it under "nera-stan.exports" with the reason')
    })

    it.each([
        ['the made-up name of a wildcard re-export', '* from \'./src/config.js\'', 'export * from \'./src/config.js\'\n'],
        ['default', 'default', 'export default {}\n'],
    ])('refuses %s under exports instead of passing the export', async (_label, name, statement) => {
        writeRepo(PLUGIN, {
            ...withPackage(PLUGIN, { 'nera-stan': { exports: { [name]: 'public API' } } }),
            'index.js': `${PLUGIN['index.js']}${statement}`,
        })

        await expect(report()).rejects.toThrow(`"nera-stan.exports" names ${JSON.stringify(name)}`)
    })

    it('reports a wildcard re-export and a default export beside a named exception', async () => {
        writeRepo(PLUGIN, {
            ...withPackage(PLUGIN, { 'nera-stan': { exports: { slugify: 'public API since 3.0.0' } } }),
            'index.js': 'export { slugify } from \'./src/slug.js\'\nexport * from \'./src/config.js\'\n' +
                'export default {}\n',
        })

        const findings = await report()

        expect(findings.map(({ file, line }) => `${file}:${line}`)).toEqual(['index.js:2', 'index.js:3'])
        expect(findings[0].message).toContain('the entry exports "* from \'./src/config.js\'"')
        expect(findings[1].message).toContain('the entry exports "default"')
    })

    it('never matches an export that is no export name against the settings it is handed', () => {
        writeRepo(PLUGIN, {
            'index.js': `${PLUGIN['index.js']}export * from './src/config.js'\nexport default {}\n`,
        })
        const unvalidated = { '* from \'./src/config.js\'': 'api', default: 'api' }

        const { findings } = treeCheck.run({
            root,
            pkg: PLUGIN['package.json'],
            settings: { configless: null, exports: unvalidated },
        })

        expect(findings.map(({ file, line }) => `${file}:${line}`)).toEqual(['index.js:10', 'index.js:11'])
    })

    it('reports a name under exports that the entry does not export, at its line', async () => {
        writeRepo(PLUGIN, withPackage(PLUGIN, {
            'nera-stan': { exports: { slugify: 'public API since 3.0.0', getAppData: 'the hook' } },
        }))

        const findings = await report()

        expect(findings.map(({ file, line }) => `${file}:${line}`)).toEqual(['package.json:17', 'package.json:18'])
        expect(findings[0].message).toBe(
            '"nera-stan.exports" names "slugify", but the entry "index.js" does not export it: remove the entry',
        )
        expect(findings[1].message).toBe(
            '"nera-stan.exports" names "getAppData", which is a hook and needs no exception: remove the entry',
        )
    })

    it('leaves the names under exports alone when the entry does not parse', async () => {
        writeRepo(PLUGIN, {
            ...withPackage(PLUGIN, { 'nera-stan': { exports: { slugify: 'public API since 3.0.0' } } }),
            'index.js': 'export function (\n',
        })

        expect(await report()).toEqual([])
    })

    it('reports views/ without the publish-template script and bin', async () => {
        writeRepo(PLUGIN, { ...withPackage(PLUGIN, { bin: undefined }), 'bin/publish-template.js': null })

        const findings = await report()

        expect(findings.map(({ file }) => file)).toEqual(['bin/publish-template.js', 'package.json'])
        expect(findings[0].message).toContain('is missing although the plugin ships views/')
        expect(findings[1].message).toContain('"bin" lacks { "nera-sitemap": "bin/publish-template.js" }')
    })

    it('reports the publish-template script and bin without views/', async () => {
        writeRepo(PLUGIN, { 'views/sitemap.pug': null })

        const findings = await report()

        expect(findings.map(({ file }) => file)).toEqual(['bin/publish-template.js', 'package.json'])
        expect(findings[0].message).toContain('exists, but the plugin ships no views/')
        expect(findings[1].message).toContain('a plugin without views/ has no bin')
    })

    it('reports every other bin at its line', async () => {
        writeRepo(PLUGIN, withPackage(PLUGIN, {
            bin: {
                'nera-sitemap': './bin/publish-template.js',
                'publish-template': 'bin/publish-template.js',
                'nera-sitemap-config': 'bin/publish-config.js',
            },
        }))

        const findings = await report()

        expect(findings.map(({ file, line }) => `${file}:${line}`)).toEqual(['package.json:6', 'package.json:7'])
        expect(findings[0].message).toContain('the bin "publish-template" → "bin/publish-template.js" is not allowed')
        expect(findings[1].message).toContain('the bin "nera-sitemap-config" → "bin/publish-config.js"')
        expect(findings[1].message).toContain('the only bin is { "nera-sitemap": "bin/publish-template.js" }')
        expect(findings[1].message).toContain('nera add copies config/sitemap.yaml itself')
        expect(findings[0].message).not.toContain('nera add copies')
    })
})

describe('structure/theme-tree', () => {
    it('passes a theme with self-hosted fonts', async () => {
        writeRepo(THEME)

        expect(await report()).toEqual([])
    })

    it('passes a theme without fonts', async () => {
        writeRepo(THEME, { 'assets/css/theme.css': 'body {\n    color: red;\n}\n', 'assets/fonts/stack/OFL-inter.txt': null })

        expect(await report()).toEqual([])
    })

    it('reports a missing layout', async () => {
        writeRepo(THEME, { 'views/layouts/layout.pug': null })

        const findings = await report()

        expect(findings.map(({ file }) => file)).toEqual(['views/layouts/layout.pug'])
        expect(findings[0].message).toContain('"views/layouts/layout.pug" is missing')
    })

    it('reports each missing seam', async () => {
        writeRepo(THEME, { 'views/partials/footer-extra.pug': null, 'views/partials/nav-main.pug': null })

        const findings = await report()

        expect(findings.map(({ file }) => file)).toEqual([
            'views/partials/footer-extra.pug',
            'views/partials/nav-main.pug',
        ])
        expect(findings[0].message).toContain('the seam "views/partials/footer-extra.pug" is missing')
    })

    it('reports a missing "nera.generator"', async () => {
        writeRepo(THEME, withPackage(THEME, { nera: {} }))

        const findings = await report()

        expect(findings.map(({ file, line }) => `${file}:${line}`)).toEqual(['package.json:4'])
        expect(findings[0].message).toContain('"nera.generator" is missing')
    })

    it('reports a font file that does not exist, at the url\'s line', async () => {
        writeRepo(THEME, { 'assets/fonts/stack/inter.woff2': null })

        const findings = await report()

        expect(findings.map(({ file, line }) => `${file}:${line}`)).toEqual(['assets/css/theme.css:3'])
        expect(findings[0].message).toContain('points to "assets/fonts/stack/inter.woff2", which does not exist')
    })

    it('reports a font outside assets/fonts/<theme>/ and a remote font', async () => {
        writeRepo(THEME, {
            'assets/css/theme.css': '/* fonts\n   below */\n' +
                '@font-face {\n    src: url(/fonts/inter.woff2);\n}\n' +
                '@font-face {\n    src: url("https://fonts.example/a.woff2"), url(data:font/woff2;base64,AA);\n}\n',
            'assets/fonts/inter.woff2': 'woff2',
        })

        const findings = await report()

        expect(findings.map(({ file, line }) => `${file}:${line}`)).toEqual([
            'assets/css/theme.css:4',
            'assets/css/theme.css:7',
        ])
        expect(findings[0].message).toContain('the font "/fonts/inter.woff2" is not a file under assets/fonts/stack/')
        expect(findings[1].message).toContain('the font "https://fonts.example/a.woff2"')
    })

    it('reports fonts without a licence file, once, at the first font', async () => {
        writeRepo(THEME, { 'assets/fonts/stack/OFL-inter.txt': null })

        const findings = await report()

        expect(findings.map(({ file, line }) => `${file}:${line}`)).toEqual(['assets/css/theme.css:3'])
        expect(findings[0].message).toContain('assets/fonts/stack/ holds no licence file')
    })

    it('ignores @font-face inside a comment', async () => {
        writeRepo(THEME, {
            'assets/css/theme.css': '/* @font-face { src: url(missing.woff2); } */\n',
            'assets/fonts/stack/OFL-inter.txt': null,
        })

        expect(await report()).toEqual([])
    })
})

describe('structure/starter-tree', () => {
    it('passes a starter', async () => {
        writeRepo(STARTER)

        expect(await report()).toEqual([])
    })

    it('reports a blank label and a missing description, the latter at "starter"', async () => {
        writeRepo(STARTER, withPackage(STARTER, { nera: { starter: { label: ' ' } } }))

        const findings = await report()

        expect(findings.map(({ file, line, rule }) => `${file}:${line} ${rule}`)).toEqual([
            'package.json:13 structure/starter-tree',
            'package.json:14 structure/starter-tree',
        ])
        expect(findings.map(({ message }) => message.split(':')[0])).toEqual([
            '"nera.starter.description" is missing',
            '"nera.starter.label" is missing',
        ])
    })

    it('reports each "files" entry nera new does not copy', async () => {
        writeRepo(STARTER, withPackage(STARTER, { files: ['config', 'pages/', 'CREDITS.md', '!test/site'] }))

        const findings = await report()

        expect(findings.map(({ file, line }) => `${file}:${line}`)).toEqual(['package.json:4', 'package.json:4'])
        expect(findings[0].message).toContain('"files" lists "CREDITS.md", which nera new does not copy')
        expect(findings[1].message).toContain('"files" lists "!test/site"')
    })

    it('reports a missing "files"', async () => {
        writeRepo(STARTER, withPackage(STARTER, { files: undefined }))

        const findings = await report()

        expect(findings[0].message).toContain('"files" is missing, so npm ships the whole repo')
    })

    it('reports a README whose last H2 is not "## First steps", at that heading', async () => {
        writeRepo(STARTER, { 'README.md': '# Starter\n\n## First steps\n\nEdit.\n\n## License\n\nMIT\n' })

        const findings = await report()

        expect(findings.map(({ file, line }) => `${file}:${line}`)).toEqual(['README.md:7'])
        expect(findings[0].message).toContain('the last H2 is "## License", but it must be "## First steps"')
    })

    it('reports a README without any H2 and a missing README', async () => {
        writeRepo(STARTER, { 'README.md': '# Starter\n' })
        expect((await report())[0].message).toContain('the README has no "## First steps" section')

        rmSync(path.join(root, 'README.md'))
        expect((await report())[0].message).toContain('"README.md" is missing')
    })

    it('reports a copied entry file byte-identical to an installed plugin view', async () => {
        writeRepo(STARTER, {
            'theme/assets/js/search.js': 'export const search = 1\n',
            'theme/views/partials/empty.pug': '',
            'test/site/search.js': 'export const search = 1\n',
        })

        const findings = await report()

        expect(findings.map(({ file, line }) => `${file}:${line}`)).toEqual(['theme/assets/js/search.js:1'])
        expect(findings[0].message).toContain('is a copy of @nera-static/plugin-search/views/search.js')
    })

    it('compares against nothing without an install', async () => {
        writeRepo(STARTER, {
            'node_modules/@nera-static/plugin-search/views/search.js': null,
            'node_modules/@nera-static/plugin-search/views/empty.pug': null,
            'theme/assets/js/search.js': 'export const search = 1\n',
        })

        expect(await report()).toEqual([])
    })
})

/** A starter with two variants that passes every part of `structure/starter-tree`. */
const VARIANT_STARTER = Object.freeze({
    'package.json': {
        name: '@nera-static/starter-business',
        type: 'module',
        files: ['config', 'pages', 'variants', '!variants/werkbank/theme/*.json', 'CHANGELOG.md'],
        dependencies: { '@nera-static/theme-business': '^2.0.0', '@nera-static/theme-werkbank': '^1.0.0' },
        nera: {
            starter: {
                label: 'Business',
                description: 'A business site.',
                default: 'plain',
                variants: [
                    { id: 'plain', label: 'Plain', dependencies: ['@nera-static/theme-business'] },
                    {
                        id: 'werkbank',
                        label: 'Werkbank',
                        description: 'For trades.',
                        dependencies: ['@nera-static/theme-werkbank'],
                    },
                ],
            },
        },
    },
    'README.md': '# Starter\n\n## First steps\n\nEdit pages/.\n',
    'pages/index.md': '---\nlayout: pages/home.pug\n---\n',
    'variants/plain/config/app.yaml': 'name: Plain\n',
    'variants/werkbank/config/app.yaml': 'name: Werkbank\n',
    'variants/werkbank/README.md': '# Werkbank\n\n## Usage\n\nRead.\n\n## First steps\n\nEdit.\n',
    'node_modules/@nera-static/plugin-search/views/search.js': 'export const search = 1\n',
})

/** The variant starter's `package.json` with `nera.starter` changed key by key. */
function withStarter(changes) {
    const pkg = VARIANT_STARTER['package.json']
    return { 'package.json': { ...pkg, nera: { starter: { ...pkg.nera.starter, ...changes } } } }
}

/** The variant starter's variant list with the variant at `index` changed key by key. */
function withVariant(index, changes) {
    const variants = VARIANT_STARTER['package.json'].nera.starter.variants
        .map((variant, at) => (at === index ? { ...variant, ...changes } : variant))
    return withStarter({ variants })
}

async function messages() {
    return (await report()).map(({ file, message }) => `${file}: ${message}`)
}

describe('structure/starter-tree with variants', () => {
    it('passes a starter with two consistent variants', async () => {
        writeRepo(VARIANT_STARTER)

        expect(await report()).toEqual([])
    })

    it('reports a folder under variants/ that no variant declares, once', async () => {
        writeRepo(VARIANT_STARTER, { 'variants/tresen/config/app.yaml': 'name: Tresen\n' })

        const found = await messages()

        expect(found).toHaveLength(1)
        expect(found[0]).toContain('variants/tresen: the folder "variants/tresen" belongs to no variant')
    })

    it('reports a file directly under variants/', async () => {
        writeRepo(VARIANT_STARTER, { 'variants/notes.txt': 'notes\n' })

        expect(await messages()).toEqual([
            expect.stringContaining('variants/notes.txt: "variants/notes.txt" is not a folder'),
        ])
    })

    it('reports a declared variant without its folder, once and at "variants"', async () => {
        writeRepo(VARIANT_STARTER, { 'variants/plain/config/app.yaml': null })

        const findings = await report()

        expect(findings).toHaveLength(1)
        expect(findings[0]).toMatchObject({ file: 'package.json', line: 20 })
        expect(findings[0].message).toContain('the variant "plain" has no folder "variants/plain/"')
    })

    it('reports a default that names no declared variant, and a missing default', async () => {
        writeRepo(VARIANT_STARTER, withStarter({ default: 'tresen' }))

        const findings = await report()

        expect(findings).toHaveLength(1)
        expect(findings[0]).toMatchObject({ file: 'package.json', line: 19 })
        expect(findings[0].message).toContain('"nera.starter.default" names "tresen", which is no declared variant')

        writeRepo(VARIANT_STARTER, withStarter({ default: undefined }))
        expect(await messages()).toEqual([expect.stringContaining('"nera.starter.default" is missing')])
    })

    it('reports a variant dependency missing from "dependencies"', async () => {
        writeRepo(VARIANT_STARTER, withVariant(1, { dependencies: ['@nera-static/theme-werkbank', 'left-pad'] }))

        expect(await messages()).toEqual([expect.stringContaining(
            'the variant "werkbank" names "left-pad", which is not in the package\'s "dependencies"',
        )])
    })

    it('reports an entry inside a variant folder that nera new does not copy', async () => {
        writeRepo(VARIANT_STARTER, { 'variants/werkbank/test/site.md': 'test\n' })

        expect(await messages()).toEqual([expect.stringContaining(
            'variants/werkbank/test: nera new does not copy "test" from a variant',
        )])
    })

    it('reports a malformed id once, not also its folder as undeclared', async () => {
        writeRepo(VARIANT_STARTER, {
            ...withVariant(1, { id: 'werk_bank' }),
            'variants/werkbank/config/app.yaml': null,
            'variants/werkbank/README.md': null,
            'variants/werk_bank/config/app.yaml': 'name: Werkbank\n',
        })

        expect(await messages()).toEqual([
            expect.stringContaining('"nera.starter.variants[1]".id is "werk_bank", but a variant id is lowercase'),
        ])
    })

    it('reports a duplicate id and a missing label', async () => {
        writeRepo(VARIANT_STARTER, withStarter({
            variants: [
                { id: 'plain', label: 'Plain' },
                { id: 'werkbank', label: ' ' },
                { id: 'plain', label: 'Plain again' },
            ],
        }))

        expect(await messages()).toEqual([
            expect.stringContaining('the variant "werkbank" needs a "label"'),
            expect.stringContaining('the variant id "plain" is declared twice'),
        ])
    })

    it('reports a manifest that is no list, once and without reading variants/', async () => {
        writeRepo(VARIANT_STARTER, withStarter({ variants: {} }))

        expect(await messages()).toEqual([
            expect.stringContaining('"nera.starter.variants" must be a non-empty list'),
        ])
    })

    it('reports a default without variants', async () => {
        writeRepo(STARTER, withPackage(STARTER, {
            nera: { starter: { ...STARTER['package.json'].nera.starter, default: 'plain' } },
        }))

        expect(await messages()).toEqual([expect.stringContaining(
            '"nera.starter.default" names a variant, but there is no "nera.starter.variants"',
        )])
    })

    it('reports "variants" missing from "files"', async () => {
        writeRepo(VARIANT_STARTER, withPackage(VARIANT_STARTER, { files: ['config', 'pages', 'CHANGELOG.md'] }))

        expect(await messages()).toEqual([expect.stringContaining('"files" lacks "variants"')])
    })

    it('reports "variants" in "files" without a declaration, naming the declaration', async () => {
        writeRepo(STARTER, withPackage(STARTER, { files: [...STARTER['package.json'].files, 'variants'] }))

        expect(await messages()).toEqual([expect.stringContaining(
            '"files" lists "variants", but the starter declares no "nera.starter.variants"',
        )])
    })

    it('reads nothing under variants/ without a declaration', async () => {
        writeRepo(STARTER, {
            'variants/plain/README.md': '# Plain\n',
            'variants/plain/test/x.md': 'x\n',
            'variants/plain/theme/search.js': 'export const search = 1\n',
        })

        expect(await report()).toEqual([])
    })

    it('reports a variant README whose last H2 is not "## First steps"', async () => {
        writeRepo(VARIANT_STARTER, { 'variants/werkbank/README.md': '# Werkbank\n\n## First steps\n\n## License\n' })

        const findings = await report()

        expect(findings.map(({ file, line }) => `${file}:${line}`)).toEqual(['variants/werkbank/README.md:5'])
        expect(findings[0].message).toContain('the last H2 is "## License", but it must be "## First steps"')
    })

    it('reports a plugin-view copy inside a variant folder', async () => {
        writeRepo(VARIANT_STARTER, { 'variants/plain/theme/assets/search.js': 'export const search = 1\n' })

        expect(await messages()).toEqual([expect.stringContaining(
            'variants/plain/theme/assets/search.js: the file is a copy of @nera-static/plugin-search/views/search.js',
        )])
    })
})
