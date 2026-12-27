/**
 * A Host drive may run before plugins start. Park future one-shots while the
 * schedule service is still available, then remember only the versions we
 * parked ourselves. The Host remains the only source of task content.
 */
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

export function restartFile(ctx, prefix) {
  let dir
  try {
    dir = ctx.get?.('profileContext')?.dir
  } catch {
    return null
  }
  if (typeof dir !== 'string' || !isAbsolute(dir)) return null
  const key = createHash('sha256').update(prefix).digest('hex').slice(0, 24)
  return join(dir, '.dsh-valley-queue-' + key + '.json')
}

export function waitingOnce(task) {
  return task?.kind === 'at' && task.status === 'active' && !task.lastDelivery &&
    !task.executionActive && typeof task.updatedAt === 'string' && !!task.updatedAt &&
    Number.isFinite(Date.parse(task.scheduledAt))
}

export function samePause(task, marker) {
  return !!marker && task?.id === marker.id && task.status === 'paused' && task.kind === 'at' &&
    task.updatedAt === marker.updatedAt && task.scheduledAt === marker.scheduledAt &&
    !task.lastDelivery && !task.executionActive
}

export async function writeRestarts(file, markers) {
  if (!markers.length) {
    await unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error })
    return
  }
  const temporary = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, JSON.stringify({ version: 1, markers }), { flag: 'wx', mode: 0o600 })
    await rename(temporary, file)
  } finally {
    await unlink(temporary).catch(() => {})
  }
}

export async function readRestarts(file) {
  let raw
  try {
    raw = await readFile(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  return parseMarkers(raw)
}

// Queue admission can run before the first asynchronous price lookup finishes.
// Recover only versioned, plugin-owned dispatch holds before exposing the tools.
export function readHolds(file) {
  try {
    return parseMarkers(readFileSync(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

function parseMarkers(raw) {
  const data = JSON.parse(raw)
  if (data?.version !== 1 || !Array.isArray(data.markers)) return []
  const ids = new Set()
  for (const value of data.markers) {
    if (typeof value?.id !== 'string' || !value.id || ids.has(value.id) ||
        typeof value.updatedAt !== 'string' || !value.updatedAt ||
        typeof value.scheduledAt !== 'string' || !Number.isFinite(Date.parse(value.scheduledAt))) return []
    ids.add(value.id)
  }
  return data.markers
}
