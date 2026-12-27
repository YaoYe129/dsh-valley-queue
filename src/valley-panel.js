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

// On Hosts without the config editor, keep the override beside the profile's
// restart metadata. Resolve it *before* exposing the first enqueue operation.
export function readProfileBudget(file) {
  let data
  try {
    data = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
  if (data?.version !== 1 || (data.dailyBudgetUsd !== null &&
      !(Number.isFinite(data.dailyBudgetUsd) && data.dailyBudgetUsd >= 0))) throw new Error('Invalid budget')
  return data.dailyBudgetUsd
}

export async function writeProfileBudget(file, dailyBudgetUsd) {
  return writeProfileSettings(file, { dailyBudgetUsd })
}

export async function writeProfileSettings(file, settings) {
  const temporary = file + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, JSON.stringify({ version: 1, ...settings }), { flag: 'wx', mode: 0o600 })
    await rename(temporary, file)
  } finally {
    await unlink(temporary).catch(() => {})
  }
}
