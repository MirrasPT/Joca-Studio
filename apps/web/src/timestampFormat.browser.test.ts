import { setLocale } from "gt-react";
import { expect, it } from "vite-plus/test";

import "./i18n/initializeI18n";
import { formatDateTimeTimestamp, formatShortTimestamp } from "./timestampFormat";

it("writes dates and times in the app's language, unless the person picks a format", async () => {
  const evening = new Date(2026, 11, 23, 17, 36).toISOString();
  await using _english = { [Symbol.asyncDispose]: () => setLocale("en") };
  await setLocale("pt-PT");
  expect(formatShortTimestamp(evening, "locale")).toBe("17:36");
  expect(formatDateTimeTimestamp(evening, "locale")).toMatch(/^23.*17:36$/);
  expect(formatShortTimestamp(evening, "12-hour")).toMatch(/^0?5:36/);
  await setLocale("en");
  expect(formatDateTimeTimestamp(evening, "locale")).toMatch(/Dec/);
});
