import { createConfig } from './eslint/config.js'

export { ALWAYS_IGNORED, CONFIG_KEY, createConfig } from './eslint/config.js'
export { KINDS, detectKind, kindOf } from './kind.js'

/**
 * The nera-stan ESLint config for the repo in the current directory, for
 * editors: `export default [...nera]` in the repo's `eslint.config.js`.
 */
export default createConfig()
