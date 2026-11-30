import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { CONFIG_KEY, SETTINGS_KEYS, VARIANTS, assertKnownRules, readSettings } from '../src/settings.js'

const ROOT = path.join(path.sep, 'repo')
const FILE = path.join(ROOT, 'package.json')

function settingsOf(own) {
    return readSettings({ name: 'x', [CONFIG_KEY]: own }, ROOT)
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
        expect(readSettings({ name: 'x' }, ROOT)).toEqual({ ignores: [], variants: {}, skip: {}, nested: null })
    })

    it('returns the ignores and the skip reasons', () => {
        const settings = settingsOf({ ignores: ['test/markup/'], skip: { 'no-var': 'generated code' } })
        expect(settings).toEqual({
            ignores: ['test/markup/'],
            variants: {},
            skip: { 'no-var': 'generated code' },
            nested: null,
        })
    })

    it('names the variants the inventory lists', () => {
        expect(VARIANTS).toEqual({
            '.github/workflows/test.yml': ['image-cache', 'windows-smoke', 'dist-check', 'validate-templates'],
            '.github/workflows/publish.yml': ['image-cache', 'desktop-release', 'validate-templates'],
            '.github/dependabot.yml': ['chokidar-major'],
        })
        expect(SETTINGS_KEYS).toEqual(['ignores', 'variants', 'skip', 'nested'])
    })

    it('returns a named variant', () => {
        expect(settingsOf({ variants: { '.github/workflows/test.yml': 'image-cache' } }).variants)
            .toEqual({ '.github/workflows/test.yml': 'image-cache' })
    })

    it('rejects a variant name the file does not have', () => {
        expect(thrownBy(() => settingsOf({ variants: { '.github/dependabot.yml': 'image-cache' } })).message).toBe(
            `${FILE}: "nera-stan.variants" sets ".github/dependabot.yml" to "image-cache": use one of "chokidar-major"`,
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
            'not "ignore", "skips": rename or remove them',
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
