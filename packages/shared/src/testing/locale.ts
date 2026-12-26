// Tests expect English formats. Node takes the default language from the computer (LANG on macOS
// and Linux, the user settings on Windows) and reads it once, so the setup files fix it here.
const LOCALE = "en-US";

const intl = Intl as unknown as Record<string, new (...args: unknown[]) => unknown>;
for (const name of [
  "Collator",
  "DateTimeFormat",
  "DisplayNames",
  "ListFormat",
  "NumberFormat",
  "PluralRules",
  "RelativeTimeFormat",
  "Segmenter",
]) {
  intl[name] = new Proxy(intl[name]!, {
    construct: (target, [locales, ...rest], newTarget) =>
      Reflect.construct(target, [locales ?? LOCALE, ...rest], newTarget),
    apply: (target, thisArg, [locales, ...rest]) =>
      Reflect.apply(target as unknown as () => unknown, thisArg, [locales ?? LOCALE, ...rest]),
  });
}

// These read the default themselves, without going through the constructors above.
for (const [prototype, method, position] of [
  [Number.prototype, "toLocaleString", 0],
  [BigInt.prototype, "toLocaleString", 0],
  [Date.prototype, "toLocaleString", 0],
  [Date.prototype, "toLocaleDateString", 0],
  [Date.prototype, "toLocaleTimeString", 0],
  [String.prototype, "toLocaleLowerCase", 0],
  [String.prototype, "toLocaleUpperCase", 0],
  [String.prototype, "localeCompare", 1],
] as const) {
  const original = Reflect.get(prototype, method) as (...args: unknown[]) => unknown;
  Reflect.set(prototype, method, function (this: unknown, ...args: unknown[]) {
    args[position] ??= LOCALE;
    return Reflect.apply(original, this, args);
  });
}

if (typeof navigator !== "undefined") {
  Object.defineProperty(navigator, "language", { configurable: true, get: () => LOCALE });
  Object.defineProperty(navigator, "languages", { configurable: true, get: () => [LOCALE] });
}
