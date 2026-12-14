// npm test — the automatic checks of DyeFlow's rules (D4). Nothing to install:
// TypeScript (already in the project) turns tests/*.test.ts and the files they
// use into plain JavaScript in a temp folder, then Node's own test runner runs them.
//   npm test            all tests
//   npm test -- plan    only test files whose name contains "plan"
import ts from 'typescript'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'dyeflow-tests-'))
const only = process.argv[2] || ''
const done = new Set()

function resolveSrc(fromFile, spec) {
  let base
  if (spec.startsWith('@/')) base = path.join(root, spec.slice(2))
  else if (spec.startsWith('.')) base = path.resolve(path.dirname(fromFile), spec)
  else return null                                    // a package (react, crypto …)
  for (const ext of ['', '.ts', '.tsx', '.js', '/index.ts', '/index.tsx']) {
    const f = base + ext
    if (fs.existsSync(f) && fs.statSync(f).isFile()) return f
  }
  throw new Error(`Cannot find ${spec} (from ${path.relative(root, fromFile)})`)
}
function build(src) {
  if (done.has(src)) return
  done.add(src)
  const code = fs.readFileSync(src, 'utf8')
  let js = ts.transpileModule(code, { fileName: src, compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
  js = js.replace(/require\("([^"]+)"\)/g, (m, spec) => {
    const dep = resolveSrc(src, spec)
    if (!dep) return m
    build(dep)
    let rel = path.relative(path.dirname(target(src)), target(dep)).split(path.sep).join('/')
    if (!rel.startsWith('.')) rel = './' + rel
    return `require("${rel}")`
  })
  const t = target(src)
  fs.mkdirSync(path.dirname(t), { recursive: true })
  fs.writeFileSync(t, js)
}
const target = src => path.join(out, path.relative(root, src)).replace(/\.(tsx?|jsx?)$/, '.js')

const tests = fs.readdirSync(path.join(root, 'tests')).filter(f => /\.test\.tsx?$/.test(f) && f.includes(only))
if (!tests.length) { console.error('No test files' + (only ? ` matching "${only}"` : '')); process.exit(1) }
for (const f of tests) build(path.join(root, 'tests', f))
// packages (react, typescript …) are found in the project's node_modules
const env = { ...process.env, NODE_PATH: path.join(root, 'node_modules'), TZ: 'Asia/Kolkata' }
const r = spawnSync(process.execPath, ['--test', ...tests.map(f => target(path.join(root, 'tests', f)))], { stdio: 'inherit', env })
fs.rmSync(out, { recursive: true, force: true })
process.exit(r.status ?? 1)
