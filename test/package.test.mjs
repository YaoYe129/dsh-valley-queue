import assert from 'node:assert/strict'
import { readFile, readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

/** Repository root, i.e. the directory npm packs. */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))

/** Read a repository file as UTF-8 text. */
function read(relative) {
  return readFile(path.join(root, relative), 'utf8')
}

/** Does this path exist on disk? */
async function exists(relative) {
  try {
    await stat(path.join(root, relative))
    return true
  } catch {
    return false
  }
}

/** Would the published tarball carry this path, given `files` in package.json? */
function shipped(relative) {
  const normalized = relative.split(path.sep).join('/')
  return manifest.files.some(entry => normalized === entry || normalized.startsWith(`${entry}/`))
}

test('the manifest only names paths that exist', async () => {
  for (const entry of manifest.files) {
    assert.ok(await exists(entry), `files entry ${entry} is missing`)
  }
})

test('the package version matches its release channel', () => {
  if (manifest.private === true) {
    assert.match(manifest.version, /^\d+\.\d+\.\d+-dev\.[1-9]\d*$/)
  } else if (manifest.publishConfig?.tag === 'preview') {
    assert.match(manifest.version, /^\d+\.\d+\.\d+-preview\.[1-9]\d*$/)
  } else {
    assert.match(manifest.version, /^\d+\.\d+\.\d+$/)
  }
})

test('the package exports and entry points resolve', async () => {
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.license, 'MIT')
  assert.ok(manifest.engines?.node, 'engines.node must be declared')
  assert.ok(manifest.engines?.dsh, 'engines.dsh must be declared')

  for (const [subpath, target] of Object.entries(manifest.exports)) {
    const locales = target.includes('*') ? ['en', 'zh'] : ['']
    for (const locale of locales) {
      const file = target.replaceAll('*', locale)
      assert.ok(await exists(file), `exports["${subpath}"] points at a missing file: ${file}`)
    }
  }
})

test('the manifest declares a host entry, a web client and a bundle patch', async () => {
  assert.equal(manifest.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.equal(manifest.dsh?.client?.platform, 'web')
  assert.ok(await exists('index.js'))
  assert.ok(await exists('client.js'))
})

test('every runtime file ships in the tarball', async () => {
  const runtime = [
    'index.js',
    'client.js',
    'cordis.patch.yml',
    'icon.svg',
    'locale/en.json',
    'locale/zh.json',
    'docs/DETAIL.md',
    'docs/DETAIL.zh.md'
  ]
  for (const name of await readdir(path.join(root, 'src'))) {
    if (name.endsWith('.js')) runtime.push(`src/${name}`)
  }

  for (const file of runtime) {
    assert.ok(await exists(file), `${file} is missing`)
    assert.ok(shipped(file), `${file} would be left out of the published tarball`)
  }
})

test('each locale carries the panel metadata the host reads', async () => {
  const locales = (await readdir(path.join(root, 'locale'))).filter(name => name.endsWith('.json'))
  assert.ok(locales.length >= 2, 'expected at least an English and a Chinese locale')

  for (const name of locales) {
    const locale = JSON.parse(await read(`locale/${name}`))
    assert.ok(typeof locale.meta?.title === 'string' && locale.meta.title.trim(), `${name}: meta.title is empty`)
    assert.ok(
      typeof locale.meta?.description === 'string' && locale.meta.description.length > 40,
      `${name}: meta.description is too short to describe the plugin`
    )
    assert.match(locale.meta.detail, /^docs\/DETAIL(\.[a-z]+)?\.md$/, `${name}: meta.detail must point into docs/`)
  }
})

test('each Harness overview opens with one local schedule and keeps the steps readable without images', async () => {
  const actions = {
    zh: ['加入任务', '排入队列', '打开会话'],
    en: ['Add task', 'Queue task', 'Open session']
  }
  for (const [lang, labels] of Object.entries(actions)) {
    const { meta } = JSON.parse(await read(`locale/${lang}.json`))
    const markdown = await read(meta.detail)
    const [header, ...body] = markdown.trim().split(/\r?\n/)
    const image = header.match(/^!\[([^\]]+)\]\(([^)\s]+)\)$/)
    assert.ok(image, `${meta.detail} needs an opening illustration with alt text`)
    assert.match(image[1], /00:30.*00:35.*00:40/)
    assert.equal(image[2], `overview-${lang}.webp`)
    const file = path.join(path.dirname(meta.detail), image[2])
    assert.ok(shipped(file), `${file} would be left out of the tarball`)
    const bytes = await readFile(path.join(root, file))
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP')
    assert.equal(bytes.readUInt32LE(4) + 8, bytes.length)

    assert.doesNotMatch(body.join('\n'), /!\[|<img\b/i)
    const steps = body.filter(line => /^\d+\. /.test(line))
    assert.equal(steps.length, labels.length)
    labels.forEach((label, i) => assert.ok(steps[i].includes(`**${label}**`), `${meta.detail} omits ${label}`))
    assert.ok(body.some(line => line.startsWith('> ') && line.includes('Harness')))
  }
})

test('the market preview keeps the 640×300 contract', async () => {
  const svg = await read('docs/preview.svg')
  assert.match(svg, /<svg\b/)
  assert.match(svg, /width="640"/)
  assert.match(svg, /height="300"/)
  assert.match(svg, /viewBox="0 0 640 300"/)

  for (const forbidden of ['<text', '<script', '<foreignObject', '<image']) {
    assert.ok(!svg.includes(forbidden), `docs/preview.svg must not contain ${forbidden}`)
  }
  assert.doesNotMatch(
    svg,
    /(?:href|xlink:href)\s*=\s*["'](?:https?:)?\/\//i,
    'docs/preview.svg must not load remote resources'
  )
})

test('the catalogue icon and screenshot paths are portable and ship with the package', async () => {
  const gallery = JSON.parse(await read('screenshots.json'))
  assert.ok(shipped('screenshots.json'))
  assert.ok(Array.isArray(gallery) && gallery.length >= 1 && gallery.length <= 8)
  assert.equal(new Set(gallery).size, gallery.length)
  const icon = 'docs/market-icon.png'
  for (const file of [icon, ...gallery]) {
    assert.match(file, /^docs\/[a-z0-9-]+\.png$/)
    assert.ok(shipped(file))
    const bytes = await readFile(path.join(root, file))
    assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    const w = bytes.readUInt32BE(16)
    const h = bytes.readUInt32BE(20)
    assert.ok(w && h)
    if (file === icon) assert.equal(w, h)
  }
})

test('the icon is a small standalone svg', async () => {
  const info = await stat(path.join(root, 'icon.svg'))
  assert.ok(info.size <= 256 * 1024, 'icon.svg must stay under 256 KiB')

  const svg = await read('icon.svg')
  assert.match(svg, /^<svg\b/)
  assert.match(svg, /viewBox="[^"]+"/)
  assert.doesNotMatch(svg, /(?:href|xlink:href)\s*=\s*["'](?:https?:)?\/\//i)
})

test('the bundle patch keeps the shipped defaults and documents them', async () => {
  const patch = await read('cordis.patch.yml')
  assert.match(patch, /name: 'dsh-valley-queue'/)
  assert.match(patch, /id: valley-queue/)
  assert.match(patch, /titlePrefix: '【谷价】'/)
  assert.match(patch, /^        windowEndReminder: false$/m)
  assert.match(patch, /^        minWindowRemainingSeconds: 900$/m)

  const config = patch.slice(patch.indexOf('config:'))
  const keys = [...config.matchAll(/^ {8}([A-Za-z][\w]*):/gm)].map(match => match[1])
  assert.ok(keys.includes('windows'), 'the patch must ship a default window')
  assert.ok(keys.includes('timeZone'))

  const readme = await read('README.md')
  for (const key of keys) {
    assert.ok(readme.includes(`\`${key}\``), `README.md does not document the config key ${key}`)
  }
})

test('the changelog tops out at the shipped version', async () => {
  const changelog = await read('CHANGELOG.md')
  const released = [...changelog.matchAll(/^## \[(\d+\.\d+\.\d+(?:-(?:dev|preview)\.[1-9]\d*)?)\]/gm)].map(match => match[1])
  assert.ok(released.length > 0, 'CHANGELOG.md has no version section')
  assert.equal(released[0], manifest.version, 'the newest changelog entry must match package.json')
})

test('every readme image resolves inside the package', async () => {
  for (const name of ['README.md', 'README.en.md']) {
    const content = await read(name)
    const images = [...content.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)].map(match => match[1])
    const local = images.filter(image => !/^https?:/i.test(image))
    assert.ok(local.length >= 4, `${name} should show the preview and the panel screenshots`)

    for (const image of images) {
      if (/^https?:/i.test(image)) {
        // Only badges may be remote; screenshots have to travel with the package.
        assert.match(
          image,
          /^https:\/\/(?:img\.shields\.io\/|github\.com\/YaoYe129\/dsh-valley-queue\/actions\/workflows\/)/i,
          `${name} links a remote image that is not a badge: ${image}`
        )
        continue
      }
      assert.ok(await exists(image), `${image} is missing`)
      assert.ok(shipped(image), `${image} would be left out of the tarball`)
    }
  }
})

test('both README files link to packaged files and document the matching archive and all tools', async () => {
  const tools = [...(await read('index.js')).matchAll(/name: '(valley_[a-z_]+)'/g)].map(match => match[1])
  assert.equal(new Set(tools).size, 11)
  for (const name of ['README.md', 'README.en.md']) {
    const content = await read(name)
    assert.ok(content.includes(`${manifest.name}-${manifest.version}.tgz`))
    for (const tool of tools) assert.ok(content.includes('`' + tool + '`'), `${name} omits ${tool}`)
    for (const [, target] of content.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
      if (target.startsWith('#') || /^https?:\/\//i.test(target)) continue
      assert.ok(await exists(target) && shipped(target), `${name} links outside the package to ${target}`)
    }
  }
})

test('all palette screenshots are distinct, readable PNG files shipped with both guides', async () => {
  const guides = await Promise.all(['README.md', 'README.en.md'].map(read))
  const images = []
  for (const palette of ['', 'aurora-', 'sunset-']) {
    for (const theme of ['dark', 'light']) {
      const file = `docs/panel-${palette}${theme}.png`
      assert.ok(shipped(file) && guides.every(guide => guide.includes(file)))
      const image = await readFile(path.join(root, file))
      assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
      assert.ok(image.readUInt32BE(16) > 0 && image.readUInt32BE(20) > 0)
      assert.ok(!images.some(other => other.equals(image)), `duplicate screenshot: ${file}`)
      images.push(image)
    }
  }
})

test('the license names the author', async () => {
  const license = await read('LICENSE')
  assert.match(license, /MIT License/)
  assert.match(license, /YaoYe129/)
})
