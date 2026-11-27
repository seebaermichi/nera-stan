import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { KINDS, detectKind, kindOf } from '../src/kind.js'

let root

beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'nera-stan-kind-'))
})

afterEach(() => {
    rmSync(root, { recursive: true, force: true })
})

function writePackage(content) {
    writeFileSync(path.join(root, 'package.json'), typeof content === 'string' ? content : JSON.stringify(content))
}

function thrownBy(fn) {
    try {
        fn()
    } catch (error) {
        return error
    }
    throw new Error('expected the call to throw')
}

describe('detectKind', () => {
    it.each([
        ['core', { name: '@nera-static/core' }],
        ['starter', { name: '@nera-static/starter-blog', nera: { starter: { label: 'Blog' } } }],
        ['theme', { name: '@nera-static/theme-stack', nera: { generator: '>=4.15.0' } }],
        ['plugin', { name: '@nera-static/plugin-tags' }],
        ['site', { name: 'nera-website', dependencies: { '@nera-static/nera': '^1.6.0' } }],
        ['tool', { name: '@nera-static/validate' }],
    ])('detects %s', (kind, pkg) => {
        writePackage(pkg)
        expect(detectKind(root)).toBe(kind)
    })

    it('covers every kind it exports', () => {
        expect(KINDS).toEqual(['core', 'starter', 'theme', 'plugin', 'site', 'tool'])
    })

    it('throws a message naming the missing package.json', () => {
        expect(() => detectKind(root)).toThrow(/package\.json not found: run nera-stan in a repo's root/)
    })

    it('throws a message naming invalid JSON', () => {
        writePackage('{ "name": ')
        expect(() => detectKind(root)).toThrow(/package\.json is not valid JSON/)
        expect(thrownBy(() => detectKind(root)).cause).toBeInstanceOf(SyntaxError)
    })

    it.each([['null'], ['[]'], ['"plugin"']])('rejects %s as a manifest', (text) => {
        writePackage(text)
        expect(() => detectKind(root)).toThrow(/package\.json must hold a JSON object/)
    })

    it('throws when package.json cannot be read', () => {
        mkdirSync(path.join(root, 'package.json'))
        expect(() => detectKind(root)).toThrow(/package\.json cannot be read \(EISDIR\)/)
    })
})

describe('kindOf precedence', () => {
    it('takes a theme by nera.generator without a theme- name', () => {
        expect(kindOf({ name: 'my-theme', nera: { generator: '>=4.6.0' } })).toBe('theme')
    })

    it('takes a starter before its nera.generator field', () => {
        expect(kindOf({ name: '@nera-static/starter-x', nera: { starter: {}, generator: '>=4.0.0' } })).toBe('starter')
    })

    it('counts plugin-utils as a tool, not a plugin', () => {
        expect(kindOf({ name: '@nera-static/plugin-utils' })).toBe('tool')
    })

    it('takes a scoped package that depends on the CLI as its own kind, not a site', () => {
        expect(kindOf({ name: '@nera-static/theme-blog', dependencies: { '@nera-static/nera': '^1.0.0' } }))
            .toBe('theme')
        expect(kindOf({ name: '@nera-static/mcp', dependencies: { '@nera-static/nera': '^1.0.0' } })).toBe('tool')
    })

    it('detects a site by a devDependency on the CLI', () => {
        expect(kindOf({ name: 'my-site', devDependencies: { '@nera-static/nera': '^1.0.0' } })).toBe('site')
    })

    it('takes an unscoped package without the CLI, or without a name, as a tool', () => {
        expect(kindOf({ name: 'nera-website' })).toBe('tool')
        expect(kindOf({})).toBe('tool')
    })

    it('ignores a nera field that is not an object', () => {
        expect(kindOf({ name: 'x', nera: 'starter' })).toBe('tool')
    })

    it.each([
        ['a null nera field', { name: 'x', nera: null }],
        ['an array nera field', { name: 'x', nera: [{ starter: {} }] }],
        ['null dependencies', { name: 'x', dependencies: null }],
        ['array dependencies', { name: 'x', dependencies: ['@nera-static/nera'] }],
    ])('takes a manifest with %s as a tool', (_label, pkg) => {
        expect(kindOf(pkg)).toBe('tool')
    })

    it('does not take a plugin-like name outside the scope as a plugin', () => {
        expect(kindOf({ name: 'plugin-tags' })).toBe('tool')
    })
})
