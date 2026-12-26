import * as DateTime from "effect/DateTime";

export function nextLocalHour(now: number): Date {
  const next = DateTime.toDate(DateTime.makeUnsafe(now));
  const offset = next.getTimezoneOffset();
  next.setHours(next.getHours() + 1, 0, 0, 0);
  // A repeated local hour can resolve to its earlier, already past occurrence.
  if (next.getTime() <= now) {
    next.setUTCMinutes(next.getUTCMinutes() + offset - next.getTimezoneOffset());
  }
  // A partial-hour DST gap can normalize a nonexistent 02:00 to 02:30.
  if (next.getMinutes() !== 0) next.setMinutes(60, 0, 0);
  return next;
}

/** The device's own formats, unless the app speaks another language than the device. */
export function dateLocale(
  language: string,
  device = Intl.DateTimeFormat().resolvedOptions().locale,
): string | undefined {
  return language === "en" || device.split("-")[0] === language.split("-")[0]
    ? undefined
    : language;
}

const zoneNameFormats = new Map<string, Intl.DateTimeFormat>();

/**
 * The server zone a fixed-time schedule runs in, in the app's language. The generic name is the
 * same all year, so a schedule reads alike whether or not its next run is known.
 */
export function scheduleTimeZoneLabel(
  timeZone: string | undefined,
  locale: string,
): string | undefined {
  if (timeZone === undefined) return undefined;
  if (timeZone === "Etc/UTC" || timeZone === "UTC" || timeZone === "GMT") return "UTC";
  const key = `${locale} ${timeZone}`;
  try {
    let format = zoneNameFormats.get(key);
    if (format === undefined) {
      format = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: "longGeneric" });
      zoneNameFormats.set(key, format);
    }
    return format.formatToParts().find((part) => part.type === "timeZoneName")?.value;
  } catch {
    return undefined;
  }
}
