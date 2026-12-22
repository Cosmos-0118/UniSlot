// Publishes the self-contained CP-SAT sidecar and places it where Tauri's externalBin expects it.
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const publishDir = path.join(root, 'solver-sidecar', 'bin', 'publish')

/** Newest redistributable CRT folder of any installed Visual Studio, if present. */
function redistDir() {
  const base = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft Visual Studio')
  const list = (dir) => (existsSync(dir) ? readdirSync(dir).sort().reverse() : [])
  for (const year of list(base)) {
    for (const edition of list(path.join(base, year))) {
      const msvc = path.join(base, year, edition, 'VC', 'Redist', 'MSVC')
      for (const version of list(msvc)) {
        const crt = list(path.join(msvc, version, 'x64')).find((name) => /^Microsoft\.VC\d+\.CRT$/.test(name))
        if (crt) return path.join(msvc, version, 'x64', crt)
      }
    }
  }
  return null
}

const project = path.join(root, 'solver-sidecar', 'UniSlot.Solver.csproj')
const redist = redistDir()
execFileSync(
  'dotnet',
  ['publish', project, '-c', 'Release', '-o', publishDir, '--nologo', ...(redist ? [`-p:VCRuntimeDir=${redist}`] : [])],
  { stdio: 'inherit' },
)

const binaries = path.join(root, 'src-tauri', 'binaries')
mkdirSync(binaries, { recursive: true })
const target = path.join(binaries, 'unislot-solver-x86_64-pc-windows-msvc.exe')
copyFileSync(path.join(publishDir, 'unislot-solver.exe'), target)
console.log(`Sidecar ready: ${target} (${(statSync(target).size / 1e6).toFixed(1)} MB)`)
