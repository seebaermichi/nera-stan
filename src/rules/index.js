import { fileURLToPath } from 'node:url'

import { readPackage } from '../kind.js'
import noLocalHelper from './no-local-helper.js'

const { name, version } = readPackage(fileURLToPath(new URL('../..', import.meta.url)))

/**
 * The Nera ESLint plugin, registered as `nera`, so its rules read `nera/<rule>`
 * (D8). Rules take their repo context from `settings.nera`, which `createConfig`
 * fills in.
 */
export default {
    meta: { name, version },
    rules: {
        'no-local-helper': noLocalHelper,
    },
}
