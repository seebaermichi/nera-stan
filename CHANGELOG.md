# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
