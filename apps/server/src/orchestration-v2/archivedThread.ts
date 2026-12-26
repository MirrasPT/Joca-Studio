import * as DateTime from "effect/DateTime";

/**
 * Archiving ends a thread's work, and from then on only a scheduled task starts runs there. So a
 * run requested after the archive is a task's, or a wake of one, and keeps its tools and wakes.
 */
export const runsInThread = (
  thread: { readonly archivedAt: DateTime.Utc | null },
  requestedAt: DateTime.Utc | null | undefined,
): boolean =>
  thread.archivedAt === null ||
  (requestedAt != null && DateTime.isGreaterThan(requestedAt, thread.archivedAt));
