import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { CONFIG_KEY, SETTINGS_KEYS, VARIANTS, assertKnownRules, isExportName, readSettings } from '../src/settings.js'

const ROOT = path.join(path.sep, 'repo')
const FILE = path.join(ROOT, 'package.json')

function settingsOf(own) {
    return readSettings({ name: 'x', [CONFIG_KEY]: own }, ROOT)
}

function pluginSettingsOf(own) {
    return readSettings({ name: '@nera-static/plugin-x', [CONFIG_KEY]: own }, ROOT)
}

function thrownBy(fn) {
    try {
        fn()
    } catch (error) {
        return error
    }
    throw new Error('expected the call to throw')
}

describe('readSettings', () => {
    it('returns empty settings without a nera-stan key', () => {
        expect(readSettings({ name: 'x' }, ROOT)).toEqual({
            ignores: [],
            variants: {},
            skip: {},
            nested: null,
            configless: null,
            exports: {},
        })
    })

    it('returns the ignores and the skip reasons', () => {
        const settings = settingsOf({ ignores: ['test/markup/'], skip: { 'no-var': 'generated code' } })
        expect(settings).toEqual({
            ignores: ['test/markup/'],
            variants: {},
            skip: { 'no-var': 'generated code' },
            nested: null,
            configless: null,
            exports: {},
        })
    })

    it('names the variants the inventory lists', () => {
        expect(VARIANTS).toEqual({
            '.github/workflows/test.yml': ['image-cache', 'windows-smoke', 'dist-check', 'validate-templates'],
            '.github/workflows/publish.yml': ['image-cache', 'desktop-release', 'validate-templates'],
            '.github/dependabot.yml': ['chokidar-major', 'plugin-floors'],
        })
        expect(SETTINGS_KEYS).toEqual(['ignores', 'variants', 'skip', 'nested', 'configless', 'exports'])
    })

    it('returns a named variant', () => {
        expect(settingsOf({ variants: { '.github/workflows/test.yml': 'image-cache' } }).variants)
            .toEqual({ '.github/workflows/test.yml': 'image-cache' })
    })

    it('rejects a variant name the file does not have', () => {
        expect(thrownBy(() => settingsOf({ variants: { '.github/dependabot.yml': 'image-cache' } })).message).toBe(
            `${FILE}: "nera-stan.variants" sets ".github/dependabot.yml" to "image-cache": ` +
            'use one of "chokidar-major", "plugin-floors"',
        )
    })

    it.each([
        ['a string', 'test/markup/'],
        ['null', null],
        ['ignores as a string', { ignores: 'test/markup/' }],
        ['an empty glob', { ignores: [''] }],
    ])('rejects %s with the ignores hint', (_label, own) => {
        expect(thrownBy(() => settingsOf(own)).message).toBe(
            `${FILE}: "nera-stan" must be an object whose "ignores" is a list of globs relative to the repo root, ` +
            'e.g. { "nera-stan": { "ignores": ["test/markup/"] } }',
        )
    })

    it('rejects an unknown key and names the allowed ones', () => {
        expect(thrownBy(() => settingsOf({ ignore: [], skips: {} })).message).toBe(
            `${FILE}: "nera-stan" allows only the keys "ignores", "variants", "skip", "nested", ` +
            '"configless", "exports", not "ignore", "skips": rename or remove them',
        )
    })

    it('returns the reason of a nested package', () => {
        expect(settingsOf({ nested: 'the file service of a larger repo' }).nested)
            .toBe('the file service of a larger repo')
    })

    it.each([
        ['an empty reason', ''],
        ['a blank reason', '  '],
        ['a reason that is no string', true],
    ])('rejects nested with %s', (_label, nested) => {
        expect(thrownBy(() => settingsOf({ nested })).message).toBe(
            `${FILE}: "nera-stan.nested" must give the reason as a non-empty string, ` +
            'e.g. "the file service of the nera-pro repo, whose CI and hooks cover it"',
        )
    })

    it('returns the reason a plugin has no config file', () => {
        expect(pluginSettingsOf({ configless: 'set up in frontmatter only' }).configless)
            .toBe('set up in frontmatter only')
    })

    it.each([
        ['an empty reason', ''],
        ['a blank reason', '  '],
        ['true instead of a reason', true],
    ])('rejects configless with %s', (_label, configless) => {
        expect(thrownBy(() => pluginSettingsOf({ configless })).message).toBe(
            `${FILE}: "nera-stan.configless" must give the reason as a non-empty string, ` +
            'e.g. "stacks are set up in frontmatter only, so there is no config file to ship"',
        )
    })

    it('returns the entry exports beside the hooks with their reasons', () => {
        expect(pluginSettingsOf({ exports: { slugifyTag: 'public API since 3.0.0' } }).exports)
            .toEqual({ slugifyTag: 'public API since 3.0.0' })
    })

    it.each([
        ['a list', ['slugifyTag']],
        ['a string', 'slugifyTag'],
        ['null', null],
    ])('rejects exports that are %s', (_label, exports) => {
        expect(thrownBy(() => pluginSettingsOf({ exports })).message).toBe(
            `${FILE}: "nera-stan.exports" must be an object of export name → reason, ` +
            'e.g. { "slugifyTag": "<why the entry exports it beside the hooks>" }',
        )
    })

    it.each([
        ['an empty reason', ''],
        ['a blank reason', '  '],
        ['a reason that is no string', true],
    ])('rejects an export with %s', (_label, reason) => {
        expect(thrownBy(() => pluginSettingsOf({ exports: { slugifyTag: reason } })).message).toBe(
            `${FILE}: "nera-stan.exports" names "slugifyTag" without a reason: give the reason as a non-empty string`,
        )
    })

    it.each([
        ['the made-up name of a wildcard re-export', '* from \'./src/tags.js\''],
        ['a bare star', '*'],
        ['an empty name', ''],
        ['a name with a space', 'slugify tag'],
        ['a name that starts with a digit', '1slug'],
        ['a member path', 'tags.slugify'],
    ])('rejects %s as a key under exports', (_label, name) => {
        expect(thrownBy(() => pluginSettingsOf({ exports: { slugifyTag: 'public API', [name]: 'api' } })).message)
            .toBe(
                `${FILE}: "nera-stan.exports" names ${JSON.stringify(name)}, which is no export name: ` +
                'a key is the name of one export (a JavaScript identifier), ' +
                'so a wildcard re-export is listed name by name',
            )
    })

    it('rejects default as a key under exports, also without a reason', () => {
        const message = `${FILE}: "nera-stan.exports" names "default", but a plugin entry has no default export ` +
            '(core calls the hooks by name): remove the entry and export the value by name'

        expect(thrownBy(() => pluginSettingsOf({ exports: { default: 'the plugin object' } })).message).toBe(message)
        expect(thrownBy(() => pluginSettingsOf({ exports: { default: '' } })).message).toBe(message)
    })

    it.each(['slugifyTag', '_private', '$el', 'größe', 'Default', 'a1'])('takes %s as an export name', (name) => {
        expect(isExportName(name)).toBe(true)
        expect(pluginSettingsOf({ exports: { [name]: 'public API' } }).exports).toEqual({ [name]: 'public API' })
    })

    it('rejects configless and exports in a repo that is no plugin', () => {
        expect(thrownBy(() => settingsOf({ configless: 'no config', exports: { helper: 'public' } })).message).toBe(
            `${FILE}: "nera-stan" allows "configless", "exports" only in a plugin repo, ` +
            'and this is a tool: remove them',
        )
        expect(thrownBy(() => readSettings({
            name: '@nera-static/theme-x',
            [CONFIG_KEY]: { exports: {} },
        }, ROOT)).message).toBe(
            `${FILE}: "nera-stan" allows "exports" only in a plugin repo, and this is a theme: remove it`,
        )
    })

    it('rejects variants that are not an object', () => {
        expect(thrownBy(() => settingsOf({ variants: ['test.yml'] })).message)
            .toMatch(/"nera-stan\.variants" must be an object of canonical file → variant name/)
    })

    it('rejects a variant for a file without variants', () => {
        expect(thrownBy(() => settingsOf({ variants: { '.editorconfig': 'tabs' } })).message).toBe(
            `${FILE}: "nera-stan.variants" names ".editorconfig", which has no variants: remove the entry; ` +
            'files with variants: ".github/workflows/test.yml", ".github/workflows/publish.yml", ' +
            '".github/dependabot.yml"',
        )
    })

    it('rejects skip that is not an object', () => {
        expect(thrownBy(() => settingsOf({ skip: ['no-var'] })).message)
            .toMatch(/"nera-stan\.skip" must be an object of rule id → reason/)
    })

    it.each([
        ['an empty reason', ''],
        ['a blank reason', '  '],
        ['a reason that is no string', true],
    ])('rejects a skip with %s', (_label, reason) => {
        expect(thrownBy(() => settingsOf({ skip: { 'no-var': reason } })).message).toBe(
            `${FILE}: "nera-stan.skip" skips "no-var" without a reason: give the reason as a non-empty string`,
        )
    })
})

describe('assertKnownRules', () => {
    it('accepts skipped rule ids that a check reports', () => {
        const settings = settingsOf({ skip: { 'no-var': 'legacy' } })
        expect(() => assertKnownRules(settings, ['no-var', 'prefer-const'], ROOT)).not.toThrow()
    })

    it('rejects a skipped rule id no check reports', () => {
        const settings = settingsOf({ skip: { 'no-var': 'legacy', 'css/made-up': 'typo', 'pug/nope': 'typo' } })
        expect(thrownBy(() => assertKnownRules(settings, ['no-var'], ROOT)).message).toBe(
            `${FILE}: "nera-stan.skip" names rule ids no check reports, "css/made-up", "pug/nope": ` +
            'use a rule id exactly as a nera-stan report line prints it, or remove the entry',
        )
    })
})
