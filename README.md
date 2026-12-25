# @nera-static/stan

[![Test](https://github.com/seebaermichi/nera-stan/actions/workflows/test.yml/badge.svg)](https://github.com/seebaermichi/nera-stan/actions/workflows/test.yml)
[![npm version](https://img.shields.io/npm/v/@nera-static/stan)](https://www.npmjs.com/package/@nera-static/stan)

The handwriting check of a [Nera](https://github.com/seebaermichi/nera) repo. `nera-stan` checks a plugin, theme, starter, the core, a tool or a site: its code with one shipped ESLint configuration and the Nera rules, its CSS with one shipped stylelint configuration, its Pug templates, and its structure for the repo's kind. It reports every finding in one line format and ends with one exit code, so `npm run lint` fails in CI and in the `pre-push` hook on anything that breaks the fleet's style.

📖 **Documentation:** [nera.js.org](https://nera.js.org), with the style guide at [nera.js.org/docs/style-guide/](https://nera.js.org/docs/style-guide/)

## ✨ Features

-   One ESLint flat config for every Nera repo: `@eslint/js` recommended, the `globals` presets and the fleet's formatting through `@stylistic`
-   Eight Nera rules: no local copies of `@nera-static/plugin-utils` or `@nera-static/test-utils` helpers, the shared logger in plugin runtime code, the canonical hook shape, no "copied from" notes and no roadmap references in published files, and four test rules
-   CSS through stylelint: `stylelint-config-standard`, the fleet's formatting through `@stylistic`, BEM class names and prefixed custom properties
-   Pug: every template parses, 4-space indentation without tabs, single-quoted attributes and BEM class literals
-   Structure per repo kind: the plugin, theme and starter trees, `package.json`, README, CHANGELOG and LICENSE, and the canonical files every repo shares (`test.yml`, `publish.yml`, `dependabot.yml`, `FUNDING.yml`, `.editorconfig`, the husky `pre-push` hook, `vitest.config.js`)
-   Detects the repo kind from `package.json`, and each rule applies only to the kinds and files it is meant for
-   One report line per finding, `<file>:<line> <rule> <message>`, where each message names what is wrong and what to do
-   `--fix` applies only the fixes that have one obviously correct result, and only inside the checked repo
-   Ships ESLint, stylelint, the Pug parser and every plugin they use as its own dependencies, so a repo installs one package
-   Needs nothing but the checked repo: no network, no workspace and no sibling folder. The canonical files ship inside the package

## 🚀 Installation

```bash
npm install --save-dev @nera-static/stan
```

Then point the repo's `lint` script at it:

```json
{
    "scripts": {
        "lint": "nera-stan"
    }
}
```

`npm run lint` now checks the whole repo. The fleet's husky hooks run it before every commit (`pre-commit`: `npm run lint`) and the tests before every push (`pre-push`: `npx vitest run`). `test.yml` and `publish.yml` run `npm run lint`, so CI refuses what fails.

### Moving an existing repo to nera-stan

1. Install it and point `lint` at it, as above.
2. Replace the repo's `eslint.config.js` (and a `stylelint.config.js`, if it has one) with the editor exports (see [Editor integration](#editor-integration)) and remove the ESLint and stylelint packages from its own `devDependencies`: nera-stan brings them.
3. Run `npx nera-stan --fix` once, then run `npx nera-stan` again. A fix can create a new finding: re-indenting a block can push a line past `max-len`.
4. Fix what is left by hand. Generated or vendored files that are not Nera code go into `nera-stan.ignores`, a canonical file the repo deliberately differs in gets its variant under `nera-stan.variants`, a plugin without a config file or with public API beside its hooks says so under `nera-stan.configless` or `nera-stan.exports`, and a rule the repo cannot follow goes under `nera-stan.skip` with its reason (see [Exceptions](#exceptions-the-nera-stan-key)); a single deliberate line gets an `eslint-disable-next-line <rule> -- <reason>` comment.
5. Run the tests, then commit the sweep on its own, so the formatting changes stay apart from real ones.

## 🧩 Usage

```bash
nera-stan              # check the repo in the current directory
nera-stan ../my-repo   # check another repo
nera-stan --fix        # apply the obvious fixes, then report what is left
nera-stan --help
nera-stan --version
```

| Option | Meaning |
|---|---|
| `[dir]` | The repo to check, default the current directory. At most one. |
| `--fix` | Write the fixes that have one obviously correct result back to disk, then report the remaining findings. A file whose real path lies outside `dir` (a symlink out of the repo) is neither reported nor fixed. |
| `--help` | Print the usage text. |
| `--version` | Print the nera-stan version. |

### Report format

stdout carries one finding per line, sorted by file and then by line:

```text
index.js:12 nera/hook-shape `getAppData(data)` must destructure its argument with defaults, listing only the keys it uses: `getAppData({ app = {}, pagesData = [] } = {})`
test/build.test.js:4 nera/test-no-chdir `process.chdir` in a test moves the cwd of every test in the worker: …
```

The file is relative to the checked repo, with `/` separators. The rule id tells which check reported it:

| Rule id | Check |
|---|---|
| `nera/*`, `@stylistic/*`, `no-var`, … | ESLint: the Nera rules and the base config, with ESLint's own ids |
| `parse-error`, `eslint-directive` | ESLint: a file it cannot parse, an unused `eslint-disable` comment |
| `css/<stylelint rule>` | stylelint, e.g. `css/selector-class-pattern` or `css/@stylistic/indentation` |
| `css/parse-error`, `css/needless-disable`, `css/descriptionless-disable` | stylelint: a file it cannot parse, a `stylelint-disable` comment that disables nothing or gives no reason |
| `pug/*` | the Pug check |
| `structure/*` | the structure checks |

The family prefix keeps stylelint's `@stylistic/indentation` apart from ESLint's `@stylistic/indent`.

stderr carries one summary line:

```text
nera-stan: 2 problems (1 fixable with --fix)
```

### Exit codes

| Code | Meaning |
|---|---|
| `0` | Clean: no finding |
| `1` | At least one finding |
| `2` | A usage or internal error, for example an unknown option, a missing or invalid `package.json`, or an invalid `nera-stan` key |

Every rule is an error. There is no warnings level.

## Repo kinds

nera-stan reads only `package.json` to decide what kind of repo it checks. The first match wins:

| Kind | Detected by | Examples |
|---|---|---|
| `core` | name `@nera-static/core` | `generator` |
| `starter` | a `nera.starter` field | `nera-starter-blog` |
| `theme` | name `@nera-static/theme-*`, or a `nera.generator` field | `nera-theme-stack` |
| `plugin` | name `@nera-static/plugin-*`, except `@nera-static/plugin-utils` | `nera-plugin-sitemap` |
| `site` | a name outside `@nera-static/` and a dependency on `@nera-static/nera` | `nera-website` |
| `tool` | everything else | `@nera-static/nera`, `validate`, `plugin-utils`, `mcp`, `highlightjs-pug`, `stan` |

A missing or unreadable `package.json` ends the run with exit code 2.

## ⚙️ The base config

Every `*.js`, `*.mjs` and `*.cjs` file is checked with:

-   `@eslint/js` recommended
-   `globals.node` everywhere, `globals.browser` for `assets/**` and a plugin's `views/**` scripts (they run in the visitor's browser), and `globals.vitest` in tests. `*.cjs` files are parsed as CommonJS.
-   `@stylistic`: `indent` 4, `semi` never, `quotes` single with `avoidEscape`, `comma-dangle` always-multiline, `arrow-parens` always, `eol-last`, `no-trailing-spaces`, and `max-len` 120 with strings, URLs and comments ignored
-   `object-curly-spacing` always, `prefer-const`, `no-var` and `no-unused-vars`
-   `n/prefer-node-protocol`, so built-ins are imported as `node:fs`, `node:path` and so on
-   `reportUnusedDisableDirectives: 'error'`, so an `eslint-disable` comment that no longer suppresses anything is itself a finding
-   `@eslint-community/eslint-comments/require-description`, so every `eslint-disable`/`eslint-enable` comment says why after ` -- `: `// eslint-disable-next-line no-var -- <reason>`

The repo's own `eslint.config.js` is **not** read: nera-stan builds its configuration itself, so the check is the same in every repo.

### Ignored paths

nera-stan never checks `node_modules/` and `.nera-cache/` at any depth, `public/`, `dist/` and `coverage/` at the repo root, and any `test/site/public/`. It also skips everything the repo's `.gitignore` ignores, and never walks into an ignored folder. This holds for every check: code, CSS, Pug and the test layout.

## Exceptions: the `nera-stan` key

A repo's exceptions live in one object under the `nera-stan` key of its `package.json`, with at most these six keys:

```json
{
    "nera-stan": {
        "ignores": ["test/markup/", "demo/demo.js"],
        "variants": { ".github/workflows/test.yml": "image-cache" },
        "skip": { "structure/test-scripts": "a theme without tests: it compiles its templates instead" }
    }
}
```

| Key | Value | Meaning |
|---|---|---|
| `ignores` | a list of non-empty globs relative to the repo root | No check reads these files. For generated or third-party files that live in the repo, such as built bundles, test fixtures copied from upstream, or the repo templates a scaffolding script copies. |
| `variants` | canonical file → variant name | The repo's copy of that canonical file is compared with the named variant instead of the canonical copy. Only the files and names in [Variants](#variants) are allowed. |
| `skip` | rule id → reason | The rule neither reports nor fixes in this repo. The id is written exactly as a report line prints it (`css/color-hex-length`, `structure/plugin-tree`, …); the reason is a non-empty string, so the exception explains itself. |
| `nested` | a reason | The package lives in a folder of a larger repo, whose root owns the hooks and the GitHub files: the [canonical files](#canonical-files) `.husky/pre-push` and `.github/*` are not wanted here. `.editorconfig`, `vitest.config.js` and every other rule still apply. The reason is a non-empty string. |
| `configless` | a reason | Plugins only. The plugin reads no config file, so `structure/plugin-tree` wants no `config/<name>.yaml`; the rest of the rule still applies. The reason is a non-empty string. |
| `exports` | export name → reason | Plugins only. The plugin's entry exports these names beside its hooks, as public API a site or theme imports; `structure/plugin-tree` still reports every other export. A key is the name of one export, a JavaScript identifier other than `default`; each reason is a non-empty string. |

A plugin's manifest may also hold the two keys that narrow `structure/plugin-tree` instead of skipping it:

```json
{
    "nera-stan": {
        "configless": "stacks are set up in frontmatter only, so there is no config file to ship",
        "exports": { "slugifyTag": "public API since 3.0.0: a site that builds a tag link itself imports it" }
    }
}
```

Both are checked against the repo, so neither outlives its reason: `structure/plugin-tree` reports a `configless` plugin that has a `config/<name>.yaml`, a name under `exports` that the entry does not export, and a hook named there.

A key under `exports` names exactly one export. No key covers a wildcard re-export (`export * from './src/tags.js'`), which would admit every present and future export of that module: re-export by name what is public API and list each name. No key covers a default export either, since a plugin entry has none (core calls the hooks by name), nor an export under a string name (`export { a as 'not a name' }`). The rule reports all three whatever the setting holds.

Exit code 2 ends the run for any other key, a value of the wrong type, an empty glob, a file without variants, an unknown variant name, a `skip` entry without a reason, a `nested` or `configless` without a reason, an `exports` name without a reason, a key under `exports` that is no export name (`default`, an empty key, anything that is no JavaScript identifier), `configless` or `exports` in a repo that is no plugin, and a `skip` rule id that no check reports. A single deliberate exception in code stays possible with an inline `// eslint-disable-next-line <rule> -- <reason>`, and in CSS with `/* stylelint-disable-next-line <rule> -- <reason> */`.

## Code rules

| Rule | Kinds | Files | `--fix` |
|---|---|---|---|
| [`nera/no-local-helper`](#nerano-local-helper) | all, except in `@nera-static/plugin-utils` and `@nera-static/test-utils` | every script except `assets/**` and `views/**` | no |
| [`nera/shared-logger`](#nerashared-logger) | `plugin` | runtime code | no |
| [`nera/no-copied-from`](#nerano-copied-from) | all | comments in every script; roadmap references in published files | no |
| [`nera/hook-shape`](#nerahook-shape) | `plugin` | the entry module and runtime code | adds the defaults to `({ app, pagesData })`, never `(data)` |
| [`nera/test-no-chdir`](#neratest-no-chdir) | all | tests | no |
| [`nera/test-no-cwd-path`](#neratest-no-cwd-path) | all | tests | no |
| [`nera/test-name`](#neratest-name) | all | tests | no |
| [`nera/test-helpers`](#neratest-helpers) | all, except in `@nera-static/test-utils` | tests | no |

**Tests** are the files under `test/` and every `*.test.js`. **Runtime code** is every file that is not a test and does not lie under `bin/`, `scripts/`, `views/` or `assets/`. A plugin's **entry module** is its `main`, else the root of its `exports`, else `index.js`.

The base config's fixes come from ESLint and its plugins: the `@stylistic` rules, `n/prefer-node-protocol`, `prefer-const` and the other core rules that fix themselves.

### `nera/no-local-helper`

A function must not copy a helper that `@nera-static/plugin-utils` exports. It is found in two ways:

-   **By name:** a function declaration, or a function assigned to a variable, carries the name of a plugin-utils export. The names are the union of the exports of nera-stan's own plugin-utils and of the copy installed in the checked repo. Both copies are parsed, never imported.
-   **By shape:** a function body that does what an export does: a plain-object check (`isPlainObject`), the page language `meta.lang || app.lang` (`pageLang`), hand-rolled XML or HTML escaping (`escapeXml`, `escapeHtml`) and semver parsing (`satisfiesFloor`). A shape fires only when plugin-utils actually exports the helper it points to.

So the rule grows with plugin-utils: the subpath exports such as `/values`, `/log`, `/lang`, `/html` and `/guard` come with plugin-utils 1.7.0 and 1.8.0, and their names and shapes count as soon as one of the two copies has them.

```js
// ✗ `isPlainObject` is a local copy of a @nera-static/plugin-utils helper
function isPlainObject(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// ✓
import { isPlainObject } from '@nera-static/plugin-utils/values'
```

The browser scripts under `assets/` and `views/` are exempt, because they cannot import plugin-utils without a bundler.

### `nera/shared-logger`

Plugin runtime code logs through the shared logger, never through a bare `console.*` call.

```js
// ✗ `console.warn` in plugin runtime code
console.warn('[plugin-sitemap] no origin configured')

// ✓
import { createLogger } from '@nera-static/plugin-utils/log'

const log = createLogger('plugin-sitemap')
log.warn('no origin configured')
```

### `nera/no-copied-from`

No comment may mark code as a copy of another repo's, in any kind and any file. The note counts only when what follows "copied from" names a source of code: a Nera package or repo, a path, a `.js` file, or "the <name> plugin, theme, starter, repo or package". A note wrapped over consecutive `//` lines is read as one. Prose such as "bytes copied from the source" does not count.

The rule also reports a `ROADMAP…` reference in a comment or string of a file that `npm publish` ships (`files`, `main`, `bin` and `exports`, or every file that is not a test when `files` is absent). The roadmap specs are local only, so such a reference 404s on npm and GitHub.

```js
// ✗ comment "copied from nera-plugin-sitemap/src/guard.js" marks a copy
// copied from nera-plugin-sitemap/src/guard.js

// ✗ in a published file: `ROADMAP.md` 404s on npm and GitHub
// See ROADMAP.md D3 for why.
```

To fix it, import the shared code from plugin-utils (or ask for a new export there). If the code is the repo's own, delete the note. For a roadmap reference, state the decision in place.

### `nera/hook-shape`

In a plugin:

-   The entry module declares every hook it has (`getAppData`, `getMetaData`, `getAssets`) as `export function` (or `export async function`), never through `export { … }` or `export const`.
-   A hook takes no argument, or one destructured object with defaults: `({ app = {}, pagesData = [] } = {})`. It lists only the keys it uses, since `no-unused-vars` refuses the others, so `({ app = {} } = {})` and `({ pagesData = [] } = {})` are fine too.
-   No runtime file reads its config at module scope (`getConfig`, `loadPluginConfig` or `loadConfig` outside a function), because the hooks must read the current file on every build.

```js
// ✗ `getMetaData(data)` must destructure its argument with defaults
export function getMetaData(data) { /* … */ }

// ✓
export function getMetaData({ app = {}, pagesData = [] } = {}) { /* … */ }
```

`--fix` rewrites only an argument that destructures nothing but `app` and `pagesData`, for example `({ app, pagesData })` → `({ app = {}, pagesData = [] } = {})`. It never rewrites `(data)`, because every `data.app` in the body would have to change too.

### `nera/test-no-chdir`

Tests never call `process.chdir` (also not through `import process from 'node:process'` or `import { chdir } from 'node:process'`). It moves the cwd of every test in the same worker. Pass the code under test its root instead, or use `useSiteCwd` from `@nera-static/test-utils`, which stubs `process.cwd()` and restores it.

### `nera/test-no-cwd-path`

Tests never resolve a relative path against the cwd, because such a test passes only when vitest runs from the repo root:

```js
// ✗
const view = path.resolve('views/partials/tags.pug')

// ✓
const view = fileURLToPath(new URL('../views/partials/tags.pug', import.meta.url))
```

The rule reports `path.resolve` and a `resolve` imported from `node:path` whose first argument is a relative string or template literal. Passing an absolute root the test owns as the first argument is fine.

### `nera/test-name`

The titles of `describe`, `suite`, `it`, `test` and `bench` (including `.skip`, `.only` and the call that `.each(table)` returns) do not start with "should". They state what the code does:

```js
// ✗
it('should copy the assets', () => { /* … */ })

// ✓
it('copies the assets', () => { /* … */ })
```

There is no fix, because dropping "should" also changes the verb form.

### `nera/test-helpers`

A test must not define its own copy of a `@nera-static/test-utils` helper. The names are the helper list nera-stan ships (`tempDir`, `writeFiles`, `makeSite`, `buildSite`, `useSiteCwd`, `captureConsole`, `readPublic`, `nera`, `scaffoldStarter`, `expectCleanBuild`, `listFiles`, `parseYaml`, `loadYaml`, `frontmatter`, `jsonLd`, `countTags`, `tags`, `elementByClass`, `attr`, `stripTags`, `contrast`, `publishTemplateSuite`), plus the exports of the test-utils copy installed in the checked repo. Once `@nera-static/test-utils` is published, nera-stan depends on it as it does on plugin-utils and takes the names from its exports instead of the shipped list.

```js
// ✗ `makeSite` in a test redefines a @nera-static/test-utils helper
function makeSite(files) { /* … */ }

// ✓
import { makeSite } from '@nera-static/test-utils'
```

## CSS rules

Every `*.css` file is checked with stylelint and one shipped configuration:

-   `stylelint-config-standard`. Since nera-stan 1.6.0 (stylelint 18) this includes `at-charset-rule-no-invalid`, `selector-no-deprecated`, `selector-no-invalid`, `selector-no-unmatchable` and `value-no-invalid`. They stay on because they report errors, not matters of taste.
-   `@stylistic/stylelint-plugin`: `@stylistic/indentation` 4, `@stylistic/string-quotes` single, `@stylistic/no-eol-whitespace` and `@stylistic/no-missing-end-of-source-newline`
-   `selector-class-pattern`: every class is BEM, `block__element--modifier` in lower case with words joined by `-` (`tag-cloud__item--active`). The classes highlight.js writes (`hljs-<scope>`, and sub-scopes such as `class_`) are allowed too, so CSS that styles highlighted code may use them. The same pattern checks the class literals in Pug.
-   `custom-property-pattern`, in plugins and themes only: a plugin's custom properties start with `--theme-` or its own `--nera-<name>-` (`@nera-static/plugin-consent` → `--nera-consent-*`). A theme's start with `--theme-`, its own name (`@nera-static/theme-stack` → `--stack-*`) or any plugin's `--nera-`, since a theme styles plugin output through them. Other kinds have no prefix rule.
-   Switched off as matters of taste, or because their results cannot be trusted: `alpha-value-notation`, `color-function-alias-notation`, `color-function-notation`, `media-feature-range-notation`, `no-descending-specificity` (false positives on component CSS), `number-max-precision` and `property-no-vendor-prefix` (its fix drops `-webkit-` prefixes Safari still needs)
-   `reportNeedlessDisables` and `reportDescriptionlessDisables`: a `stylelint-disable` comment that disables nothing is `css/needless-disable`, one without a reason after ` -- ` is `css/descriptionless-disable`

Every finding's rule id is the stylelint rule with the `css/` prefix. A repo's own stylelint config and `.stylelintignore` are not read. `--fix` applies stylelint's own fixes.

## Pug rules

Every `*.pug` file is lexed and parsed. Includes and extends are not followed, since a site's theme and vendor layers resolve them only at build time. `--fix` fixes `pug/indent` in one case only, see [Re-indenting a 2-space template](#re-indenting-a-2-space-template); every other Pug finding is fixed by hand.

| Rule | Reports |
|---|---|
| `pug/syntax` | a template Pug cannot parse, with Pug's message. The file gets no other finding. |
| `pug/indent` | indentation that is not a multiple of 4 spaces |
| `pug/no-tabs` | indentation with a tab |
| `pug/quotes` | an attribute value that is one double-quoted string, `meta(charset="utf-8")`. Double quotes stay allowed around a value that contains a single quote. |
| `pug/class-pattern` | a class literal, `.Tag-Cloud` or `class='tagCloud'`, that is not BEM (see [CSS rules](#css-rules)) |

Text blocks (`p.`, `script.`, `style.`, comments), pipe text, dynamic attributes (`class=cls`) and `&attributes` are not read.

### Re-indenting a 2-space template

`--fix` re-indents a template whose every line of Pug structure is indented with spaces, each nested level exactly 2 spaces deeper than its parent. Such a file gets 4 spaces per level:

-   a line of Pug structure, pipe text included, doubles its indentation
-   a continuation line of a multi-line attribute list moves with the line its tag starts on
-   the lines of a text block (`pre.`, `script.`, `style.`, a filter such as `:markdown`, a `//` comment, a `-` code block) move by the block's own indentation, so the block starts one 4-space level deeper than its parent and the whitespace inside it stays as it was

A file with a tab in its indentation, with a level that is not 2 spaces deeper than its parent (`   p`, or 4 spaces and then 2), or that would no longer parse to the same tree after re-indenting (a template literal spanning lines in an attribute) is reported and left alone. Its `pug/indent` findings do not count as fixable. With `pug/indent` under `nera-stan.skip`, nothing is re-indented.

## Structure rules

| Rule | Kinds | Checks | `--fix` |
|---|---|---|---|
| `structure/package-key-order` | all | the top-level keys of `package.json` in the order `name`, `version`, `private`, `description`, `main`, `type`, `exports`, `bin`, `scripts`, `files`, `keywords`, `author`, `license`, `repository`, `bugs`, `homepage`, `publishConfig`, `sideEffects`, `engines`, `nera`, `peerDependencies`, `dependencies`, `optionalDependencies`, `devDependencies`, then any other key in its own order | reorders, keeping the file's indent and line endings; never writes a `package.json` that is a symlink out of the repo |
| `structure/engines` | all | `engines.node` is `>=22.12.0`, or `^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0` where a dependency needs more than Node 22.12 | no |
| `structure/plugin-utils-range` | all | a `@nera-static/plugin-utils` range, in any dependency field, is a caret range of the current major no lower than the one nera-stan depends on | no |
| `structure/changelog-in-files` | published | `files` ships `CHANGELOG.md` | adds it |
| `structure/npm-pkg-fix` | published | `bin` paths without a leading `./` and `repository.url` with the `git+` prefix, the forms `npm pkg fix` writes | writes those forms |
| `structure/plugin-tree` | `plugin` | the entry exports hooks only, plus the names under `nera-stan.exports` (never a default export or `export *`); `src/` exists; `config/<name>.yaml` exists and is in `files`, unless the plugin is `nera-stan.configless`; `bin/publish-template.js` exists exactly when `views/` does, and is the only bin, named `nera-<name>` | no |
| `structure/theme-tree` | `theme` | `views/layouts/layout.pug`; the seams `head-extra`, `scripts-extra`, `footer-extra` and `nav-main` under `views/partials/`; a `nera.generator` range; every `@font-face` url a file under `assets/fonts/<theme>/`, with a licence file there | no |
| `structure/starter-tree` | `starter` | `nera.starter.label` and `description`; `files` lists only what `nera new` copies (`pages`, `config`, `theme`, `assets`, `plugins`, `.neraignore`), `CHANGELOG.md` and `!…` exclusions inside them; the README's last H2 is `## First steps`; no file is a byte copy of an installed plugin's `views/` file; a starter that declares `nera.starter.variants` also ships `variants` and is checked as under [Starter variants](#starter-variants) | no |
| `structure/readme-badges` | published, not `site` | the Test badge and the npm badge, one per line, directly under the `# title` | no |
| `structure/readme-outline` | `plugin`, `theme`, `starter` | the README's H2 sections in the kind's order, spelled as listed (emoji included), each once | no |
| `structure/changelog-format` | all but `site` | Keep a Changelog: `# Changelog`, version headings `## [x.y.z] - YYYY-MM-DD` or `## [Unreleased]`, the groups Added, Changed, Deprecated, Removed, Fixed, Security and `### Migration from vX.x`, list items written `-   ` (dash plus three spaces). A missing CHANGELOG counts only in a published package. | no |
| `structure/license` | published, not `site` | `LICENSE` holds the MIT licence, `MIT License` on line 1 and `Copyright (c) <year> Michael Becker` without placeholders | no |
| `structure/canonical-file` | all | the [canonical files](#canonical-files) | writes a missing or differing file, see below |
| `structure/test-scripts` | all but `site` | the scripts `"test": "vitest run"` and `"test:watch": "vitest"` | sets a missing script, and one that only ran vitest |
| `structure/test-layout` | all but `site` | every test lies under `test/` and is named `<module>.test.js`: no `.unit.`, `.integration.` or `.template.` infix, not `.spec.`, not `.mjs` or `.cjs` | no |

**Published** means a `package.json` without `"private": true`. The README, CHANGELOG and LICENSE rules never apply to a `site`.

The README outlines per kind:

-   **plugin:** ✨ Features, 🚀 Installation, 🧩 Usage, ⚙️ Configuration, then any feature sections (plain headings without emoji), 🛠️ Template Publishing and 🎨 Styling (exactly when the plugin ships `views/`), 📊 Generated Output, the optional ⚠️ Warnings and Known limitations, 🧩 Compatibility, 🧪 Development, 🤝 Contributing, 📦 License
-   **theme:** Installation, Page types, the optional Business facts: `app.business` (the contract of the business themes), Seams: where plugin output goes, the optional What a post may contain, External links in a new tab and Search, Configuration: `config/theme.yaml`, Translations, Overriding the theme, What your site must do, the optional Switching between the blog themes, Accessibility and privacy, Versioning, Development, License
-   **starter:** Usage, What you get, then any other sections, Requirements, License, and last First steps

### Starter variants

A starter may carry several sites, one per look, as **variants** (`@nera-static/nera` ≥ 1.33.0 asks which one, or takes `nera new --variant <id>`). The shared files stay at the root; each variant's own files lie under `variants/<id>/` and are laid over the shared ones. The variants are declared in `package.json`:

```json
"nera": {
    "starter": {
        "label": "Business site",
        "description": "…",
        "variants": [
            { "id": "werkbank", "label": "Werkbank", "description": "…", "dependencies": ["@nera-static/theme-werkbank"] },
            { "id": "tresen", "label": "Tresen" }
        ],
        "default": "werkbank"
    }
}
```

This is not the `nera-stan.variants` key, which names a variant of a canonical file (see [Variants](#variants)). Once `nera.starter.variants` is set, `structure/starter-tree` checks, one finding per defect:

-   the manifest, rule for rule as `nera new` does: a non-empty list of mappings, each `id` lowercase letters, digits and dashes and declared once, a non-empty `label`, a `description` that is text when present, `dependencies` a list of package names that each stand in the top-level `dependencies` (the range comes from there); `default` present and naming a declared variant;
-   `files` lists `variants`, since npm would otherwise ship none of them;
-   `variants/` holds one folder per declared id and nothing else, and every declared id has its folder;
-   a variant folder holds only what `nera new` copies (`pages`, `config`, `theme`, `assets`, `plugins`, `.neraignore`) and an optional `README.md`, whose last H2 is `## First steps` like the starter's;
-   no file under a variant's copied entries is a byte copy of an installed plugin's `views/` file.

A starter without `nera.starter.variants` is checked as before; there, `variants` in `files` and a `nera.starter.default` are findings.

### Canonical files

Every repo carries these files exactly as nera-stan ships them under `canonical/` in the package (`node_modules/@nera-static/stan/canonical/`, without the leading dots):

| File | Repos |
|---|---|
| `.editorconfig` | all |
| `vitest.config.js` | all but `site` |
| `.husky/pre-push` | all but `site` |
| `.github/workflows/test.yml` | all but `site` |
| `.github/workflows/publish.yml` | published |
| `.github/dependabot.yml` | all |
| `.github/FUNDING.yml` | all |

A package under `nera-stan.nested` carries only `.editorconfig` and `vitest.config.js`: the hooks and the `.github/` files belong to the root of the repo it lives in.

The files are compared line by line after dropping full-line `#` comments and trailing blank lines, so a comment that explains the repo's own choice is no difference. The finding names the first line that differs, what nera-stan expected there and what it found.

`vitest.config.js` is compared by its structure, not byte by byte: it imports `neraConfig` from `@nera-static/test-utils/vitest` and ends in `export default neraConfig()`, with at most one object of the repo's own options, each with a comment why. `@nera-static/test-utils` itself imports the preset from the file its `./vitest` export names, since a package cannot install itself.

`--fix` writes a missing or differing canonical file, and a missing `vitest.config.js`. It never rewrites a `vitest.config.js` that exists, and never a variant with an open part.

### Variants

A few repos differ from a canonical file for a reason. Each such difference is a named variant, chosen under `nera-stan.variants`:

| File | Variant | For |
|---|---|---|
| `.github/workflows/test.yml` | `image-cache` | an `actions/cache` step for `@nera-static/plugin-images`' `.nera-cache` (theme-ansitz, theme-umwege and their starters) |
| `.github/workflows/test.yml` | `windows-smoke` | `@nera-static/mcp`'s Windows job |
| `.github/workflows/test.yml` | `dist-check` | `@nera-static/highlightjs-pug`'s check that the committed `dist/` is current |
| `.github/workflows/test.yml` | `validate-templates` | `@nera-static/theme-example`, which compiles its templates instead of linting and testing |
| `.github/workflows/publish.yml` | `image-cache` | as above |
| `.github/workflows/publish.yml` | `desktop-release` | `@nera-static/mcp`'s desktop extension release job and the job that deploys its hosted server |
| `.github/workflows/publish.yml` | `validate-templates` | as above |
| `.github/dependabot.yml` | `chokidar-major` | `@nera-static/nera`'s Dependabot ignore of chokidar majors |
| `.github/dependabot.yml` | `plugin-floors` | a theme that styles plugins: Dependabot leaves out minors and majors of `@nera-static/plugin-*`, since the theme is tested at its peer floors; patches still come |

The variant copies ship under `canonical/variants/<variant>/`. A line of a variant may hold an **open part**, written `{{any}}`, that matches any text in its place, such as the cache step's name, its `path:` before `.nera-cache` and the files its `key:` hashes. `--fix` does not write a variant with open parts: copy it from `node_modules/@nera-static/stan/canonical/variants/<variant>/` and fill them in by hand.

## Editor integration

Editors read `eslint.config.js`, so a repo's config is a single line that re-exports nera-stan's:

```js
import nera from '@nera-static/stan'

export default [...nera]
```

The default export is the config for the repo in the current directory, which is the repo root when the editor starts ESLint there. To build it for another root, use `createConfig`:

```js
import { createConfig } from '@nera-static/stan'

export default createConfig({ root: '/path/to/repo' })
```

Editors that run stylelint read `stylelint.config.js`; it re-exports nera-stan's stylelint config the same way:

```js
export { default } from '@nera-static/stan/stylelint'
```

That default export is the config for the repo in the current directory, with its `nera-stan.skip` entries for `css/*` rules applied. `@nera-static/stan/stylelint` also exports `createStylelintConfig({ pkg, settings })` to build it for another manifest, `customPropertyPrefixes(pkg)`, `TASTE_RULES` and `CSS_PREFIX` (`'css/'`). The `nera-stan` bin reads neither `eslint.config.js` nor `stylelint.config.js`.

The package also exports `detectKind(root)`, `kindOf(pkg)`, `KINDS`, `ALWAYS_IGNORED` and `CONFIG_KEY` (`'nera-stan'`).

## 🧩 Compatibility

Node.js `^22.22.2 || ^24.15.0 || >=26.0.0`, the range stylelint 18 and `stylelint-config-standard` declare; ESLint 10 and the plugins need no more than that. ESLint, `@eslint/js`, `globals`, `@stylistic/eslint-plugin`, `eslint-plugin-n`, `@eslint-community/eslint-plugin-eslint-comments` and `espree`, stylelint, `stylelint-config-standard` and `@stylistic/stylelint-plugin`, and `pug-lexer` and `pug-parser` come with the package. `@nera-static/plugin-utils` is a dependency for the helper names and the range `structure/plugin-utils-range` asks for.

The rule ids, the report format, the exit codes, the flags, the repo kinds, the `nera-stan` keys with their allowed values, the canonical files and their variants, and the exported ESLint and stylelint configs are the public contract. A new rule or a stricter option fails consumers' CI, so it ships as a minor only when the whole fleet is already green under it, otherwise as a major.

## 🧪 Development

```bash
npx vitest run
npm run lint
```

`npm test` runs Vitest in watch mode. `npm run lint` runs `nera-stan` on this repo itself. The tests build throwaway repos in a temp directory.

## 🤝 Contributing

See the [contributing guide](https://github.com/seebaermichi/nera/blob/main/CONTRIBUTING.md).

## 📦 License

MIT
