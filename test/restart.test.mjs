import assert from 'node:assert/strict'
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { testing } from '../index.js'
import { readRestarts, restartFile } from '../src/valley-restart.js'

const at = clock => new Date('2026-12-28T' + clock + ':00Z').toISOString()
const item = (id, time, extra) => ({
  id, title: '【谷价】private title', kind: 'at', status: 'active', prompt: 'private prompt',
  updatedAt: at('07:40'), scheduledAt: at(time), ...extra,
})

async function scenario(t, items) {
  const dir = await mkdtemp(join(tmpdir(), 'valley-restart-'))
  const config = testing.resolveConfig({
    timeZone: 'UTC', windowsSource: 'config', windows: [{ start: '07:00', end: '08:30' }],
  })
  let time = Date.parse(at('07:50'))
  const original = Date.now
  Date.now = () => time
  const edits = []
  const ctx = {
    get: key => key === 'profileContext' ? { dir } : null,
    schedule: {
      async list() { return { items } },
      async view({ id }) { return items.find(row => row.id === id) },
      async history({ id }) {
        return { id, records: [], earlierRecordsUnavailable: false, earlierRecordsPruned: false }
      },
      async edit(request) {
        const task = items.find(row => row.id === request.id)
        if (!task || task.updatedAt !== request.expectedUpdatedAt) return { code: 'schedule_conflict' }
        edits.push(request)
        task.status = request.patch.active ? 'active' : 'paused'
        if (request.patch.timing) task.scheduledAt = request.patch.timing.at
        task.updatedAt = new Date(Math.max(time, Date.parse(task.updatedAt) + 1)).toISOString()
        return { ...task }
      },
    },
  }
  const file = restartFile(ctx, config.titlePrefix)
  t.after(async () => {
    Date.now = original
    await unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error })
    await rmdir(dir)
  })
  assert.equal(dirname(restartFile(ctx, '../arbitrary/path')), dir)
  await testing.parkForRestart(ctx, config, file)
  return {
    config, ctx, file, edits,
    async restore(clock) {
      time = Date.parse(at(clock))
      await testing.restoreAfterRestart(ctx, config, file, () => true)
    },
  }
}

test('a restart stores no task content and restores only unchanged pauses it owns', async t => {
  const items = [
    item('valid', '08:00'), item('edited', '08:05'), item('deleted', '08:10'),
    item('manual', '08:00', { status: 'paused' }), item('other', '08:00', { title: 'other' }),
    item('delivered', '08:15', { lastDelivery: {} }), item('running', '08:15', { executionActive: true }),
    item('unversioned', '08:15', { updatedAt: undefined }), item('daily', '08:15', { kind: 'daily' }),
  ]
  const { file, edits, restore } = await scenario(t, items)
  const metadata = await readFile(file, 'utf8')
  assert.doesNotMatch(metadata, /private|prompt|title|workspace|session/i)
  assert.deepEqual((await readRestarts(file)).map(row => row.id), ['valid', 'edited', 'deleted'])
  items[1].updatedAt = at('07:51')
  items.splice(2, 1)
  await restore('07:59')
  assert.deepEqual(edits.map(row => row.id), ['valid', 'edited', 'deleted', 'valid'])
  assert.equal(items[0].status, 'active')
  assert.equal(items[0].scheduledAt, at('08:00'))
  assert.equal(items[1].status, 'paused')
  assert.equal(items[2].status, 'paused')
  assert.deepEqual(await readRestarts(file), [])
})

test('a valid seat takes priority over a displaced appointment after a clean restart', async t => {
  const tasks = [item('displaced', '07:55'), item('valid', '08:00')]
  const { config, restore } = await scenario(t, tasks)
  config.windows = testing.resolveConfig({ windows: [{ start: '08:00', end: '08:30' }] }).windows
  await restore('07:51')
  assert.equal(tasks[1].scheduledAt, at('08:00'))
  assert.equal(tasks[0].scheduledAt, at('08:05'))
  assert.ok(tasks.every(row => row.status === 'active'))
})

test('same-window catch-up requires complete empty history and a fresh lead', async t => {
  const tasks = [item('catch-up', '07:51'), item('lost-history', '07:52'), item('received', '07:53')]
  const { ctx, restore } = await scenario(t, tasks)
  const history = ctx.schedule.history
  ctx.schedule.history = async ({ id }) => ({
    ...await history({ id }), earlierRecordsPruned: id === 'lost-history', records: id === 'received' ? [{}] : [],
  })
  await restore('07:57')
  assert.equal(tasks[0].status, 'active')
  assert.equal(tasks[0].scheduledAt, at('07:58'))
  assert.deepEqual(tasks.slice(1).map(row => row.status), ['paused', 'paused'])
})

test('a missed off-peak period is never replayed on the next restart', async t => {
  const tasks = [item('missed', '07:51')]
  const { restore, edits } = await scenario(t, tasks)
  await restore('09:30')
  await restore('10:00')
  assert.equal(edits.length, 1)
  assert.equal(tasks[0].status, 'paused')
})

test('unreadable or malformed restart metadata conveys no permission to resume', async t => {
  const tasks = [item('safe', '08:10')]
  const { file, restore, edits } = await scenario(t, tasks)
  const [marker] = await readRestarts(file)
  await writeFile(file, '{')
  await assert.rejects(restore('07:52'), SyntaxError)
  for (const markers of [[marker, marker], [marker, {}], null]) {
    await writeFile(file, JSON.stringify({ version: 1, markers }))
    await restore('07:53')
  }
  assert.equal(tasks[0].status, 'paused')
  assert.equal(edits.length, 1)
})
