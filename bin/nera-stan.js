#!/usr/bin/env node
import { EXIT, USAGE, UsageError, formatFinding, formatSummary, lint, parseArgs, version } from '../src/cli.js'

try {
    const options = parseArgs(process.argv.slice(2))
    if (options.help) {
        process.stdout.write(`${USAGE}\n`)
    } else if (options.version) {
        process.stdout.write(`${version()}\n`)
    } else {
        const { findings, fixable } = await lint(options.dir, { fix: options.fix })
        for (const finding of findings) {
            process.stdout.write(`${formatFinding(finding)}\n`)
        }
        process.stderr.write(`${formatSummary(findings.length, fixable)}\n`)
        process.exitCode = findings.length > 0 ? EXIT.findings : EXIT.clean
    }
} catch (error) {
    const hint = error instanceof UsageError ? ' (see nera-stan --help)' : ''
    process.stderr.write(`nera-stan: ${error.message}${hint}\n`)
    process.exitCode = EXIT.error
}
