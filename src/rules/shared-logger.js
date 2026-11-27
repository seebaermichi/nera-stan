import { isRuntimeFile, repoFile } from '../repo-files.js'
import { globalReferences } from './scope.js'

/**
 * `nera/shared-logger`: plugin runtime code logs through the shared logger of
 * `@nera-static/plugin-utils`, never through a bare `console.*` call (D8). Plugins
 * only; tests, `bin/`, `scripts/`, `views/` and `assets/` are not runtime code.
 */

const LOGGER = 'createLogger'
const LOGGER_SPECIFIER = '@nera-static/plugin-utils/log'

export default {
    meta: {
        type: 'suggestion',
        docs: {
            description: 'Log through createLogger from @nera-static/plugin-utils in plugin runtime code',
        },
        schema: [],
        messages: {
            bareConsole: '`console.{{method}}` in plugin runtime code: ' +
                "`import { createLogger } from '{{specifier}}'`, create one logger with " +
                "`createLogger('{{name}}')` and call its `warn`/`info` instead",
        },
    },

    create(context) {
        const { kind, root = context.cwd, name = 'plugin-<name>', helpers = {} } = context.settings.nera ?? {}
        if (kind !== 'plugin' || !isRuntimeFile(repoFile(root, context.filename))) {
            return {}
        }
        const specifier = helpers[LOGGER] ?? LOGGER_SPECIFIER
        const loggerName = name.replace(/^@nera-static\//, '')

        return {
            'Program:exit'(program) {
                for (const reference of globalReferences(context.sourceCode.getScope(program), 'console')) {
                    const { parent } = reference.identifier
                    if (parent.type === 'MemberExpression' && parent.object === reference.identifier) {
                        context.report({
                            node: parent,
                            messageId: 'bareConsole',
                            data: { method: memberName(parent), specifier, name: loggerName },
                        })
                    }
                }
            },
        }
    },
}

function memberName(member) {
    if (!member.computed && member.property.type === 'Identifier') {
        return member.property.name
    }
    return member.property.type === 'Literal' ? String(member.property.value) : '[…]'
}
