/** One lower-case word, as BEM names are written in this fleet. */
const WORD = '[a-z0-9]+'
const NAME = `[a-z][a-z0-9]*(?:-${WORD})*`
const PART = `${WORD}(?:-${WORD})*`

/**
 * A BEM class name (D5): `block(-word)*`, then an optional `__element(-word)*`, then an
 * optional `--modifier(-word)*`, all lower case, e.g. `tag-cloud__item--active`. Used by
 * stylelint's `selector-class-pattern` and by `pug/class-pattern`.
 */
export const BEM_CLASS = new RegExp(`^${NAME}(?:__${PART})?(?:--${PART})?$`)

/** How a BEM class is written, for the messages that reject one. */
export const BEM_HINT = 'block__element--modifier in lower case, words joined by "-" (e.g. "tag-cloud__item--active")'

/**
 * Whether `name` is a BEM class name.
 *
 * @param {string} name - A class name without the leading `.`.
 * @returns {boolean}
 */
export function isBemClass(name) {
    return BEM_CLASS.test(name)
}

/**
 * The classes highlight.js writes into its output: `hljs-<scope>` (with `_` inside, as
 * `hljs-built_in`) and its sub-scope classes, a word followed by `_` (`class_`, `function_`,
 * `inherited__`). They are highlight.js's names, not this fleet's, so CSS that styles
 * highlighted code may use them.
 */
export const HIGHLIGHT_JS_CLASS = /^(?:hljs-[a-z0-9_-]+|[a-z]+_+)$/

/** A class name nera-stan accepts: BEM, or one of highlight.js's. */
export const CLASS_NAME = new RegExp(`(?:${BEM_CLASS.source})|(?:${HIGHLIGHT_JS_CLASS.source})`)
