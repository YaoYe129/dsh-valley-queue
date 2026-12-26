/**
 * Time-zone aware off-peak ("valley") window arithmetic for the valley-queue
 * plugin. Pure functions, no dependencies: every wall-clock conversion goes
 * through Intl.DateTimeFormat, so IANA zones and daylight-saving changes are
 * handled by the platform ICU data.
 *
 * A window is one local wall-clock span per day, e.g. 00:30–08:30 in
 * Asia/Shanghai. When `end` is not after `start` the span crosses midnight and
 * belongs to the day of its `start`.
 *
 * A window is either recurring or dated: with `weekdays` it repeats on those
 * days of the week (empty meaning every day); with `dates` it fires only on the
 * listed `YYYY-MM-DD` days, which is how a public holiday becomes a one-day
 * valley without turning into a weekly one.
 */

/** Milliseconds in one minute. */
const MINUTE_MS = 60_000

/**
 * How many days ahead `nextValleyStart` looks for a window.
 *
 * It must be at least the planner's own search range (`SEARCH_DAYS` in
 * valley-plan.js, 31), otherwise a schedule whose next valley is further out
 * than this horizon reports "none" while the planner happily plans inside it.
 */
export const NEXT_VALLEY_HORIZON_DAYS = 40

/** Cached Intl formatters, one per IANA zone. */
const formatterCache = new Map()

/** ISO weekday number by the English short weekday name. */
const WEEKDAY_BY_NAME = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }

/**
 * Rewrite an absolute instant as wall-clock fields in one zone.
 * @param {number} ms - absolute instant in milliseconds.
 * @param {string} timeZone - IANA zone name.
 * @returns {{year: number, month: number, day: number, hour: number, minute: number, second: number, weekday: number}}
 *   Civil fields; `weekday` is ISO 1 (Monday) through 7 (Sunday).
 */
export function zoneClock(ms, timeZone) {
  let formatter = formatterCache.get(timeZone)
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    })
    formatterCache.set(timeZone, formatter)
  }
  const fields = {}
  for (const part of formatter.formatToParts(new Date(ms))) {
    if (part.type !== 'literal') fields[part.type] = part.value
  }
  const hour = Number(fields.hour) % 24
  return {
    year: Number(fields.year),
    month: Number(fields.month),
    day: Number(fields.day),
    hour,
    minute: Number(fields.minute),
    second: Number(fields.second),
    weekday: WEEKDAY_BY_NAME[fields.weekday] ?? 0,
  }
}

/**
 * Zone offset at one instant: local wall-clock minus UTC, in milliseconds.
 * @param {number} ms - absolute instant in milliseconds.
 * @param {string} timeZone - IANA zone name.
 * @returns {number} Offset in milliseconds, east of UTC positive.
 */
function zoneOffsetMs(ms, timeZone) {
  const clock = zoneClock(ms, timeZone)
  const asUtc = Date.UTC(clock.year, clock.month - 1, clock.day, clock.hour, clock.minute, clock.second)
  return asUtc - Math.floor(ms / 1000) * 1000
}

/**
 * Convert one local wall-clock time in a zone to an absolute instant.
 *
 * A nonexistent local time (a daylight-saving gap) resolves to the instant the
 * same offset would produce, which is the first instant after the gap; an
 * ambiguous local time resolves to the earlier instant.
 * @param {{year: number, month: number, day: number, hour: number, minute: number, second?: number}} wall
 *   Local civil fields; `month` is 1-based.
 * @param {string} timeZone - IANA zone name.
 * @returns {number} Absolute instant in milliseconds.
 */
export function wallTimeToUtc(wall, timeZone) {
  const guess = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second ?? 0)
  const offset = zoneOffsetMs(guess, timeZone)
  let instant = guess - offset
  const settled = zoneOffsetMs(instant, timeZone)
  if (settled !== offset) instant = guess - settled
  return instant
}

/**
 * Parse one `HH:mm` or `HH:mm:ss` clock time.
 * @param {string} text - Clock text, e.g. `00:30`.
 * @returns {{hour: number, minute: number, second: number}} Parsed fields.
 */
export function parseClock(text) {
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(text).trim())
  if (match === null) throw new Error(`invalid clock time "${text}": expected HH:mm or HH:mm:ss`)
  const hour = Number(match[1])
  const minute = Number(match[2])
  const second = Number(match[3] ?? 0)
  if (hour > 23 || minute > 59 || second > 59) throw new Error(`invalid clock time "${text}": out of range`)
  return { hour, minute, second }
}

/**
 * Shift one civil day by whole days without a time zone.
 * @param {number} year - Four-digit year.
 * @param {number} month - 1-based month.
 * @param {number} day - Day of month.
 * @param {number} offsetDays - Whole days to add, negative allowed.
 * @returns {{year: number, month: number, day: number, weekday: number, flat: number}} Shifted civil day;
 *   `flat` is the day number as if it were midnight UTC, which makes day arithmetic and day-of-epoch
 *   comparisons plain numbers.
 */
function civilDay(year, month, day, offsetDays) {
  const shifted = new Date(Date.UTC(year, month - 1, day + offsetDays))
  const weekday = shifted.getUTCDay()
  const flat = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate())
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: weekday === 0 ? 7 : weekday,
    flat,
  }
}

/** Render one civil day as `YYYY-MM-DD`, the key a dated window is written in. */
function dateKeyOf(day) {
  const pad = value => String(value).padStart(2, '0')
  return `${String(day.year).padStart(4, '0')}-${pad(day.month)}-${pad(day.day)}`
}

/**
 * Whether one window is allowed to start on one civil day.
 *
 * A window that names explicit `dates` is a one-off span — a public holiday
 * priced as off-peak all day, for instance. Such a window matches those dates
 * and nothing else: the weekday rule would otherwise arm it again the following
 * week, which is exactly what a holiday is not. A window without dates keeps
 * the recurring weekday rule, where an empty list means every day.
 * @param {{weekdays: number[], dates?: string[]}} window - Normalized window.
 * @param {{year: number, month: number, day: number, weekday: number}} day - Civil day.
 * @returns {boolean} True when the window may start on that day.
 */
export function dayMatches(window, day) {
  const dates = Array.isArray(window?.dates) ? window.dates : []
  if (dates.length > 0) return dates.includes(dateKeyOf(day))
  return window.weekdays.length === 0 || window.weekdays.includes(day.weekday)
}

/**
 * Validate and normalize the configured windows.
 * @param {ReadonlyArray<{start?: string, end?: string, weekdays?: number[], dates?: string[]}>} windows - Raw config windows.
 * @returns {Array<{start: {hour: number, minute: number, second: number}, end: {hour: number, minute: number, second: number}, weekdays: number[], dates: string[]}>}
 *   Normalized windows; `weekdays` is an ISO weekday set, empty meaning every day; `dates` is a
 *   `YYYY-MM-DD` set that overrides the weekday rule when it is not empty.
 */
export function normalizeWindows(windows) {
  if (!Array.isArray(windows) || windows.length === 0) {
    throw new Error('at least one valley window must be configured')
  }
  return windows.map((window, index) => {
    const start = parseClock(window?.start ?? '00:30')
    const end = parseClock(window?.end ?? '08:30')
    const weekdays = Array.isArray(window?.weekdays) ? [...new Set(window.weekdays.map(Number))] : []
    for (const weekday of weekdays) {
      if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) {
        throw new Error(`valley window ${index}: weekdays must be integers 1 (Monday) through 7 (Sunday)`)
      }
    }
    const dates = Array.isArray(window?.dates) ? [...new Set(window.dates.map(String))] : []
    for (const date of dates) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T00:00:00Z`))) {
        throw new Error(`valley window ${index}: dates must be YYYY-MM-DD strings`)
      }
    }
    return { start, end, weekdays, dates }
  })
}

/** Seconds since local midnight of one clock time. */
function secondsOfDay(clock) {
  return clock.hour * 3600 + clock.minute * 60 + clock.second
}

/**
 * Find the valley window containing one instant.
 * @param {number} nowMs - Absolute instant in milliseconds.
 * @param {ReturnType<typeof normalizeWindows>} windows - Normalized windows.
 * @param {string} timeZone - IANA zone name.
 * @returns {{start: number, end: number, window: object} | null} Matching span, or null outside every window.
 */
export function valleyState(nowMs, windows, timeZone) {
  let current = null
  for (const window of windows) {
    for (const back of [-1, 0]) {
      const span = windowSpan(nowMs, window, back, timeZone)
      if (span === null) continue
      if (span.start <= nowMs && nowMs < span.end && (current === null || span.end > current.end)) {
        current = span
      }
    }
  }
  return current
}

/**
 * Follow adjacent or overlapping spans until a real break in cheap time, or
 * until the requested instant is covered. A finite horizon also handles 24/7.
 * @returns {number|null} Exclusive end reached, or null if the start is peak.
 */
export function continuousValleyEnd(fromMs, throughMs, windows, timeZone) {
  if (!Number.isFinite(fromMs) || !Number.isFinite(throughMs)) return null
  let span = valleyState(fromMs, windows, timeZone)
  if (span === null) return null
  while (span.end < throughMs) {
    const next = valleyState(span.end, windows, timeZone)
    if (next === null) break
    span = next
  }
  return span.end
}

/**
 * Find the first configured window start at or after one instant.
 * @param {number} nowMs - Absolute instant in milliseconds.
 * @param {ReturnType<typeof normalizeWindows>} windows - Normalized windows.
 * @param {string} timeZone - IANA zone name.
 * @param {number} [minLeadMs=0] - Minimum delay from `nowMs` to the returned start.
 * @returns {{start: number, window: object} | null} Next window start, or null when none is configured.
 */
export function nextValleyStart(nowMs, windows, timeZone, minLeadMs = 0) {
  const today = zoneClock(nowMs, timeZone)
  const earliest = nowMs + Math.max(0, minLeadMs)
  let best = null
  for (const window of windows) {
    // The horizon has to cover the planner's search range. It used to be 7 days,
    // while `planBatch` looks 31 days ahead: a schedule whose only valley sat
    // eight days out reported "no next window" and the resume planner rejected
    // tasks as capacity_exceeded even though the seat existed.
    for (let ahead = 0; ahead <= NEXT_VALLEY_HORIZON_DAYS; ahead++) {
      const day = civilDay(today.year, today.month, today.day, ahead)
      if (!dayMatches(window, day)) continue
      const start = wallTimeToUtc({ ...day, ...window.start }, timeZone)
      if (start < earliest) continue
      if (best === null || start < best.start) best = { start, window }
      // Later days of this rule cannot improve its earliest matching start.
      break
    }
  }
  return best
}

/**
 * Format one instant as wall-clock text in a zone.
 * @param {number} ms - Absolute instant in milliseconds.
 * @param {string} timeZone - IANA zone name.
 * @returns {string} Text such as `2026-11-18 00:30:00 (Asia/Shanghai)`.
 */
export function formatLocal(ms, timeZone) {
  const clock = zoneClock(ms, timeZone)
  const pad = value => String(value).padStart(2, '0')
  return `${clock.year}-${pad(clock.month)}-${pad(clock.day)} ${pad(clock.hour)}:${pad(clock.minute)}:${pad(clock.second)} (${timeZone})`
}

/**
 * Absolute instant of local midnight for the day containing one instant.
 * @param {number} ms - Absolute instant in milliseconds.
 * @param {string} timeZone - IANA zone name.
 * @returns {number} Absolute instant of 00:00:00 local time that day.
 */
export function startOfLocalDay(ms, timeZone) {
  const clock = zoneClock(ms, timeZone)
  return wallTimeToUtc({ year: clock.year, month: clock.month, day: clock.day, hour: 0, minute: 0, second: 0 }, timeZone)
}

/**
 * Keep second precision for rules that would change if rounded to a minute.
 * @param {{hour: number, minute: number, second?: number}} clock - Parsed clock time.
 * @returns {string} HH:mm or HH:mm:ss.
 */
export function clockText(clock) {
  const time = `${String(clock.hour).padStart(2, '0')}:${String(clock.minute).padStart(2, '0')}`
  return clock.second ? `${time}:${String(clock.second).padStart(2, '0')}` : time
}

/**
 * Resolve one window for the local day `offsetDays` away from `anchorMs`.
 *
 * Unlike {@link valleyState} this does not need the instant to fall inside the
 * window, which is what lets callers match a window by either edge.
 * @param {number} anchorMs - Instant whose local day anchors the search.
 * @param {{start: object, end: object, weekdays: number[], dates?: string[]}} window - Normalized window.
 * @param {number} offsetDays - Day offset from the anchor's local day.
 * @param {string} timeZone - IANA zone name.
 * @returns {{start: number, end: number, window: object} | null} Span, or null when the day does not match.
 */
export function windowSpan(anchorMs, window, offsetDays, timeZone) {
  const today = zoneClock(anchorMs, timeZone)
  const day = civilDay(today.year, today.month, today.day, offsetDays)
  if (!dayMatches(window, day)) return null
  const start = wallTimeToUtc({ ...day, ...window.start }, timeZone)
  const crossesMidnight = secondsOfDay(window.end) <= secondsOfDay(window.start)
  const endDay = civilDay(day.year, day.month, day.day, crossesMidnight ? 1 : 0)
  const end = wallTimeToUtc({ ...endDay, ...window.end }, timeZone)
  return { start, end, window }
}

/** Exported for tests. */
export const internal = { civilDay, zoneOffsetMs, zoneClock, DAY_MS: 86_400_000, MINUTE_MS, windowSpan, secondsOfDay }
