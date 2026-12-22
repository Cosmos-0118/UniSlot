// Decides which CI jobs a change needs. The table below is the whole policy; docs/CI.md explains it.
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const JOBS = ['cli', 'solver', 'frontend', 'rust', 'installer']

// A file takes every rule it matches. A file that matches none runs everything,
// so a missing rule makes CI slower, never blind.
export const RULES = [
  {
    paths: ['**/*.md', 'docs/**', 'LICENSE', '.gitignore', '**/.gitignore', '.github/dependabot.yml', '.github/workflows/release.yml'],
    jobs: [],
  },
  { paths: ['.github/workflows/ci.yml', 'scripts/ci/**'], jobs: JOBS },
  {
    paths: [
      'src/**', 'cli/**', 'tests/**', 'scripts/setup.mjs', 'scripts/setup-cpsat.ts', 'scripts/benchmark.ts',
      'package.json', 'package-lock.json', 'tsconfig.json', 'vitest.config.ts', 'eslint.config.js',
    ],
    jobs: ['cli'],
  },
  // The CLI parity tests drive the Python model, so they follow it.
  { paths: ['solver/cpsat/**'], jobs: ['solver', 'cli'] },
  {
    paths: ['desktop/src/**', 'desktop/index.html', 'desktop/vite.config.ts', 'desktop/tsconfig.json', 'desktop/eslint.config.js'],
    jobs: ['frontend'],
  },
  { paths: ['desktop/package.json', 'desktop/package-lock.json'], jobs: ['frontend', 'installer'] },
  { paths: ['desktop/src-tauri/src/**', 'desktop/src-tauri/tests/**', 'desktop/src-tauri/assets/**'], jobs: ['rust'] },
  // These change what is packaged, or how, so the installer is rebuilt on the pull request.
  {
    paths: [
      'desktop/src-tauri/Cargo.toml', 'desktop/src-tauri/Cargo.lock', 'desktop/src-tauri/build.rs',
      'desktop/src-tauri/tauri.conf.json', 'desktop/src-tauri/.cargo/**', 'desktop/src-tauri/capabilities/**',
      'desktop/solver-sidecar/**', 'desktop/scripts/build-sidecar.mjs',
    ],
    jobs: ['rust', 'installer'],
  },
  { paths: ['desktop/src-tauri/icons/**', 'desktop/scripts/make-icon.mjs'], jobs: ['installer'] },
]

/** @param {string[] | null} files changed paths, or null to run everything */
export function plan(files) {
  const wanted = new Set(files === null ? JOBS : [])
  const unknown = []
  for (const file of files ?? []) {
    const hits = RULES.filter((rule) => rule.paths.some((glob) => path.posix.matchesGlob(file, glob)))
    if (hits.length === 0) unknown.push(file)
    for (const job of hits.length === 0 ? JOBS : hits.flatMap((rule) => rule.jobs)) wanted.add(job)
  }
  const jobs = Object.fromEntries(JOBS.map((job) => [job, wanted.has(job)]))
  // The Rust build refuses to start without the solver binary, so both of its users need it built.
  return { jobs: { ...jobs, sidecar: jobs.rust || jobs.installer }, unknown }
}

// Usage: node scripts/ci/plan.mjs [<base-sha> <head-sha>]   (no arguments: everything)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [base, head] = process.argv.slice(2)
  const files = base && head
    ? execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', `${base}...${head}`], { encoding: 'utf8', maxBuffer: 64e6 })
        .split('\0')
        .filter(Boolean)
    : null
  const { jobs, unknown } = plan(files)
  const lines = Object.entries(jobs).map(([job, run]) => `${job}=${run}`)
  console.log(files ? `${files.length} changed file(s)` : 'No change list: running everything')
  if (unknown.length) console.log(`No rule for (running everything): ${unknown.join(', ')}`)
  console.log(lines.join('\n'))
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join('\n')}\n`)
}
