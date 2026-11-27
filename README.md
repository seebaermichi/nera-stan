# @nera-static/stan

[![Test](https://github.com/seebaermichi/nera-stan/actions/workflows/test.yml/badge.svg)](https://github.com/seebaermichi/nera-stan/actions/workflows/test.yml)
[![npm version](https://img.shields.io/npm/v/@nera-static/stan)](https://www.npmjs.com/package/@nera-static/stan)

The handwriting check of a [Nera](https://github.com/seebaermichi/nera) repo. `nera-stan` lints a plugin, theme, starter, the core, a tool or a site with one shipped ESLint configuration and the Nera rules. It reports every finding in one line format and ends with one exit code, so `npm run lint` fails in CI and in the `pre-push` hook on anything that breaks the fleet's style.

📖 **Documentation:** [nera.js.org](https://nera.js.org), with the style guide at [nera.js.org/docs/style-guide/](https://nera.js.org/docs/style-guide/)

## ✨ Features

-   One ESLint flat config for every Nera repo: `@eslint/js` recommended, the `globals` presets and the fleet's formatting through `@stylistic`
-   Eight Nera rules: no local copies of `@nera-static/plugin-utils` or `@nera-static/test-utils` helpers, the shared logger in plugin runtime code, the canonical hook shape, no "copied from" notes and no roadmap references in published files, and four test rules
-   Detects the repo kind from `package.json`, and each rule applies only to the kinds and files it is meant for
-   One report line per finding, `<file>:<line> <rule> <message>`, where each message names what is wrong and what to do
-   `--fix` applies only the fixes that have one obviously correct result, and only inside the checked repo
-   Ships ESLint and every plugin it uses as its own dependencies, so a repo installs one package
-   Needs nothing but the checked repo: no network, no workspace and no sibling folder

CSS, Pug and structure checks per repo kind are planned for a later release.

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
2. Replace the repo's `eslint.config.js` with the editor export (see [Editor integration](#editor-integration)) and remove the ESLint packages from its own `devDependencies`: nera-stan brings them.
3. Run `npx nera-stan --fix` once, then run `npx nera-stan` again. A fix can create a new finding: re-indenting a block can push a line past `max-len`.
4. Fix what is left by hand. Generated or vendored files that are not Nera code go into `nera-stan.ignores` (see [Ignored paths](#ignored-paths)); a single deliberate line gets an `eslint-disable-next-line <rule> -- <reason>` comment.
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

The file is relative to the checked repo, with `/` separators. The rule is an ESLint rule id (`nera/hook-shape`, `@stylistic/indent`, `no-var`, …), `parse-error` for a file ESLint cannot parse, or `eslint-directive` for an unused `eslint-disable` comment.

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

nera-stan never checks `node_modules/` and `.nera-cache/` at any depth, `public/`, `dist/` and `coverage/` at the repo root, and any `test/site/public/`. It also skips everything the repo's `.gitignore` ignores.

The only exception key is `nera-stan.ignores` in `package.json`, a list of globs relative to the repo root:

```json
{
    "nera-stan": {
        "ignores": ["test/markup/", "demo/demo.js"]
    }
}
```

Use it for generated or third-party files that live in the repo, such as built bundles or test fixtures copied from upstream. Anything other than an object with a list of non-empty strings under `ignores` is exit code 2. A single deliberate exception in code stays possible with an inline `// eslint-disable-next-line <rule> -- <reason>`.

## Rules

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

The package also exports `detectKind(root)`, `kindOf(pkg)`, `KINDS`, `ALWAYS_IGNORED` and `CONFIG_KEY` (`'nera-stan'`).

## 🧩 Compatibility

Node.js `^22.13.0 || >=24`, the range ESLint 10 and its plugins declare. ESLint, `@eslint/js`, `globals`, `@stylistic/eslint-plugin`, `eslint-plugin-n` and `espree` come with the package, and `@nera-static/plugin-utils` is a dependency for the helper names.

The rule ids, the report format, the exit codes, the flags, the repo kinds, the `nera-stan.ignores` key and the exported config are the public contract. A new rule or a stricter option fails consumers' CI, so it ships as a minor only when the whole fleet is already green under it, otherwise as a major.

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
