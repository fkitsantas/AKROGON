import type { NextConfig } from 'next'
import pkg from './package.json' with { type: 'json' }

// sharp is native and unused; Next traces it even with image optimisation off.
const native = ['node_modules/@img/**', 'node_modules/sharp/**']

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: import.meta.dirname,
  outputFileTracingExcludes: { '/*': native, 'next-server': native },
  // Next keeps these external by default, through symbolic links that zip files and File Manager break.
  transpilePackages: ['@mikro-orm/core', 'pg'],
  // Optional imports of packages we do not install. The stub throws, exactly as a missing package would.
  turbopack: { resolveAlias: Object.fromEntries(['tinyglobby', 'pg-native'].map((name) => [name, './src/platform/not-installed.ts'])) },
  images: { unoptimized: true },
  poweredByHeader: false,
  deploymentId: process.env.BUILD_SHA ?? pkg.version.replaceAll('.', '-'),
  // The version is read at run time (launcher/app.js), because the updater compares it.
  env: { AKROGON_BUILD: process.env.BUILD_SHA ?? 'local' },
}
export default config
