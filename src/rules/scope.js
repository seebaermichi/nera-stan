/**
 * References to the global `name`, whether declared as a global or left
 * unresolved; a local shadow is skipped.
 *
 * @param {object} scope - The program's global scope.
 * @param {string} name - The global's name, e.g. `console` or `process`.
 * @returns {object[]} ESLint scope references.
 */
export function globalReferences(scope, name) {
    const declared = scope.set.get(name)
    return declared
        ? declared.references
        : scope.through.filter((reference) => reference.identifier.name === name)
}
