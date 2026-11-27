/**
 * Derive off-peak ("valley") windows from a peak-pricing schedule.
 *
 * `dsh-cost-meter` already owns the answer to "is this moment billed at peak
 * price": it keeps the peak windows, the schedule preset and the holiday list,
 * and it updates them when the provider changes its price sheet. This module
 * mirrors that arithmetic without importing the plugin (a `link:` install
 * cannot resolve another plugin's bare imports), so the queue can plan against
 * the same rules instead of a hand-written copy of them.
 *
 * The peak rule is evaluated the way cost-meter evaluates it:
 *   - peak windows are *UTC* hour ranges (fractional hours allowed; a window
 *     whose end is not after its start crosses midnight);
 *   - every schedule except `daily` treats Saturday and Sunday as off-peak for
 *     the whole day;
 *   - only `deepseek` (and unknown presets) also honours the Beijing-date
 *     holiday list;
 *   - the weekday is read in UTC for `ollama` / `utc-weekdays`, and in Beijing
 *     time (UTC+8) for every other preset.
 *
 * The result is expressed as recurring local wall-clock windows, which is the
 * shape the planner understands.
 */

/** Minutes in one day. */
const MINUTES_PER_DAY = 1440

/** Beijing is a fixed UTC+8 offset: no daylight saving, no drift. */
const BEIJING_OFFSET_MINUTES = 8 * 60

/** Presets that define their own peak windows in cost-meter. */
const PRESET_WINDOWS = {
  ollama: [{ start: 12, end: 18 }],
}

/** Presets that read the weekday in UTC instead of Beijing local time. */
const UTC_DAY_SCHEDULES = new Set(['ollama', 'utc-weekdays'])

/** Presets that ignore the holiday list. */
const HOLIDAY_FREE_SCHEDULES = new Set(['ollama', 'volcengine', 'utc-weekdays', 'daily'])

/** Wrap one minute offset into `[0, 1440)`. */
function wrapMinute(value) {
  const wrapped = value % MINUTES_PER_DAY
  return wrapped < 0 ? wrapped + MINUTES_PER_DAY : wrapped
}

/** Render one minute offset as `HH:mm`; 1440 renders as `00:00` (midnight). */
function clockOf(minute) {
  const pad = value => String(value).padStart(2, '0')
  const wrapped = wrapMinute(minute)
  return `${pad(Math.floor(wrapped / 60))}:${pad(wrapped % 60)}`
}

/**
 * Turn hourly peak ranges into merged minute intervals of one day.
 * @param {ReadonlyArray<{start?: number, end?: number}>} windows - UTC hour ranges.
 * @param {number} offsetMinutes - Frame offset in minutes (0 for UTC, 480 for Beijing).
 * @returns {Array<[number, number]>} Sorted, merged half-open intervals inside `[0, 1440)`.
 */
function peakIntervals(windows, offsetMinutes) {
  const raw = []
  for (const window of windows) {
    const start = Number(window?.start)
    const end = Number(window?.end)
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue
    // Work in durations so a frame offset can never collapse a full-day peak
    // into a zero-length one. `start === end` means "all day", exactly like the
    // `hour >= start || hour < end` branch of cost-meter's own comparison.
    let span = Math.round((end - start) * 60)
    while (span <= 0) span += MINUTES_PER_DAY
    if (span >= MINUTES_PER_DAY) {
      raw.push([0, MINUTES_PER_DAY])
      continue
    }
    const from = wrapMinute(Math.round(start * 60) + offsetMinutes)
    const to = from + span
    if (to <= MINUTES_PER_DAY) raw.push([from, to])
    else {
      raw.push([from, MINUTES_PER_DAY])
      raw.push([0, to - MINUTES_PER_DAY])
    }
  }
  raw.sort((left, right) => left[0] - right[0])
  const merged = []
  for (const interval of raw) {
    const last = merged[merged.length - 1]
    if (last !== undefined && interval[0] <= last[1]) last[1] = Math.max(last[1], interval[1])
    else merged.push([interval[0], interval[1]])
  }
  return merged
}

/**
 * Invert merged peak intervals into the off-peak gaps of one day.
 * @param {ReadonlyArray<[number, number]>} peaks - Merged peak intervals.
 * @returns {Array<[number, number]>} Half-open gaps with `start < end`.
 */
function gapsOf(peaks) {
  const gaps = []
  let cursor = 0
  for (const [start, end] of peaks) {
    if (start > cursor) gaps.push([cursor, start])
    cursor = Math.max(cursor, end)
  }
  if (cursor < MINUTES_PER_DAY) gaps.push([cursor, MINUTES_PER_DAY])
  return gaps
}

/**
 * Normalize the peak settings read from cost-meter into the shape this module needs.
 * @param {object} source - Peak settings.
 * @param {boolean} [source.enabled] - Whether peak pricing applies at all.
 * @param {ReadonlyArray<{start?: number, end?: number}>} [source.windows] - UTC hour ranges.
 * @param {string} [source.schedule] - Schedule preset name.
 * @param {ReadonlyArray<string>} [source.holidays] - Beijing-date holiday list.
 * @returns {{enabled: boolean, windows: ReadonlyArray<object>, schedule: string, holidays: ReadonlyArray<string>}}
 *   Normalized settings.
 */
export function normalizePeak(source) {
  const schedule = typeof source?.schedule === 'string' && source.schedule !== '' ? source.schedule : 'deepseek'
  const windows = Array.isArray(source?.windows) ? source.windows : (PRESET_WINDOWS[schedule] ?? [])
  const holidays = Array.isArray(source?.holidays) ? source.holidays : []
  return {
    enabled: source?.enabled === true,
    windows,
    schedule,
    holidays: HOLIDAY_FREE_SCHEDULES.has(schedule) ? [] : holidays,
  }
}

/** Whole-day valley window covering every weekday. */
const ALWAYS_VALLEY = [{ start: '00:00', end: '00:00', weekdays: [] }]

/**
 * Append one dated whole-day window per public holiday.
 *
 * cost-meter bills every listed holiday as off-peak for the whole day, so on
 * that date all 24 hours are a valley — including the hours the weekday rule
 * marks as peak. Expressing them as dated windows is what makes the holiday
 * apply on that one day instead of repeating every week, and it keeps the
 * recurring windows untouched for the days around it.
 * @param {Array<{start: string, end: string, weekdays: number[]}>} windows - Recurring windows.
 * @param {ReadonlyArray<string>} holidays - `YYYY-MM-DD` holidays, already validated.
 * @returns {Array<{start: string, end: string, weekdays: number[], dates?: string[]}>} Windows to plan against.
 */
function withHolidays(windows, holidays) {
  if (holidays.length === 0) return windows
  // `00:00`–`00:00` is a whole day: the end is not after the start, so the span
  // crosses midnight and covers exactly the 24 hours of its own date.
  return [...windows, { start: '00:00', end: '00:00', weekdays: [], dates: [...holidays] }]
}

/**
 * Keep only the holidays a dated window can express.
 * @param {ReadonlyArray<string>} holidays - Raw list from cost-meter.
 * @returns {string[]} Valid, deduplicated, sorted `YYYY-MM-DD` dates.
 */
function holidayDates(holidays) {
  const valid = holidays.filter(date => typeof date === 'string'
    && /^\d{4}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(Date.parse(`${date}T00:00:00Z`)))
  return [...new Set(valid)].sort()
}

/**
 * Turn a peak-pricing schedule into recurring valley windows.
 *
 * When peak pricing is disabled, or no peak window is configured, every moment
 * is billed at the base (off-peak) rate, so the whole day is a valley.
 * @param {object} source - Peak settings; see {@link normalizePeak}.
 * @returns {{windows: Array<{start: string, end: string, weekdays: number[], dates?: string[]}>, zone: string,
 *   schedule: string, holidaysIgnored: number, holidayDays: string[]}} Recurring and dated windows plus the
 *   zone they are written in; `holidaysIgnored` counts holidays that could not be expressed as a window.
 */
export function valleyWindowsFromPeak(source) {
  const peak = normalizePeak(source)
  if (!peak.enabled) {
    // Peak pricing is off, so every day is already a valley and the holiday
    // list adds nothing: reporting them as "ignored" would be misleading, so
    // the count is zero and no dated window is emitted.
    return { windows: ALWAYS_VALLEY, zone: 'Asia/Shanghai', schedule: peak.schedule, holidaysIgnored: 0, holidayDays: [] }
  }
  const holidays = holidayDates(peak.holidays)
  const frame = UTC_DAY_SCHEDULES.has(peak.schedule) ? 'utc' : 'beijing'
  const zone = frame === 'beijing' ? 'Asia/Shanghai' : 'UTC'
  const offsetMinutes = frame === 'beijing' ? BEIJING_OFFSET_MINUTES : 0
  const peaks = peakIntervals(peak.windows, offsetMinutes)
  if (peaks.length === 0) {
    return { windows: ALWAYS_VALLEY, zone, schedule: peak.schedule, holidaysIgnored: 0, holidayDays: [] }
  }
  const gaps = gapsOf(peaks)
  if (gaps.length === 0) {
    // Peak pricing covers every hour, so the only valley left is the holiday
    // list itself; without a holiday there is genuinely no seat to plan in.
    return { windows: withHolidays([], holidays), zone, schedule: peak.schedule, holidaysIgnored: 0, holidayDays: holidays }
  }
  // Every schedule except `daily` gives the whole weekend back to off-peak
  // pricing, so the workday windows are narrowed to Monday through Friday and a
  // second, full-day window takes over on Saturday and Sunday.
  const weekendOff = peak.schedule !== 'daily'
  const workdays = weekendOff ? [1, 2, 3, 4, 5] : []
  const windows = gaps.map(([start, end]) => ({ start: clockOf(start), end: clockOf(end), weekdays: [...workdays] }))
  if (weekendOff) windows.push({ start: '00:00', end: '00:00', weekdays: [6, 7] })
  return {
    windows: withHolidays(windows, holidays),
    zone,
    schedule: peak.schedule,
    holidaysIgnored: 0,
    holidayDays: holidays,
  }
}