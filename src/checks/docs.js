import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { isPlainObject } from '@nera-static/plugin-utils/values'

import { kindOf } from '../kind.js'
import { headingOf, headings, proseLines } from '../markdown.js'
import { isDirectory } from '../repo-files.js'
import { STRUCTURE_PREFIX } from './package.js'
import { FIRST_STEPS } from './tree.js'

/** The rule ids the docs check reports. */
export const DOCS_RULES = Object.freeze({
    readmeBadges: `${STRUCTURE_PREFIX}readme-badges`,
    readmeOutline: `${STRUCTURE_PREFIX}readme-outline`,
    changelogFormat: `${STRUCTURE_PREFIX}changelog-format`,
    license: `${STRUCTURE_PREFIX}license`,
})

/**
 * The H2 sections of a README per repo kind, in order. A section is `{ title }`, with
 * `optional: true` when it may be absent and `views: true` when it belongs to a plugin with
 * `views/` only (required there, wrong without). `{ slot: 'feature' }` (plugin, 2-plugin-anatomy
 * §4.5: plain headings without emoji) and `{ slot: 'extra' }` (starter, 4-tooling-themes §2.2)
 * take any other heading at that place. Theme: 4-tooling-themes §2.1, plus theme-business's
 * `app.business` section, the contract every business theme takes over. A starter's last H2,
 * `## First steps`, is `structure/starter-tree`'s.
 */
export const README_OUTLINES = Object.freeze({
    plugin: Object.freeze([
        { title: '✨ Features' },
        { title: '🚀 Installation' },
        { title: '🧩 Usage' },
        { title: '⚙️ Configuration' },
        { slot: 'feature' },
        { title: '🛠️ Template Publishing', views: true },
        { title: '🎨 Styling', views: true },
        { title: '📊 Generated Output' },
        { title: '⚠️ Warnings', optional: true },
        { title: 'Known limitations', optional: true },
        { title: '🧩 Compatibility' },
        { title: '🧪 Development' },
        { title: '🤝 Contributing' },
        { title: '📦 License' },
    ]),
    theme: Object.freeze([
        { title: 'Installation' },
        { title: 'Page types' },
        { title: 'Business facts: `app.business`', optional: true },
        { title: 'Seams: where plugin output goes' },
        { title: 'What a post may contain', optional: true },
        { title: 'External links in a new tab', optional: true },
        { title: 'Search', optional: true },
        { title: 'Configuration: `config/theme.yaml`' },
        { title: 'Translations' },
        { title: 'Overriding the theme' },
        { title: 'What your site must do' },
        { title: 'Switching between the blog themes', optional: true },
        { title: 'Accessibility and privacy' },
        { title: 'Versioning' },
        { title: 'Development' },
        { title: 'License' },
    ]),
    starter: Object.freeze([
        { title: 'Usage' },
        { title: 'What you get' },
        { slot: 'extra' },
        { title: 'Requirements' },
        { title: 'License' },
    ]),
})

/** The `###` groups of Keep a Changelog; `### Migration from vX.x` joins them on a major (§4.6). */
export const CHANGELOG_GROUPS = Object.freeze(['Added', 'Changed', 'Deprecated', 'Removed', 'Fixed', 'Security'])

/** The holder every Nera LICENSE names. */
export const LICENSE_HOLDER = 'Michael Becker'

const README = 'README.md'
const CHANGELOG = 'CHANGELOG.md'
const LICENSE = 'LICENSE'
const MIT_TITLE = 'MIT License'
const CHANGELOG_TITLE = 'Changelog'
const UNRELEASED = '[Unreleased]'
/** `[x.y.z] - YYYY-MM-DD`, with the ` [YANKED]` mark Keep a Changelog allows. */
const VERSION_HEADING = /^\[\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\] - \d{4}-\d{2}-\d{2}(?: \[YANKED\])?$/
const MIGRATION = /^Migration from v\d+(?:\.(?:\d+|x))*$/
const LIST_ITEM = /^[-*+]\s+\S/
const BULLET = /^- {3}\S/
/** An indented list item; right under a heading it is an indented code block, not a list. */
const INDENTED_ITEM = /^ {4,}[-*+]\s+\S/
const COPYRIGHT = /^Copyright \(c\) (\d{4}) (.+)$/
const EXCERPT_LENGTH = 40
const PLACEHOLDER = /[[\]{}<>]/
const EMOJI = /^[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{FE0F}\u{200D}]+\s*/u
const GITHUB_REPO = /github\.com[/:]([^/]+)\/([^/#]+?)(?:\.git)?(?:[/#].*)?$/
/** The Test badge of any GitHub repo, the same `owner/repo` in both urls. */
const ANY_TEST_BADGE = new RegExp(
    String.raw`^\[!\[Test\]\(https://github\.com/([^/]+/[^/]+)/actions/workflows/test\.yml/badge\.svg\)\]` +
    String.raw`\(https://github\.com/\1/actions/workflows/test\.yml\)$`,
)

/**
 * The docs check: the README's badges and H2 outline, the CHANGELOG format and the LICENSE
 * line. A site gets no finding; the badges, a missing CHANGELOG and the LICENSE only concern
 * a package that is published (no `"private": true`). Nothing is fixed: each finding needs
 * text written by hand.
 */
export const docsCheck = Object.freeze({
    name: 'docs',

    /**
     * Every rule id this check can report.
     *
     * @returns {string[]}
     */
    rules() {
        return Object.values(DOCS_RULES)
    },

    /**
     * Check the repo's README, CHANGELOG and LICENSE.
     *
     * @param {{ root: string, pkg: object }} context
     * @returns {{ findings: { file: string, line: number, rule: string, message: string,
     *     fixable: boolean }[] }}
     */
    run({ root, pkg }) {
        const kind = kindOf(pkg)
        if (kind === 'site') {
            return { findings: [] }
        }
        const published = pkg.private !== true
        const readme = readText(root, README)
        const outlined = readme !== null && Object.hasOwn(README_OUTLINES, kind)
        const findings = [
            ...(published ? readmeBadges(readme, pkg, kind) : []),
            ...(outlined ? readmeOutline(readme, kind, isDirectory(root, 'views')) : []),
            ...changelogFormat(readText(root, CHANGELOG), published),
            ...(published ? license(readText(root, LICENSE)) : []),
        ]
        return { findings: findings.map((finding) => ({ ...finding, fixable: false })) }
    },
})

/**
 * `structure/readme-badges`: the first two lines under the `# title` (after blank lines)
 * are the Test badge and the npm badge, one per line. A missing README is reported here,
 * except for a starter, whose `structure/starter-tree` reports it.
 */
function readmeBadges(readme, pkg, kind) {
    const rule = DOCS_RULES.readmeBadges
    if (readme === null) {
        return kind === 'starter'
            ? []
            : [{ file: README, line: 1, rule, message: `"${README}" is missing: write it, starting with the ` +
                `"# ${pkg.name}" title and the Test and npm badges under it` }]
    }

    const title = headings(readme).find(({ level }) => level === 1)
    if (!title) {
        return [{
            file: README,
            line: 1,
            rule,
            message: `the README has no "# " title: start it with "# ${pkg.name}" and put the Test and npm ` +
                'badges on the two lines under it',
        }]
    }

    const lines = readme.split(/\r?\n/)
    let first = title.line
    while (first < lines.length && lines[first].trim() === '') {
        first += 1
    }
    const badges = [testBadge(pkg), npmBadge(pkg.name)]
    return badges.flatMap((badge, offset) => {
        const index = first + offset
        const found = index < lines.length ? lines[index] : undefined
        if (found !== undefined && badge.matches(found)) {
            return []
        }
        const line = found === undefined ? title.line : index + 1
        const what = found === undefined || found.trim() === '' ? 'nothing' : `"${found.trim()}"`
        return [{
            file: README,
            line,
            rule,
            message: `line ${line} must be the ${badge.name} badge ${badge.position}, but holds ${what}: ` +
                `write ${badge.text} there`,
        }]
    })
}

/** The Test badge for the repo named in `repository`, or for any GitHub repo when it names none. */
function testBadge(pkg) {
    const slug = githubSlug(pkg.repository)
    const target = `https://github.com/${slug ?? '<owner>/<repo>'}/actions/workflows/test.yml`
    const text = `[![Test](${target}/badge.svg)](${target})`
    return {
        name: 'Test',
        position: 'on the first line under the title',
        text,
        matches: (line) => (slug ? line.trimEnd() === text : ANY_TEST_BADGE.test(line.trimEnd())),
    }
}

function npmBadge(name) {
    const text = `[![npm version](https://img.shields.io/npm/v/${name})](https://www.npmjs.com/package/${name})`
    return { name: 'npm', position: 'right under the Test badge', text, matches: (line) => line.trimEnd() === text }
}

/** `owner/repo` of a GitHub `repository` field, `null` for anything else. */
function githubSlug(repository) {
    const url = isPlainObject(repository) ? repository.url : repository
    const match = typeof url === 'string' ? GITHUB_REPO.exec(url) : null
    return match ? `${match[1]}/${match[2]}` : null
}

/**
 * `structure/readme-outline`: the README's H2 sections follow the kind's outline: known
 * sections in order and spelled as listed (emoji included), each once, required ones
 * present, any other heading only in the kind's slot.
 */
function readmeOutline(readme, kind, hasViews) {
    const rule = DOCS_RULES.readmeOutline
    const outline = README_OUTLINES[kind]
    const sections = outline.filter((section) => section.title)
    const slot = outline.findIndex((section) => section.slot)
    const h2s = headings(readme)
        .filter(({ level, text }) => level === 2 && !(kind === 'starter' && `## ${text}` === FIRST_STEPS))
    const findings = []
    const seen = new Map()
    let position = -1

    const finding = (line, message) => findings.push({ file: README, line, rule, message })
    const order = sections.map(({ title }) => title).join(', ')
    const nextSeen = (index) => [...seen.keys()].filter((other) => other > index).sort((a, b) => a - b)[0]
    const label = (index) => {
        const { title, slot: name } = outline[index]
        return title ? `"## ${title}"` : `the ${name} sections`
    }

    for (const { text, line } of h2s) {
        const index = outline.findIndex((section) => section.title && sectionKey(section.title) === sectionKey(text))
        if (index === -1) {
            if (slot === -1) {
                finding(line, `"## ${text}" is not a section of a ${kind} README: remove it or fold it into one ` +
                    `of ${order}`)
            } else if (position < slot - 1 || position > slot) {
                // Only right after the section before the slot, or after another slot section.
                finding(line, `"## ${text}" is no section of the outline, so it is one of ${label(slot)}, ` +
                    `which go between ${label(slot - 1)} and ${label(slot + 1)}: move it there`)
            } else {
                if (outline[slot].slot === 'feature' && EMOJI.test(text)) {
                    finding(line, `the feature section "## ${text}" has an emoji: write it as a plain heading, ` +
                        `"## ${stripEmoji(text)}"`)
                }
                position = slot
            }
            continue
        }

        const section = outline[index]
        if (section.views && !hasViews) {
            finding(line, `"## ${text}" belongs to a plugin with views/ only, and this one ships none: remove it`)
        }
        if (seen.has(index)) {
            finding(line, `"## ${text}" comes twice (first on line ${seen.get(index)}): merge the two sections`)
            continue
        }
        seen.set(index, line)
        if (index < position) {
            finding(line, `"## ${text}" is out of order: move it before ${label(nextSeen(index) ?? position)}`)
        } else {
            position = index
        }
        if (text !== section.title) {
            finding(line, `the heading "## ${text}" must read "## ${section.title}"`)
        }
    }

    outline.forEach((section, index) => {
        const required = section.title && !section.optional && (!section.views || hasViews)
        if (!required || seen.has(index)) {
            return
        }
        const next = nextSeen(index)
        const line = next === undefined ? h2s.at(-1)?.line ?? 1 : seen.get(next)
        const where = next === undefined ? 'at its place in the outline' : `before ${label(next)}`
        const why = section.views ? ', since the plugin ships views/' : ''
        finding(line, `the section "## ${section.title}" is missing${why}: add it ${where} (the order is ${order})`)
    })
    return findings
}

/** A heading's identity: without a leading emoji, up to a colon, in lower case. */
function sectionKey(text) {
    return stripEmoji(text).split(':')[0].trim().toLowerCase()
}

function stripEmoji(text) {
    return text.replace(EMOJI, '')
}

/**
 * `structure/changelog-format`: Keep a Changelog: the `# Changelog` title, version headings
 * `## [x.y.z] - YYYY-MM-DD` (or `## [Unreleased]`), the known `###` groups under them, and
 * list items written `-   ` (dash plus three spaces). Code blocks are skipped.
 */
function changelogFormat(changelog, published) {
    const rule = DOCS_RULES.changelogFormat
    if (changelog === null) {
        return published
            ? [{ file: CHANGELOG, line: 1, rule, message: `"${CHANGELOG}" is missing: write it in the Keep a ` +
                `Changelog format, starting with "# ${CHANGELOG_TITLE}"` }]
            : []
    }

    const findings = []
    const finding = (line, message) => findings.push({ file: CHANGELOG, line, rule, message })
    const lines = proseLines(changelog).filter(({ text }) => text.trim() !== '')
    let inVersion = false

    if (lines[0]?.text !== `# ${CHANGELOG_TITLE}`) {
        finding(lines[0]?.line ?? 1, `the CHANGELOG must start with "# ${CHANGELOG_TITLE}": write it as the first line`)
    }
    lines.forEach(({ text, line }, index) => {
        const heading = headingOf(text)
        if (heading?.level === 1) {
            if (line !== lines[0].line) {
                finding(line, `"${text.trim()}" is a second title: the only "# " heading is the first line, ` +
                    `"# ${CHANGELOG_TITLE}"; make it a "## " version heading or remove it`)
            }
        } else if (heading?.level === 2) {
            inVersion = true
            if (heading.text !== UNRELEASED && !VERSION_HEADING.test(heading.text)) {
                finding(line, `"## ${heading.text}" is not a version heading: write "## [x.y.z] - YYYY-MM-DD" ` +
                    `(or "## ${UNRELEASED}")`)
            }
        } else if (heading?.level === 3) {
            if (!inVersion) {
                finding(line, `"### ${heading.text}" stands before any version: move it under a "## [x.y.z] - ` +
                    'YYYY-MM-DD" heading')
            } else if (!CHANGELOG_GROUPS.includes(heading.text) && !MIGRATION.test(heading.text)) {
                finding(line, `"### ${heading.text}" is not a Keep a Changelog group: use one of ` +
                    `${CHANGELOG_GROUPS.join(', ')}, or "### Migration from vX.x" on a major`)
            }
        } else if (LIST_ITEM.test(text) && !BULLET.test(text)) {
            finding(line, `the list item "${excerpt(text)}" must start with "-   " (dash plus three spaces), so ` +
                'its text starts at column 4: replace its marker and the spaces after it with "-   "')
        } else if (INDENTED_ITEM.test(text) && headingOf(lines[index - 1]?.text ?? '')) {
            finding(line, `the list item "${excerpt(text)}" is indented right under a heading, so it renders as ` +
                'a code block: start it at column 0 with "-   "')
        }
    })
    return findings
}

/**
 * `structure/license`: the MIT licence, `MIT License` on line 1 and
 * `Copyright (c) <year> Michael Becker` with a real year and no template brackets.
 */
function license(text) {
    const rule = DOCS_RULES.license
    const expected = `Copyright (c) <first-commit year> ${LICENSE_HOLDER}`
    if (text === null) {
        return [{ file: LICENSE, line: 1, rule, message: `"${LICENSE}" is missing: add the MIT licence text with ` +
            `"${MIT_TITLE}" on line 1 and "${expected}"` }]
    }

    const lines = text.split(/\r?\n/)
    const findings = []
    if (lines[0].trim() !== MIT_TITLE) {
        findings.push({ file: LICENSE, line: 1, rule, message: `line 1 is "${lines[0].trim()}", but a Nera ` +
            `package is MIT licensed: write "${MIT_TITLE}" there, followed by the MIT text` })
    }

    const index = lines.findIndex((line) => line.trim().startsWith('Copyright'))
    if (index === -1) {
        findings.push({ file: LICENSE, line: 1, rule, message: `the LICENSE has no copyright line: add "${expected}" ` +
            'under the title' })
        return findings
    }
    const copyright = lines[index].trim()
    const match = COPYRIGHT.exec(copyright)
    const year = match ? Number(match[1]) : NaN
    if (PLACEHOLDER.test(copyright) || !match || match[2] !== LICENSE_HOLDER || year > new Date().getFullYear()) {
        findings.push({ file: LICENSE, line: index + 1, rule, message: `"${copyright}" is not a filled-in copyright ` +
            `line: write "${expected}", without brackets` })
    }
    return findings
}

/** The start of a line, cut after a few words, for a message. */
function excerpt(text) {
    const trimmed = text.trim()
    return trimmed.length > EXCERPT_LENGTH ? `${trimmed.slice(0, EXCERPT_LENGTH)}…` : trimmed
}

/** The text of a repo file, `null` when it does not exist. */
function readText(root, file) {
    const target = path.join(root, file)
    return existsSync(target) ? readFileSync(target, 'utf8') : null
}
