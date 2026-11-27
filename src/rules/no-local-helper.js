/**
 * `nera/no-local-helper`: a function that copies a `@nera-static/plugin-utils`
 * helper, by its name or by its shape, instead of importing it (D6). The names
 * come from `settings.nera.helpers` (see `helperNames`); a shape fires only when
 * the export it points to exists there.
 */

/** Shapes of a local helper, checked in this order; the first match is reported. */
const SHAPES = Object.freeze([
    { helper: 'isPlainObject', what: 'a plain-object check', matches: (fn, code) => isPlainObjectCheck(result(fn), code) },
    { helper: 'pageLang', what: 'the page language `meta.lang || app.lang`', matches: (fn) => isLangFallback(result(fn)) },
    { helper: 'escapeXml', what: 'XML escaping', matches: (fn, code) => escapes(fn, code, { xml: true }) },
    { helper: 'escapeHtml', what: 'HTML escaping', matches: (fn, code) => escapes(fn, code, { xml: false }) },
    { helper: 'satisfiesFloor', what: 'semver parsing', matches: (fn, code) => parsesSemver(fn, code) },
])

const ENTITY = /^&(?:amp|lt|gt|quot|apos|#0*39|#x0*27);$/
const ESCAPED_CHARACTERS = /&[^\]]*<|<[^\]]*&/
const VERSION_PATTERN = /\\d[+*]\)?\\\.\(?\\d/
const TO_NUMBER = Object.freeze(['Number', 'parseInt'])
const FUNCTION = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression'])

export default {
    meta: {
        type: 'suggestion',
        docs: {
            description: 'Import the helpers @nera-static/plugin-utils exports instead of declaring a local copy',
        },
        schema: [],
        messages: {
            localCopy: '`{{name}}` is a local copy of a @nera-static/plugin-utils helper: delete it and ' +
                "`import { {{name}} } from '{{specifier}}'`",
            handRolls: '`{{name}}` hand-rolls `{{helper}}` ({{what}}): ' +
                "`import { {{helper}} } from '{{specifier}}'` and call it instead",
        },
    },

    create(context) {
        const helpers = context.settings.nera?.helpers ?? {}
        const code = context.sourceCode
        const shapes = SHAPES.filter(({ helper }) => Object.hasOwn(helpers, helper))

        function check(id, fn) {
            if (Object.hasOwn(helpers, id.name)) {
                context.report({
                    node: id,
                    messageId: 'localCopy',
                    data: { name: id.name, specifier: helpers[id.name] },
                })
                return
            }
            const shape = shapes.find(({ matches }) => matches(fn, code))
            if (shape) {
                context.report({
                    node: id,
                    messageId: 'handRolls',
                    data: { name: id.name, helper: shape.helper, what: shape.what, specifier: helpers[shape.helper] },
                })
            }
        }

        return {
            FunctionDeclaration(node) {
                if (node.id) {
                    check(node.id, node)
                }
            },
            VariableDeclarator(node) {
                if (node.id.type === 'Identifier' && isHelperFunction(node.init)) {
                    check(node.id, node.init)
                }
            },
        }
    },
}

function isHelperFunction(node) {
    return Boolean(node) && (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression')
}

/** What a function returns when its whole body is one expression, else `null`. */
function result(fn) {
    if (fn.body.type !== 'BlockStatement') {
        return fn.body
    }
    const [only, ...rest] = fn.body.body
    return rest.length === 0 && only?.type === 'ReturnStatement' ? only.argument : null
}

/** The operands of a chain of the same logical operator(s), flattened. */
function operands(node, operators) {
    if (node?.type === 'LogicalExpression' && operators.includes(node.operator)) {
        return [...operands(node.left, operators), ...operands(node.right, operators)]
    }
    return node ? [node] : []
}

/**
 * `typeof x === 'object' && … && !Array.isArray(x)` on the same `x`, where every other
 * term only narrows the type of `x` too: a check that also tests a property of `x`
 * (`x['@context'] != null`) is a predicate of its own, not a copy of `isPlainObject`.
 */
function isPlainObjectCheck(expression, code) {
    const terms = operands(expression, ['&&'])
    const typed = terms.map(typeofObjectSubject).filter(Boolean).map((node) => code.getText(node))
    const notArrays = terms.map(notArraySubject).filter(Boolean).map((node) => code.getText(node))
    const subject = typed.find((text) => notArrays.includes(text))
    return subject !== undefined && terms.every((term) => {
        const narrowed = typeofObjectSubject(term) ?? notArraySubject(term) ?? typeGuardSubject(term)
        return narrowed !== null && code.getText(narrowed) === subject
    })
}

/** The value a type-only guard tests: `x`, `!!x`, `x !== null`, `x != null`, `!(x instanceof Y)`. */
function typeGuardSubject(node) {
    if (node.type === 'Identifier' || node.type === 'MemberExpression') {
        return node
    }
    if (node.type === 'UnaryExpression' && node.operator === '!') {
        const inner = node.argument
        if (inner.type === 'UnaryExpression' && inner.operator === '!') {
            return inner.argument
        }
        return inner.type === 'BinaryExpression' && inner.operator === 'instanceof' ? inner.left : null
    }
    if (node.type !== 'BinaryExpression' || !['!==', '!='].includes(node.operator)) {
        return null
    }
    const isNullish = (side) => (side.type === 'Literal' && side.value === null) ||
        (side.type === 'Identifier' && side.name === 'undefined')
    if (isNullish(node.right)) {
        return node.left
    }
    return isNullish(node.left) ? node.right : null
}

function typeofObjectSubject(node) {
    if (node.type !== 'BinaryExpression' || !['===', '=='].includes(node.operator)) {
        return null
    }
    const sides = [[node.left, node.right], [node.right, node.left]]
    const match = sides.find(([typed, literal]) => typed.type === 'UnaryExpression' && typed.operator === 'typeof' &&
        literal.type === 'Literal' && literal.value === 'object')
    return match ? match[0].argument : null
}

function notArraySubject(node) {
    if (node.type !== 'UnaryExpression' || node.operator !== '!' || node.argument.type !== 'CallExpression') {
        return null
    }
    const { callee, arguments: args } = node.argument
    return isMember(callee, 'isArray') && callee.object.type === 'Identifier' && callee.object.name === 'Array'
        ? args[0] ?? null
        : null
}

/** `meta.lang || app.lang` (also with `??` and a further fallback). */
function isLangFallback(expression) {
    return operands(expression, ['||', '??']).filter((node) => isMember(node, 'lang')).length >= 2
}

/** A `.replace()`/`.replaceAll()` that writes an HTML entity or matches `&` and `<` together. */
function escapes(fn, code, { xml }) {
    const nodes = descendants(fn, code)
    const escaping = nodes.some((node) => node.type === 'CallExpression' &&
        (isMember(node.callee, 'replace') || isMember(node.callee, 'replaceAll')) &&
        isEscapeCall(...node.arguments))
    if (!escaping) {
        return false
    }
    const writesApos = nodes.some((node) => node.type === 'Literal' && node.value === '&apos;')
    return writesApos === xml
}

function isEscapeCall(pattern, replacement) {
    return (replacement?.type === 'Literal' && ENTITY.test(String(replacement.value))) ||
        Boolean(pattern?.regex && ESCAPED_CHARACTERS.test(pattern.regex.pattern))
}

/** `.split('.').map(Number)` (or `parseInt`, also in a callback) or a `\d+\.\d+` regular expression. */
function parsesSemver(fn, code) {
    return descendants(fn, code).some((node) => (node.type === 'Literal' && node.regex &&
        VERSION_PATTERN.test(node.regex.pattern)) || isSplitDotsToNumbers(node, code))
}

function isSplitDotsToNumbers(node, code) {
    if (node.type !== 'CallExpression' || !isMember(node.callee, 'map')) {
        return false
    }
    const split = node.callee.object
    const splitsDots = split.type === 'CallExpression' && isMember(split.callee, 'split') &&
        split.arguments[0]?.type === 'Literal' && split.arguments[0].value === '.'
    const [mapper] = node.arguments
    const toNumber = (mapper?.type === 'Identifier' && TO_NUMBER.includes(mapper.name)) ||
        (FUNCTION.has(mapper?.type) && TO_NUMBER.some((name) => code.getText(mapper.body).includes(`${name}(`)))
    return splitsDots && toNumber
}

function isMember(node, property) {
    if (node?.type !== 'MemberExpression') {
        return false
    }
    return node.computed
        ? node.property.type === 'Literal' && node.property.value === property
        : node.property.type === 'Identifier' && node.property.name === property
}

/**
 * Every node inside `fn`'s body, without descending into a nested function
 * declaration or a function assigned to a variable: those are checked on their own.
 */
function descendants(fn, code) {
    const found = []
    const queue = [fn.body]
    while (queue.length > 0) {
        const node = queue.shift()
        found.push(node)
        for (const key of code.visitorKeys[node.type] ?? []) {
            for (const child of [node[key]].flat()) {
                if (child && typeof child.type === 'string' && !isOwnHelper(child, node)) {
                    queue.push(child)
                }
            }
        }
    }
    return found
}

function isOwnHelper(child, parent) {
    return child.type === 'FunctionDeclaration' || (parent.type === 'VariableDeclarator' && isHelperFunction(child))
}
