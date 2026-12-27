// Host-side helpers for the local sidebar. No agent tools expose these checks.
import { randomUUID } from 'node:crypto'
import { constants, readFileSync } from 'node:fs'
import { access, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'

// Do not resolve relative names against the plugin process, probe remote shares,
// or open a file, pipe or device to decide whether it is a readable attachment.
export async function checkAttachments(paths) {
  if (!Array.isArray(paths) || paths.length > 64 ||
      paths.some(path => typeof path !== 'string' || !path || path.length > 32767 || /[\0\r\n]/.test(path))) {
    return null
  }
  async function check(path) {
    if (!isAbsolute(path) || path.startsWith('//') ||
        (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(path))) return 'unreadable'
    try {
      if (!(await stat(path)).isFile()) return 'unreadable'
      await access(path, constants.R_OK)
      return 'ok'
    } catch (error) {
      return ['ENOENT', 'ENOTDIR'].includes(error?.code) ? 'missing' : 'unreadable'
    }
  }
  return Promise.all(paths.map(check))
}

// Missing, malformed and explicitly cleared settings are separate states.
// A real I/O error must stop a save, even when an earlier read also failed.
export const INVALID_PROFILE_SETTING = Symbol('invalid profile setting')

export function readProfileSettings(file, parse) {
  let data
  try {
    data = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    if (error instanceof SyntaxError) return INVALID_PROFILE_SETTING
    throw error
  }
  return data?.version === 1 ? parse(data) : INVALID_PROFILE_SETTING
}

export function readProfileBudget(file) {
  return readProfileSettings(file, ({ dailyBudgetUsd: value }) =>
    value === null || (Number.isFinite(value) && value >= 0) ? value : INVALID_PROFILE_SETTING)
}

// During a Host reload, two instances can share a profile but have different
// configuration locks. Serialize the final read and replacement by file.
const profileWrites = new Map()

export async function writeProfileSettings(file, settings, isCurrent) {
  const temporary = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, JSON.stringify({ version: 1, ...settings }), { flag: 'wx', mode: 0o600 })
    const prior = profileWrites.get(file) ?? Promise.resolve()
    const commit = prior.then(async () => {
      if (!isCurrent()) return false
      await rename(temporary, file)
      return true
    })
    const done = commit.then(() => {}, () => {})
    profileWrites.set(file, done)
    try {
      return await commit
    } finally {
      if (profileWrites.get(file) === done) profileWrites.delete(file)
    }
  } finally {
    await unlink(temporary).catch(() => {})
  }
}
