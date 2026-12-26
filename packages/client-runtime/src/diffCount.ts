const formats = new Map<string | undefined, Intl.NumberFormat>();

/** `locale` is the app's language: without it, the number follows the device. */
export function formatDiffCount(count: number, locale?: string): string {
  let format = formats.get(locale);
  if (format === undefined) formats.set(locale, (format = new Intl.NumberFormat(locale)));
  return format.format(count);
}
