import { existsSync } from 'node:fs'
import path from 'node:path'

import { packageExports } from './helper-names.js'

/** The package whose exports `nera/test-helpers` protects (D7). */
export const TEST_UTILS = '@nera-static/test-utils'

/**
 * The helper functions of `@nera-static/test-utils`, as its API lists them
 * (spec `3-tests.md` §4.5), shipped so the rule works before a repo installs it.
 */
export const KNOWN_TEST_HELPERS = Object.freeze([
    'tempDir',
    'writeFiles',
    'makeSite',
    'buildSite',
    'useSiteCwd',
    'captureConsole',
    'readPublic',
    'nera',
    'scaffoldStarter',
    'expectCleanBuild',
    'listFiles',
    'parseYaml',
    'loadYaml',
    'frontmatter',
    'jsonLd',
    'countTags',
    'tags',
    'elementByClass',
    'attr',
    'stripTags',
    'contrast',
    'publishTemplateSuite',
])

/**
 * The helper names `nera/test-helpers` knows: the shipped list unioned with the
 * exports of the `@nera-static/test-utils` installed in the checked repo's
 * `node_modules` (D7). Files are parsed, never imported.
 *
 * @param {object} options
 * @param {string} options.root - The checked repo's root directory.
 * @returns {Record<string, string>} Each helper name mapped to the import specifier that
 *     provides it; the installed copy wins over the shipped list.
 */
export function testHelperNames({ root }) {
    const shipped = Object.fromEntries(KNOWN_TEST_HELPERS.map((name) => [name, TEST_UTILS]))
    const installed = path.join(root, 'node_modules', ...TEST_UTILS.split('/'))
    return existsSync(path.join(installed, 'package.json'))
        ? { ...shipped, ...packageExports(installed) }
        : shipped
}
