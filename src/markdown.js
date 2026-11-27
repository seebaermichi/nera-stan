const FENCE = /^\s*(`{3,}|~{3,})/
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/

/**
 * The lines of a Markdown text that lie outside fenced code blocks, fence lines excluded.
 * A fence closes on a line of the same character, at least as long, and nothing else; an
 * indented fence (inside a list item) counts too. An unclosed fence runs to the end.
 *
 * @param {string} source - The Markdown text.
 * @returns {{ text: string, line: number }[]} Each line with its 1-based number.
 */
export function proseLines(source) {
    const lines = []
    let fence = null
    source.split(/\r?\n/).forEach((text, index) => {
        const match = FENCE.exec(text)
        if (fence === null && match) {
            fence = match[1]
        } else if (fence !== null) {
            if (closes(fence, match, text)) {
                fence = null
            }
        } else {
            lines.push({ text, line: index + 1 })
        }
    })
    return lines
}

/** Whether a line closes the open fence: the same character, at least as many, nothing after them. */
function closes(fence, match, text) {
    return match !== null &&
        match[1][0] === fence[0] &&
        match[1].length >= fence.length &&
        text.trim() === match[1]
}

/**
 * The ATX headings of a Markdown text outside fenced code blocks.
 *
 * @param {string} source - The Markdown text.
 * @returns {{ level: number, text: string, line: number }[]} `text` without the `#` marks.
 */
export function headings(source) {
    return proseLines(source).flatMap(({ text, line }) => {
        const heading = headingOf(text)
        return heading ? [{ ...heading, line }] : []
    })
}

/**
 * The ATX heading one line holds.
 *
 * @param {string} text - One line of Markdown, outside a code block.
 * @returns {{ level: number, text: string } | null} `text` without the `#` marks; `null` for no heading.
 */
export function headingOf(text) {
    const match = HEADING.exec(text)
    return match ? { level: match[1].length, text: match[2] } : null
}
