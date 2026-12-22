import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JavaScript so CI can run it before installing anything
import { plan } from '../../scripts/ci/plan.mjs'

const jobs = (...files: string[]) =>
  Object.entries(plan(files).jobs as Record<string, boolean>).filter(([, run]) => run).map(([job]) => job)

describe('CI plan', () => {
  it('runs nothing for documentation', () => {
    expect(jobs('README.md', 'docs/research.md', 'desktop/README.md', 'LICENSE')).toEqual([])
  })

  it('keeps the CLI and the desktop app apart', () => {
    expect(jobs('src/modules/scheduling/solver/metrics.ts')).toEqual(['cli'])
    expect(jobs('desktop/src/App.tsx')).toEqual(['frontend'])
    expect(jobs('desktop/src-tauri/src/main.rs')).toEqual(['rust', 'sidecar'])
  })

  it('follows dependencies', () => {
    expect(jobs('solver/cpsat/model.py')).toEqual(['cli', 'solver'])
    expect(jobs('desktop/solver-sidecar/Program.cs')).toEqual(['rust', 'installer', 'sidecar'])
    expect(jobs('desktop/src-tauri/icons/icon.ico')).toEqual(['installer', 'sidecar'])
  })

  it('runs everything for an unknown file, the CI itself, or no change list', () => {
    const all = ['cli', 'solver', 'frontend', 'rust', 'installer', 'sidecar']
    expect(jobs('something/new.txt')).toEqual(all)
    expect(jobs('.github/workflows/ci.yml')).toEqual(all)
    expect(Object.values(plan(null).jobs).every(Boolean)).toBe(true)
  })
})
