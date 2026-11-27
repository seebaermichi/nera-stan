import { isPublished, repoFile } from '../repo-files.js'

/**
 * `nera/no-copied-from`: no comment that marks code as a copy of another repo's,
 * in any kind and any file, and no reference to the local-only roadmap specs in a
 * comment or string of a file `npm publish` ships (D8).
 */

/** The note up to the end of its sentence or an opening parenthesis; a dot inside a path does not end it. */
const COPIED = /\bcopied\s+(?:verbatim\s+)?from\b(?:[^\n(;.]|\.(?=\S))*/i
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
                for (const comment of code.getAllComments()) {
                    const copied = COPIED.exec(comment.value)
                    if (copied) {
                        context.report({ loc: comment.loc, messageId: 'copied', data: { text: copied[0].trim() } })
                    }
                    reportSpec({ loc: comment.loc }, comment.value)
                }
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
