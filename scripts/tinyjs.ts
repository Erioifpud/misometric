import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import config from '../tinyjs.json' with { type: 'json' }

// Pinned from the release's checksums.txt. Review alongside minTinyjsVersion.
const checksums: Record<string, string> = {
  'linux-arm64': '0f1b9d7d00f2731cc5fb550cd87f47be6e07929c938995f1185fde690bfdfc85',
  'linux-x86_64': 'ea383a55e614bf3bb1cbdb7d8cc6334fa467c77d94027c119bbdda525d370b56',
  'macos-arm64': '181cbd80b9307c9bb6e312f487dcf4014efb186da8bbba739a88a9f18a891899',
  'macos-x86_64': '6f560a458e854483ee16fbb2573a411c55c8b880696195fce3cd24bd9ec142a8',
  'windows-arm64': '85e9d231cb2a1d4c61fe11457beab8354893aa5f562b35c23b19ffb848a9dcb9',
  'windows-x86_64': '4169e2e00933bdcfc612b5132f688ad76d3c5e314c6d0071e80ffc64e8d44e0f',
}
const windows = process.platform === 'win32'
const os = windows ? 'windows' : process.platform === 'darwin' ? 'macos' : process.platform
const target = `${os}-${process.arch === 'x64' ? 'x86_64' : process.arch}`
const version = config.minTinyjsVersion
const cache = resolve('node_modules/.cache/tinyjs')
const home = join(cache, `${version}-${target}`)
const runtime = windows ? 'tjs.exe' : 'tjs'

function run(command: string, args: string[]) {
  const result = spawnSync(command, args, { stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} 退出：${result.status ?? result.signal}`)
}

async function install() {
  if (!checksums[target]) throw new Error(`TinyJS 不支持此平台：${target}`)
  const asset = `tinyjs-${target}.${windows ? 'zip' : 'tar.gz'}`
  const url = `https://github.com/tarwin/tinyjsapp/releases/download/v${version}/${asset}`
  console.log(`首次构建：下载 TinyJS ${version} (${target})`)
  mkdirSync(cache, { recursive: true })
  const staging = mkdtempSync(join(cache, 'install-'))
  try {
    const file = join(staging, asset)
    run('curl', ['-fsSL', '--proto', '=https', '-o', file, url])
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(file)) hash.update(chunk)
    if (hash.digest('hex') !== checksums[target]) throw new Error(`TinyJS ${asset} 校验失败，已停止安装`)

    // Windows ships a flat ZIP; the Unix archives include a top-level tinyjs directory.
    const dir = join(staging, 'cli')
    mkdirSync(dir)
    run('tar', ['-xf', file, '-C', dir, ...(windows ? [] : ['--strip-components=1'])])
    if (!existsSync(home)) renameSync(dir, home)
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

if (!existsSync(home)) await install()
// Same entry point as tinyjs and tinyjs.cmd, without shell quoting or global PATH changes.
run(join(home, 'bin', runtime), ['run', join(home, 'cli.js'), ...process.argv.slice(2)])
