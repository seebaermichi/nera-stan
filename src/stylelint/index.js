import { readPackage } from '../kind.js'
import { readSettings } from '../settings.js'
import { createStylelintConfig } from './config.js'

export { CSS_PREFIX, TASTE_RULES, createStylelintConfig, customPropertyPrefixes } from './config.js'

const root = process.cwd()
const pkg = readPackage(root)

/**
 * The nera-stan stylelint config for the repo in the current directory, for editors:
 * `export { default } from '@nera-static/stan/stylelint'` in the repo's `stylelint.config.js`.
 * The `nera-stan` bin never reads that file.
 */
export default createStylelintConfig({ pkg, settings: readSettings(pkg, root) })
