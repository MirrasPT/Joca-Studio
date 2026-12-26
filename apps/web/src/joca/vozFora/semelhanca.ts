/** Side of the small grey copy two screenshots are compared by. */
export const SKETCH_SIDE = 64;

/** Whether the screen really changed: a blinking cursor, a clock or a typed word does not count. */
export function changed(before: Uint8Array, now: Uint8Array): boolean {
  let different = 0;
  for (let i = 0; i < now.length; i++)
    if (Math.abs((before[i] ?? 0) - (now[i] ?? 0)) > 10) different++;
  return different > now.length / 100;
}
