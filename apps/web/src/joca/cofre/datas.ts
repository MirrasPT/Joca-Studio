import { timestampLocale } from "~/timestampFormat";

/** Day and time in the app's language; what does not read as a date shows as it came. */
export const dataCurta = (iso: string): string => {
  const data = new Date(iso);
  return Number.isNaN(data.getTime())
    ? iso
    : data.toLocaleString(timestampLocale(), { dateStyle: "medium", timeStyle: "short" });
};
