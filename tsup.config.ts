import { defineConfig } from 'tsup'

export default defineConfig([
  {
    entry: {
      index: 'src/index.ts',
      image: 'src/image.ts',
      check: 'src/check.ts',
      verifiers: 'src/verifiers.ts',
    },
    format: ['esm', 'cjs'],
    dts: { compilerOptions: { ignoreDeprecations: '6.0' } },
    clean: true,
    shims: true, // import.meta.url in the CommonJS build
    target: 'es2022',
  },
  {
    // Node only: node:http and node:sqlite
    entry: { server: 'src/server.ts' },
    format: ['esm', 'cjs'],
    dts: { compilerOptions: { ignoreDeprecations: '6.0' } },
    shims: true,
    target: 'node20',
    removeNodeProtocol: false, // node:sqlite does not exist without the prefix
  },
  {
    entry: { cli: 'src/cli.ts' },
    format: ['esm'],
    target: 'node20',
    removeNodeProtocol: false,
    banner: { js: '#!/usr/bin/env node' },
  },
])
