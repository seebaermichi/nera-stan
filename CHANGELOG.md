# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.7.0] - 2026-12-25

### Changed

-   The variant `desktop-release` of `.github/workflows/publish.yml` holds a third job, `deploy`: after the npm publish it runs the repo's `scripts/deploy-hosted.js` with the secret `FORGE_DEPLOY_URL`. Only `@nera-static/mcp` names this variant; its `publish.yml` without the job is now reported. Every other repo is checked as before.

## [1.6.0] - 2026-12-25

### Changed

-   The CSS check runs on stylelint 18, `stylelint-config-standard` 41 and `@stylistic/stylelint-plugin` 6 (before: 17, 40 and 5). Every Nera repo passes without a change to its CSS.
-   Five rules of the new standard config are on: `css/at-charset-rule-no-invalid`, `css/selector-no-deprecated`, `css/selector-no-invalid`, `css/selector-no-unmatchable` and `css/value-no-invalid`. They report errors, such as a selector that can never match or a value the browser cannot parse.
-   `css/declaration-property-value-no-unknown` now looks through custom properties: with `--theme-gap: red`, `top: var(--theme-gap)` is reported. A value that cannot be parsed and a sum such as `calc(1px + 2)` are now reported as `css/value-no-invalid` instead, so a `nera-stan.skip` entry or a `stylelint-disable` comment for the old rule no longer covers them.
-   nera-stan needs Node.js `^22.22.2 || ^24.15.0 || >=26.0.0` (before: `^22.13.0 || >=24`), the range stylelint 18 declares.
-   `structure/engines` allows `>=22.12.0` or `^22.22.2 || ^24.15.0 || >=26.0.0`. The second value replaces `^22.13.0 || >=24`, which is now reported.

### Removed

-   The rule id `css/declaration-block-single-line-max-declarations`: stylelint 18 removed the rule, which nera-stan had always switched off. A `nera-stan.skip` entry naming it is now exit code 2; delete the entry.

## [1.5.0] - 2026-12-24

### Added

-   The variant `plugin-floors` of `.github/dependabot.yml`, for a theme that styles plugins: Dependabot no longer proposes minors and majors of `@nera-static/plugin-*`. The theme is tested at the minors of its peer floors with copies of the plugins' templates in its fixture, so such a pull request could only fail; patches are still proposed. A repo that does not name the variant is checked as before.

## [1.4.0] - 2026-12-07

### Added

-   `structure/starter-tree` checks a starter that declares variants under `nera.starter.variants` (understood by `@nera-static/nera` 1.33.0 and later): the manifest and `nera.starter.default`, rule for rule as `nera new` checks them but reporting every problem; `variants` in `files`; one folder under `variants/` per declared id and nothing else; inside `variants/<id>/` only what `nera new` copies and an optional `README.md` ending in `## First steps`; and the byte-copy check against installed plugin views under each variant too. A starter without `nera.starter.variants` is checked as before, except that a `nera.starter.default` there is reported; no existing starter declares either, so none gets a new finding.

### Changed

-   For a starter that declares no variants, the finding for `variants` in `files` now names the `nera.starter.variants` declaration as the way to allow it.

## [1.3.0] - 2026-12-02

### Added

-   The exception key `nera-stan.configless` (a non-empty reason) for a plugin that reads no config file: `structure/plugin-tree` no longer wants `config/<name>.yaml` there and still checks the entry, `src/` and the bin. A `configless` plugin that has the config file is reported.
-   The exception key `nera-stan.exports` (export name → reason) for the public API a plugin's entry exports beside its hooks: `structure/plugin-tree` accepts the named exports and still reports every other one. A key is the name of one export (a JavaScript identifier other than `default`), so a wildcard re-export (`export * from`) and a default export are reported whatever the setting holds. A name the entry does not export, and a hook named there, is reported.
-   Both replace a `nera-stan.skip` of the whole rule `structure/plugin-tree`. A `configless` or an `exports` name without a reason, a key under `exports` that is no export name (`default`, an empty key, the text of an `export *`), and either key in a repo that is no plugin, is exit code 2.

### Changed

-   The `structure/plugin-tree` messages for a missing `config/<name>.yaml` and for an export that is no hook now name the setting that covers a deliberate case; for a default export and an `export *` the message says that no setting does.

## [1.2.0] - 2026-11-30

### Added

-   The exception key `nera-stan.nested` (a non-empty reason) for a package inside a larger repo, such as nera-pro's `file-service/`: the canonical check no longer wants `.husky/pre-push` and the `.github/` files there, which the repo's root owns, and still checks `.editorconfig`, `vitest.config.js` and the test scripts. A `nested` without a reason is exit code 2.

### Fixed

-   The `dist-check` variant of `test.yml` now has the canonical Node-matrix comment ("`engines` declares `>=22.12.0` to match") instead of "`engines` is unchanged". The comment is not compared, so no check result changes.

## [1.1.0] - 2026-11-28

### Added

-   A CSS check: stylelint with one shipped configuration (`stylelint-config-standard`, `@stylistic` with indent 4 and single quotes, a BEM `selector-class-pattern` that also allows highlight.js's classes, and a `custom-property-pattern` for `--theme-*`, a plugin's `--nera-<name>-*` and a theme's own prefix). Eight rules of taste or of doubtful results are switched off. Rule ids carry the `css/` prefix, plus `css/parse-error`, `css/needless-disable` and `css/descriptionless-disable`. `--fix` applies stylelint's fixes.
-   A Pug check: `pug/syntax` (every template lexes and parses, without following includes), `pug/indent`, `pug/no-tabs`, `pug/quotes` and `pug/class-pattern`. `--fix` re-indents a template indented by 2 spaces per level to 4, moving text blocks, filters, comments and code blocks as a whole so the whitespace inside them stays; a file with tabs, another indentation width, or a result that would not parse to the same tree is left alone.
-   Structure checks per repo kind: `structure/package-key-order` (with `private` right after `version`), `structure/engines`, `structure/plugin-utils-range`, `structure/changelog-in-files`, `structure/npm-pkg-fix`, `structure/plugin-tree`, `structure/theme-tree`, `structure/starter-tree`, `structure/readme-badges`, `structure/readme-outline`, `structure/changelog-format`, `structure/license`, `structure/canonical-file`, `structure/test-scripts` and `structure/test-layout`. `--fix` reorders `package.json`, adds `CHANGELOG.md` to `files`, writes the `npm pkg fix` forms, the test scripts and a missing or differing canonical file, and never writes through a symlink out of the repo. A theme README may carry the business themes' `## Business facts: \`app.business\`` section after Page types.
-   The canonical files ship in the package under `canonical/`: `.editorconfig`, `vitest.config.js`, `.husky/pre-push`, `test.yml`, `publish.yml`, `dependabot.yml` and `FUNDING.yml`, plus the variants `image-cache`, `windows-smoke`, `dist-check`, `validate-templates`, `desktop-release` and `chokidar-major`, whose open parts are written `{{any}}`.
-   The exception keys `nera-stan.variants` (canonical file → variant name) and `nera-stan.skip` (rule id → reason) next to `nera-stan.ignores`. An unknown key, file, variant or rule id, or a skip without a reason, is exit code 2.
-   The stylelint config for editors: `export { default } from '@nera-static/stan/stylelint'`.

### Changed

-   The checks run one after the other and their findings merge into the one report, sorted by file, line and column. A new rule fails a repo that already runs nera-stan; this ships as a minor because no repo but nera-stan itself depends on it yet.
-   The README documents every rule family, the `nera-stan` keys with their allowed values, the canonical files and their variants.

## [1.0.1] - 2026-11-27

### Changed

-   README: a section on moving an existing repo to nera-stan (the editor export replaces `eslint.config.js`, one `--fix` sweep followed by a second run, exceptions, the sweep as a commit of its own). First release through CI with npm trusted publishing.

## [1.0.0] - 2026-11-27

### Added

-   First release: the bin `nera-stan [dir] [--fix]` (plus `--help` and `--version`) checks a Nera repo and prints one finding per line as `<file>:<line> <rule> <message>`, with a summary line on stderr. Exit codes: 0 clean, 1 findings, 2 usage or internal error.
-   Repo-kind detection from `package.json` alone: `core`, `starter`, `theme`, `plugin`, `site` and `tool`.
-   The shipped ESLint flat config (`@eslint/js` recommended, the `globals` presets, `@stylistic` formatting, `prefer-const`, `no-var`, `no-unused-vars`, `n/prefer-node-protocol`, unused `eslint-disable` comments reported, and every `eslint-disable` comment needs a reason after ` -- ` through `@eslint-community/eslint-comments/require-description`). The checked repo's own `eslint.config.js` is not read. `export default [...nera]` re-exports it for editors, and `createConfig({ root })` builds it for another root.
-   Ignores: `node_modules/`, `public/`, `dist/`, `coverage/`, `.nera-cache/`, `test/site/public/`, the repo's `.gitignore`, and the exception key `nera-stan.ignores` in `package.json`.
-   The Nera rules `nera/no-local-helper`, `nera/shared-logger`, `nera/no-copied-from`, `nera/hook-shape`, `nera/test-no-chdir`, `nera/test-no-cwd-path`, `nera/test-name` and `nera/test-helpers`.
-   `--fix` for the `@stylistic` rules, `n/prefer-node-protocol` and the self-fixing ESLint core rules, and for `nera/hook-shape` on `({ app, pagesData })`.
