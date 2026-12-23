// The image module runs in browsers too, so it cannot import node:fs. getBuiltinModule reaches the
// same modules without an import that bundlers would trip over. Everything here returns undefined
// outside Node.js.

type Builtins = Pick<typeof import('node:process'), 'getBuiltinModule'>

function nodeRequire(): NodeJS.Require | undefined {
  const proc = (globalThis as { process?: Partial<Builtins> }).process
  return proc?.getBuiltinModule?.('node:module')?.createRequire(import.meta.url)
}

/** A .wasm file from node_modules, so nothing is downloaded at run time. */
export function wasmFromPackage(specifier: string): ArrayBuffer | undefined {
  try {
    const require = nodeRequire()
    if (!require) return undefined
    const { readFileSync } = require('node:fs') as typeof import('node:fs')
    return new Uint8Array(readFileSync(require.resolve(specifier))).buffer
  } catch {
    return undefined // bundled without node_modules: fall back to the default download
  }
}

/** A package the user may or may not have installed. */
export function requireOptional<T>(name: string): T | undefined {
  try {
    return nodeRequire()?.(name) as T | undefined
  } catch {
    return undefined
  }
}
