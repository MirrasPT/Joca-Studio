import * as Context from "effect/Context";

/**
 * Joca Studio has no chat sharing. This is the one switch: nothing provides it, so no guest route
 * is served, no link is made or opens, and nothing a guest sent runs. No setting turns it back
 * on. Only the tests of the dormant code provide `true`. Stored shares are left as they are.
 */
export const GuestSharingAvailable = Context.Reference<boolean>("t3/guest/GuestSharingAvailable", {
  defaultValue: () => false,
});
