import { isTestFile, repoFile } from '../repo-files.js'
import { TEST_UTILS } from '../test-helper-names.js'
import { globalReferences } from './scope.js'

/**
 * The test rules (D8): in test files of every kind (`test/**` and `*.test.js`)
 * and nowhere else, tests neither move nor depend on the cwd, name what the code
 * does, and take their helpers from `@nera-static/test-utils`. None of them fixes
 * (D9): every rewrite needs a choice the rule cannot make.
 */

const PATH_MODULES = Object.freeze(['path', 'node:path'])
const PROCESS_MODULES = Object.freeze(['process', 'node:process'])

/** The functions vitest registers a suite or a test with. */
const TEST_FUNCTIONS = Object.freeze(['describe', 'suite', 'it', 'test', 'bench'])

/** Modifiers that return a new test function instead of taking the title themselves. */
const TITLE_LATER = Object.freeze(['each', 'for', 'extend', 'skipIf', 'runIf', 'scoped'])

const SHOULD = /^\s*should\b/i
const ABSOLUTE = /^(?:\/|[A-Za-z]:[\\/]|\\\\)/
const SHOWN_TITLE = 60

const FUNCTION = new Set(['ArrowFunctionExpression', 'FunctionExpression'])

/** Whether the rule's file is a test of the checked repo. */
function inTests(context) {
    const { root = context.cwd } = context.settings.nera ?? {}
    return isTestFile(repoFile(root, context.filename))
}

const testNoChdir = {
    meta: {
        type: 'problem',
        docs: { description: 'Tests never change the working directory' },
        schema: [],
        messages: {
            chdir: '`process.chdir` in a test moves the cwd of every test in the worker: pass the code under ' +
                "test its root instead, or `import { useSiteCwd } from '{{specifier}}'`, which stubs " +
                '`process.cwd()` and restores it',
        },
    },

    create(context) {
        if (!inTests(context)) {
            return {}
        }
        const code = context.sourceCode
        const report = (node) => context.report({ node, messageId: 'chdir', data: { specifier: TEST_UTILS } })
        const reportMembers = (references) => {
            for (const { identifier } of references) {
                if (isMemberOf(identifier, 'chdir')) {
                    report(identifier.parent)
                }
            }
        }

        return {
            ImportDeclaration(node) {
                if (!PROCESS_MODULES.includes(node.source.value)) {
                    return
                }
                for (const specifier of node.specifiers) {
                    const [variable] = code.getDeclaredVariables(specifier)
                    if (specifier.type !== 'ImportSpecifier') {
                        reportMembers(variable.references)
                    } else if (importedName(specifier) === 'chdir') {
                        variable.references.forEach(({ identifier }) => report(identifier))
                    }
                }
            },
            'Program:exit'(program) {
                reportMembers(globalReferences(code.getScope(program), 'process'))
            },
        }
    },
}

const testNoCwdPath = {
    meta: {
        type: 'problem',
        docs: { description: 'Tests anchor paths at their own file or a root they own, never at the cwd' },
        schema: [],
        messages: {
            cwdPath: '`{{call}}` resolves against the cwd, so the test passes only when vitest runs from the ' +
                "repo root: anchor it at the test file with `fileURLToPath(new URL('…', import.meta.url))`, or " +
                'pass a root the test owns as the first argument',
        },
    },

    create(context) {
        if (!inTests(context)) {
            return {}
        }
        const code = context.sourceCode

        return {
            CallExpression(node) {
                const [first] = node.arguments
                if (!isRelativePath(first) || !isPathResolve(node.callee, code.getScope(node))) {
                    return
                }
                context.report({
                    node,
                    messageId: 'cwdPath',
                    data: { call: `${code.getText(node.callee)}(${code.getText(first)}${node.arguments.length > 1 ? ', …' : ''})` },
                })
            },
        }
    },
}

const testName = {
    meta: {
        type: 'suggestion',
        docs: { description: 'Test and suite names state what the code does, without "should"' },
        schema: [],
        messages: {
            should: '`{{fn}}` title "{{title}}" starts with "should": state what the code does ' +
                '("copies the assets", not "should copy the assets")',
        },
    },

    create(context) {
        if (!inTests(context)) {
            return {}
        }

        return {
            CallExpression(node) {
                const fn = testFunction(node.callee)
                const title = fn && leadingText(node.arguments[0])
                if (title === null || title === undefined || !SHOULD.test(title)) {
                    return
                }
                const shown = title.trim()
                context.report({
                    node: node.arguments[0],
                    messageId: 'should',
                    data: { fn, title: shown.length > SHOWN_TITLE ? `${shown.slice(0, SHOWN_TITLE)}…` : shown },
                })
            },
        }
    },
}

const testHelpers = {
    meta: {
        type: 'suggestion',
        docs: { description: 'Tests import their helpers from @nera-static/test-utils instead of defining copies' },
        schema: [],
        messages: {
            localHelper: '`{{name}}` in a test redefines a {{package}} helper: delete it and ' +
                "`import { {{name}} } from '{{specifier}}'`",
        },
    },

    create(context) {
        const helpers = context.settings.nera?.testHelpers ?? {}
        if (!inTests(context)) {
            return {}
        }

        function check(id) {
            if (Object.hasOwn(helpers, id.name)) {
                context.report({
                    node: id,
                    messageId: 'localHelper',
                    data: { name: id.name, package: TEST_UTILS, specifier: helpers[id.name] },
                })
            }
        }

        return {
            FunctionDeclaration(node) {
                if (node.id) {
                    check(node.id)
                }
            },
            VariableDeclarator(node) {
                if (node.id.type === 'Identifier' && FUNCTION.has(node.init?.type)) {
                    check(node.id)
                }
            },
        }
    },
}

export default {
    'test-no-chdir': testNoChdir,
    'test-no-cwd-path': testNoCwdPath,
    'test-name': testName,
    'test-helpers': testHelpers,
}

/** Whether `identifier` is the object of a `.property` (or `['property']`) access. */
function isMemberOf(identifier, property) {
    const { parent } = identifier
    return parent.type === 'MemberExpression' && parent.object === identifier && propertyName(parent) === property
}

function propertyName(member) {
    if (!member.computed && member.property.type === 'Identifier') {
        return member.property.name
    }
    return member.property.type === 'Literal' ? member.property.value : null
}

function importedName(specifier) {
    return specifier.imported.type === 'Identifier' ? specifier.imported.name : specifier.imported.value
}

/** A string or a template literal whose leading text is a relative path. */
function isRelativePath(node) {
    const text = leadingText(node)
    if (typeof text !== 'string') {
        return false
    }
    // `''` resolves to the cwd itself; an empty start before `${root}` or `+ root` says nothing.
    const whole = node.type === 'Literal' || (node.type === 'TemplateLiteral' && node.expressions.length === 0)
    return !ABSOLUTE.test(text) && (whole || text !== '')
}

/**
 * The text a title or path starts with: a string, the first part of a template
 * literal, or the left end of a `+` concatenation; `null` when it starts with
 * something else.
 */
function leadingText(node) {
    if (node?.type === 'Literal') {
        return typeof node.value === 'string' ? node.value : null
    }
    if (node?.type === 'TemplateLiteral') {
        return node.quasis[0].value.cooked
    }
    if (node?.type === 'BinaryExpression' && node.operator === '+') {
        return leadingText(node.left)
    }
    return null
}

/** `path.resolve` (default or namespace import, or `require`) or a `resolve` imported from `node:path`. */
function isPathResolve(callee, scope) {
    if (callee.type === 'Identifier') {
        const def = definition(scope, callee.name)
        return def?.type === 'ImportBinding' && def.node.type === 'ImportSpecifier' &&
            importedName(def.node) === 'resolve' && PATH_MODULES.includes(def.parent.source.value)
    }
    if (callee.type !== 'MemberExpression' || callee.object.type !== 'Identifier' || propertyName(callee) !== 'resolve') {
        return false
    }
    const def = definition(scope, callee.object.name)
    if (def?.type === 'ImportBinding') {
        return def.node.type !== 'ImportSpecifier' && PATH_MODULES.includes(def.parent.source.value)
    }
    return def?.type === 'Variable' && isRequireOf(def.node.init, PATH_MODULES)
}

function isRequireOf(node, modules) {
    return node?.type === 'CallExpression' && node.callee.type === 'Identifier' && node.callee.name === 'require' &&
        node.arguments[0]?.type === 'Literal' && modules.includes(node.arguments[0].value)
}

/** The first definition of the variable `name` visible from `scope`. */
function definition(scope, name) {
    for (let current = scope; current; current = current.upper) {
        const variable = current.set.get(name)
        if (variable) {
            return variable.defs[0] ?? null
        }
    }
    return null
}

/**
 * The name of the vitest function a call registers a suite or test with, when
 * the call itself takes the title: `it(…)`, `test.skip(…)`, `describe.concurrent.only(…)`
 * and the call `it.each(table)` returns; `it.each(table)` itself does not.
 */
function testFunction(callee) {
    let node = callee
    if (node.type === 'MemberExpression' && TITLE_LATER.includes(propertyName(node))) {
        return null
    }
    while (node.type === 'MemberExpression' || node.type === 'CallExpression' ||
        node.type === 'TaggedTemplateExpression') {
        node = node.type === 'MemberExpression' ? node.object : node.type === 'CallExpression' ? node.callee : node.tag
    }
    return node.type === 'Identifier' && TEST_FUNCTIONS.includes(node.name) ? node.name : null
}
