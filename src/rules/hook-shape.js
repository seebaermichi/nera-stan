import { isRuntimeFile, repoFile } from '../repo-files.js'

/**
 * `nera/hook-shape`: in a plugin, the entry module declares each hook as
 * `export function <hook>({ app = {}, pagesData = [] } = {})` (or `async`), and
 * no runtime file reads its config at module scope (D8). Only the keys a hook
 * uses are destructured, since `no-unused-vars` refuses the others. `--fix` only
 * adds the missing defaults to an argument that destructures nothing but `app`
 * and `pagesData`, as in `({ app, pagesData })`; `(data)` is never rewritten (D9).
 */

/** The hooks core calls, in the order it calls them. */
export const HOOKS = Object.freeze(['getAppData', 'getMetaData', 'getAssets'])

/** Each hook argument key and the default it gets. */
const DEFAULTS = Object.freeze({ app: '{}', pagesData: '[]' })

/** Calls that read a plugin's config file. */
const CONFIG_READERS = Object.freeze(['getConfig', 'loadPluginConfig', 'loadConfig'])

const FUNCTION = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'])

export default {
    meta: {
        type: 'problem',
        fixable: 'code',
        docs: {
            description: 'Plugin hooks are exported functions that destructure their argument with defaults',
        },
        schema: [],
        messages: {
            notFunction: '`{{name}}` is exported through `{{how}}`: declare it as `export function {{name}}(…)`',
            params: '`{{name}}({{params}})` must destructure its argument with defaults, listing only the keys ' +
                'it uses: `{{name}}({{canonical}})`',
            moduleConfig: '`{{callee}}(…)` reads the config at module scope, once per import: call it inside ' +
                'the hook (or a helper the hook calls), so every build reads the current file',
        },
    },

    create(context) {
        const { kind, root = context.cwd, entry = 'index.js' } = context.settings.nera ?? {}
        const file = repoFile(root, context.filename)
        if (kind !== 'plugin' || !isRuntimeFile(file)) {
            return {}
        }
        const code = context.sourceCode

        function checkParams(name, fn) {
            const shape = paramShape(fn.params, code)
            if (shape.ok) {
                return
            }
            context.report({
                node: fn.params[0] ?? fn,
                messageId: 'params',
                data: {
                    name,
                    params: fn.params.map((param) => code.getText(param)).join(', '),
                    canonical: canonical(shape.keys ?? Object.keys(DEFAULTS)),
                },
                fix: shape.keys && code.getCommentsInside(fn.params[0]).length === 0
                    ? (fixer) => fixer.replaceText(fn.params[0], canonical(shape.keys))
                    : null,
            })
        }

        const visitors = {
            CallExpression(node) {
                const callee = calleeName(node.callee)
                if (CONFIG_READERS.includes(callee) && !insideFunction(code.getAncestors(node))) {
                    context.report({ node, messageId: 'moduleConfig', data: { callee } })
                }
            },
        }
        if (file !== entry) {
            return visitors
        }

        return {
            ...visitors,
            ExportNamedDeclaration(node) {
                for (const specifier of node.specifiers) {
                    const name = exportedName(specifier.exported)
                    if (HOOKS.includes(name)) {
                        context.report({ node: specifier, messageId: 'notFunction', data: { name, how: 'export { … }' } })
                    }
                }
                const { declaration } = node
                if (declaration?.type === 'FunctionDeclaration' && HOOKS.includes(declaration.id.name)) {
                    checkParams(declaration.id.name, declaration)
                }
                if (declaration?.type === 'VariableDeclaration') {
                    for (const declarator of declaration.declarations) {
                        const name = declarator.id.type === 'Identifier' ? declarator.id.name : null
                        if (HOOKS.includes(name)) {
                            context.report({
                                node: declarator,
                                messageId: 'notFunction',
                                data: { name, how: `export ${declaration.kind}` },
                            })
                        }
                    }
                }
            },
        }
    },
}

/**
 * Whether `params` has the hook shape: none at all, or one object pattern
 * defaulting to `{}` whose keys are `app`/`pagesData` with their defaults.
 * `keys` is set when the one obviously correct rewrite exists.
 */
function paramShape(params, code) {
    if (params.length === 0) {
        return { ok: true }
    }
    const [param] = params
    const hasDefault = param.type === 'AssignmentPattern'
    const pattern = hasDefault ? param.left : param
    if (params.length > 1 || pattern.type !== 'ObjectPattern') {
        return { ok: false }
    }
    const properties = pattern.properties.map((property) => hookKey(property, code))
    if (properties.length === 0 || properties.some((property) => property === null) ||
        (hasDefault && code.getText(param.right).replace(/\s/g, '') !== '{}')) {
        return { ok: false }
    }
    const ok = hasDefault && properties.every(({ defaulted }) => defaulted)
    return { ok, keys: properties.map(({ key }) => key) }
}

/** `app`, `app = {}`, `pagesData` or `pagesData = []` as `{ key, defaulted }`; anything else is `null`. */
function hookKey(property, code) {
    if (property.type !== 'Property' || property.computed || !property.shorthand ||
        !Object.hasOwn(DEFAULTS, property.key.name)) {
        return null
    }
    const { key: { name }, value } = property
    if (value.type === 'Identifier') {
        return { key: name, defaulted: false }
    }
    const isCanonical = value.type === 'AssignmentPattern' &&
        code.getText(value.right).replace(/\s/g, '') === DEFAULTS[name]
    return isCanonical ? { key: name, defaulted: true } : null
}

function canonical(keys) {
    return `{ ${keys.map((key) => `${key} = ${DEFAULTS[key]}`).join(', ')} } = {}`
}

function calleeName(callee) {
    if (callee.type === 'Identifier') {
        return callee.name
    }
    return callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier'
        ? callee.property.name
        : null
}

/** Static blocks and static fields run once, when the module loads, so only an instance field counts. */
function insideFunction(ancestors) {
    return ancestors.some((node) => FUNCTION.has(node.type) || (node.type === 'PropertyDefinition' && !node.static))
}

function exportedName(node) {
    return node.type === 'Identifier' ? node.name : node.value
}
