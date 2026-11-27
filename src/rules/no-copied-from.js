import { isPublished, repoFile } from '../repo-files.js'

/**
 * `nera/no-copied-from`: no comment that marks code as a copy of another repo's,
 * in any kind and any file, and no reference to the local-only roadmap specs in a
 * comment or string of a file `npm publish` ships (D8).
 */

/**
 * The note up to the end of its sentence or an opening parenthesis; a dot inside a path does not end it.
 * Only a copy of code counts, so what follows "from" must name a source of code: a package, repo or
 * Nera package name (`@nera-static/…`, `nera-…`, `plugin-…`, `theme-…`, `starter-…`, core, validate,
 * generator), a path or a `.js` file, or "the <name> plugin|theme|starter|repo|package". Prose such as
 * "values copied from language `from`" or "bytes copied from the source" describes what code does.
 */
const COPIED = new RegExp(
    '\\bcopied\\s+(?:verbatim\\s+)?from[\\s*]+(?:the\\s+)?' +
    '(?:`?(?:@nera-static\\/|\\.{1,2}\\/|nera\\b|nera-|plugin-|theme-|starter-|generator\\b|core\\b|validate\\b|' +
    '[\\w-]+\\/|[\\w-]+\\.[cm]?js\\b)|[\\w-]+\\s+(?:plugin|theme|starter|repo|package)\\b)' +
    '(?:[^\\n();.]|\\.(?=\\S))*',
    'i',
)
const SPEC = /\bROADMAP[\w.-]*/

export default {
    meta: {
        type: 'suggestion',
        docs: {
            description: 'No "copied from" notes, and no references to the local-only roadmap specs in published files',
        },
        schema: [],
        messages: {
            copied: 'comment "{{text}}" marks a copy: import the shared code from @nera-static/plugin-utils ' +
                '(or ask for a new export there), or delete the note if the code is this repo\'s own',
            spec: '`{{reference}}` in a published file: the roadmap specs are local only and 404 on npm and GitHub, ' +
                'so state the decision in place or drop the reference',
        },
    },

    create(context) {
        const { root = context.cwd, published = null } = context.settings.nera ?? {}
        const checksSpec = isPublished(published, repoFile(root, context.filename))
        const code = context.sourceCode

        /** `where` is `{ node }` or `{ loc }`, as `context.report` takes it. */
        function reportSpec(where, text) {
            const match = checksSpec && SPEC.exec(text)
            if (match) {
                context.report({ ...where, messageId: 'spec', data: { reference: match[0] } })
            }
        }

        return {
            Program() {
                const comments = code.getAllComments()
                comments.forEach((comment, index) => {
                    // A note wrapped over `//` lines ("(copied from" / "// plugin-code-blocks)") is read as one.
                    const text = [comment, ...continuation(comments, index)].map(({ value }) => value).join(' ')
                    const copied = COPIED.exec(text)
                    if (copied && copied.index < comment.value.length) {
                        const note = copied[0].replace(/\s+/g, ' ').trim()
                        context.report({ loc: comment.loc, messageId: 'copied', data: { text: note } })
                    }
                    reportSpec({ loc: comment.loc }, comment.value)
                })
            },
            Literal(node) {
                if (typeof node.value === 'string') {
                    reportSpec({ node }, node.value)
                }
            },
            TemplateElement(node) {
                reportSpec({ node }, node.value.cooked ?? node.value.raw)
            },
        }
    },
}

/** The `//` comments that directly follow a `//` comment, one per line. */
function continuation(comments, index) {
    const following = []
    let previous = comments[index]
    while (previous.type === 'Line') {
        const next = comments[index + following.length + 1]
        if (next?.type !== 'Line' || next.loc.start.line !== previous.loc.end.line + 1) {
            break
        }
        following.push(next)
        previous = next
    }
    return following
}
