import { fileURLToPath } from 'node:url'

import { escapeRegExp } from '@nera-static/plugin-utils/html'

import { BEM_HINT, CLASS_NAME } from '../bem.js'
import { kindOf } from '../kind.js'

/** The family prefix of every CSS rule id in a nera-stan report (D4). */
export const CSS_PREFIX = 'css/'

/**
 * Report ids for what stylelint reports without a rule of its own, and the config flag that
 * switches each off (`null`: nothing to switch, the runner drops a skipped finding).
 */
export const OWN_IDS = Object.freeze({
    'CssSyntaxError': { id: `${CSS_PREFIX}parse-error`, flag: null },
    '--report-needless-disables': { id: `${CSS_PREFIX}needless-disable`, flag: 'reportNeedlessDisables' },
    '--report-descriptionless-disables': {
        id: `${CSS_PREFIX}descriptionless-disable`,
        flag: 'reportDescriptionlessDisables',
    },
})

/** Absolute paths, so the config resolves the same from nera-stan, an editor or a repo's own stylelint. */
const STANDARD = fileURLToPath(import.meta.resolve('stylelint-config-standard'))
const STYLISTIC = fileURLToPath(import.meta.resolve('@stylistic/stylelint-plugin'))

/** The public tokens a theme writes from `config/theme.yaml`; every theme and plugin may use them. */
const THEME_TOKENS = 'theme'
/** A plugin's own tokens are `--nera-<plugin>-*`; a theme may set or read any plugin's. */
const PLUGIN_TOKENS = 'nera'
const NAME_SCOPE = /^@[^/]+\//
const KEBAB_REST = '[a-z0-9]+(?:-[a-z0-9]+)*'

/**
 * Rules of `stylelint-config-standard` switched off after the first run on the ten repos with
 * CSS (2026-11-27; the counts are in the spec, `4-tooling-themes.md` #3): matters of taste, plus two whose results
 * cannot be trusted, `no-descending-specificity` (false positives on component CSS) and
 * `property-no-vendor-prefix` (its fix drops `-webkit-` prefixes Safari still needs).
 */
export const TASTE_RULES = Object.freeze([
    'alpha-value-notation',
    'color-function-alias-notation',
    'color-function-notation',
    'declaration-block-single-line-max-declarations',
    'media-feature-range-notation',
    'no-descending-specificity',
    'number-max-precision',
    'property-no-vendor-prefix',
])

/**
 * The prefixes a repo's custom properties may start with (spec decision D9 (3)): the public
 * `--theme-*` tokens, plus a theme's own name (`@nera-static/theme-stack` → `stack`) and any
 * plugin's `--nera-<plugin>-*` (a theme styles plugin output through them), or a plugin's own
 * `nera-<name>` (`@nera-static/plugin-consent` → `nera-consent`). Other kinds have no prefix
 * rule: `null`.
 *
 * @param {object} pkg - The repo's parsed `package.json`.
 * @returns {string[] | null}
 */
export function customPropertyPrefixes(pkg) {
    const kind = kindOf(pkg)
    const name = typeof pkg.name === 'string' ? pkg.name.replace(NAME_SCOPE, '') : ''
    if (kind === 'theme') {
        const own = name.replace(/^(?:nera-)?theme-/, '')
        return own === '' || own === THEME_TOKENS ? [THEME_TOKENS, PLUGIN_TOKENS] : [THEME_TOKENS, own, PLUGIN_TOKENS]
    }
    if (kind === 'plugin') {
        return [THEME_TOKENS, `nera-${name.replace(/^(?:nera-)?plugin-/, '')}`]
    }
    return null
}

/**
 * Build the stylelint config nera-stan checks a repo's CSS with: `stylelint-config-standard`,
 * `@stylistic` with indent 4 and single quotes, BEM class names (D5, highlight.js's own classes
 * allowed), the `TASTE_RULES` off, and the prefixes of `customPropertyPrefixes`. A rule id
 * under `nera-stan.skip` (`css/<rule>`) is switched off.
 *
 * @param {object} options
 * @param {object} options.pkg - The repo's parsed `package.json`.
 * @param {{ skip: Record<string, string> }} [options.settings] - The repo's `nera-stan` settings.
 * @returns {object} A stylelint config object.
 */
export function createStylelintConfig({ pkg, settings = { skip: {} } }) {
    const prefixes = customPropertyPrefixes(pkg)
    const rules = {
        '@stylistic/indentation': 4,
        '@stylistic/string-quotes': 'single',
        '@stylistic/no-eol-whitespace': true,
        '@stylistic/no-missing-end-of-source-newline': true,
        'selector-class-pattern': [CLASS_NAME, {
            message: (selector) => `Expected class "${selector}" to be BEM, ${BEM_HINT}: rename the class ` +
                '(renaming a published class is a major release)',
        }],
        ...(prefixes ? { 'custom-property-pattern': customPropertyRule(prefixes) } : {}),
        ...Object.fromEntries(TASTE_RULES.map((rule) => [rule, null])),
    }

    const flags = { reportNeedlessDisables: true, reportDescriptionlessDisables: true }
    const own = Object.values(OWN_IDS)
    for (const id of Object.keys(settings.skip).filter((key) => key.startsWith(CSS_PREFIX))) {
        const special = own.find((entry) => entry.id === id)
        if (special === undefined) {
            rules[id.slice(CSS_PREFIX.length)] = null
        } else if (special.flag !== null) {
            flags[special.flag] = false
        }
    }

    return { extends: [STANDARD], plugins: [STYLISTIC], ...flags, rules }
}

function customPropertyRule(prefixes) {
    const pattern = new RegExp(`^(?:${prefixes.map(escapeRegExp).join('|')})-${KEBAB_REST}$`)
    const allowed = prefixes.map((prefix) => `"--${prefix}-*"`).join(' or ')
    return [pattern, {
        message: (property) => `Expected custom property "${property}" to start with ${allowed}, ` +
            'lower case, words joined by "-": rename it, or move a value meant for sites into "--theme-*"',
    }]
}
