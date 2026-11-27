import { fileURLToPath } from 'node:url'

import { readPackage } from '../kind.js'
import hookShape from './hook-shape.js'
import noCopiedFrom from './no-copied-from.js'
import noLocalHelper from './no-local-helper.js'
import sharedLogger from './shared-logger.js'
import testRules from './test-rules.js'

const { name, version } = readPackage(fileURLToPath(new URL('../..', import.meta.url)))

/**
 * The Nera ESLint plugin, registered as `nera`, so its rules read `nera/<rule>`
 * (D8). Rules take their repo context from `settings.nera`, which `createConfig`
 * fills in.
 */
export default {
    meta: { name, version },
    rules: {
        'hook-shape': hookShape,
        'no-copied-from': noCopiedFrom,
        'no-local-helper': noLocalHelper,
        'shared-logger': sharedLogger,
        ...testRules,
    },
}
