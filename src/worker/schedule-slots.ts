export type ScheduleCadence = { cadence: string; hour: number; minute: number; weekday: number | null }

// Returns the next scheduled occurrence STRICTLY AFTER `now`, interpreted in the
// process's local timezone (set via the standard TZ env var; default box-local).
// `now` is injected so this is a pure, deterministic function. South Africa has no
// DST, so the local setHours/setDate arithmetic below has no DST discontinuity.
export function nextSlotAfter(now: Date, s: ScheduleCadence): Date {
  if (s.cadence === "hourly") {
    const d = new Date(now)
    d.setMinutes(0, 0, 0)
    d.setHours(d.getHours() + 1) // top of the next hour is always strictly after now
    return d
  }
  if (s.cadence === "daily") {
    const d = new Date(now)
    d.setHours(s.hour, s.minute, 0, 0)
    if (d <= now) d.setDate(d.getDate() + 1)
    return d
  }
  // weekly
  const d = new Date(now)
  d.setHours(s.hour, s.minute, 0, 0)
  const target = s.weekday ?? 0
  let delta = (target - d.getDay() + 7) % 7
  if (delta === 0 && d <= now) delta = 7
  d.setDate(d.getDate() + delta)
  return d
}
