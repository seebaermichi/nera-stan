import { realpathSync } from 'node:fs'

import { isInside } from '@nera-static/plugin-utils/urls'
import { ESLint } from 'eslint'

import { ignoreConfigs } from './config.js'

/**
 * Lets ESLint find files without parsing them: no code block, no message.
 * ESLint is used only to list the files, so `.gitignore`, `ALWAYS_IGNORED` and
 * `nera-stan.ignores` mean the same for every check that lists its files here.
 */
const LIST_ONLY = Object.freeze({ preprocess: () => [], postprocess: () => [] })

/**
 * The repo's files that match `pattern` and are not ignored, as absolute paths. A file
 * whose real path lies outside the repo (a symlink out of it) is left out.
 *
 * @param {{ root: string, settings: { ignores: string[] } }} context - The checked repo and its settings.
 * @param {string} pattern - A glob relative to the repo root, e.g. `**\/*.pug`.
 * @returns {Promise<string[]>}
 */
export async function listFiles({ root, settings }, pattern) {
    const eslint = new ESLint({
        cwd: root,
        overrideConfigFile: true,
        overrideConfig: [
            ...ignoreConfigs({ root, settings }),
            { name: 'nera-stan/list-files', files: [pattern], processor: LIST_ONLY },
        ],
        errorOnUnmatchedPattern: false,
    })
    const realRoot = realpathSync(root)
    return (await eslint.lintFiles([pattern]))
        .map((result) => result.filePath)
        .filter((file) => isInside(realRoot, realpathSync(file), { self: false }))
}
