import { PreviewAutomationControlReason } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class BrowserControlInterrupted extends Schema.TaggedError<BrowserControlInterrupted>()(
  "BrowserControlInterrupted",
  {
    message: Schema.String.pipe(
      Schema.withConstructorDefault(
        Effect.succeed("Browser control changed. Refresh the snapshot before trying again."),
      ),
    ),
    reason: PreviewAutomationControlReason.pipe(
      Schema.withConstructorDefault(Effect.succeed("interrupted" as const)),
    ),
  },
) {}

// JOCA: U5
const ANNOTATION_HOLD_TTL_MS = 30_000;

const humanAnnotating = () =>
  new BrowserControlInterrupted({
    message: "The user is annotating this tab.",
    reason: "humanAnnotating",
  });

/** A hold lapses 30 s after its last renewal, so a client that drops cannot pin a tab. */
export class AnnotationHolds {
  private readonly holds = new Map<
    string,
    { threadId: string; tabId: string | null; expiresAt: number }
  >();

  private readonly now: () => number;

  constructor(now: () => number) {
    this.now = now;
  }

  set(input: { threadId: string; tabId: string | null; held: boolean; holdId: string }) {
    const key = JSON.stringify([input.threadId, input.holdId]);
    if (!input.held) this.holds.delete(key);
    else
      this.holds.set(key, {
        threadId: input.threadId,
        tabId: input.tabId,
        expiresAt: this.now() + ANNOTATION_HOLD_TTL_MS,
      });
  }

  private live() {
    const now = this.now();
    for (const [key, hold] of this.holds) if (hold.expiresAt <= now) this.holds.delete(key);
    return [...this.holds.values()];
  }

  threadHeld(threadId: string) {
    return this.live().some((hold) => hold.threadId === threadId);
  }

  tabHeld(threadId: string, tabId: string) {
    return this.live().some((hold) => hold.threadId === threadId && hold.tabId === tabId);
  }
}

const settle = (work: Promise<unknown>) =>
  work.then(
    () => undefined,
    () => undefined,
  );

/** Reserves control immediately, but drains running work before the new owner can act. */
export class SessionControl {
  readonly agentId: string | null;
  private readonly onGenerationChange: () => void;
  private readonly around: <A>(run: () => Promise<A>, agent: boolean) => Promise<A>;
  private tail: Promise<unknown> = Promise.resolve();
  private latestHuman: {
    entry: { viewerId: string; key: string; input: unknown; run: (input: never) => Promise<void> };
    result: Promise<void>;
  } | null = null;
  private pending: Promise<void> = Promise.resolve();
  private readonly handoff = new Set<Promise<void>>();
  private owner: string | null = null;
  private epoch = 0;
  private closed = false;

  private readonly annotatingNow: () => boolean;

  constructor(
    agentId: string | null,
    onGenerationChange: () => void = () => {},
    /** Wraps each piece of work once its turn comes, so the page paints for it. */
    around: <A>(run: () => Promise<A>, agent: boolean) => Promise<A> = (run) => run(),
    annotating: () => boolean = () => false,
  ) {
    this.agentId = agentId;
    this.onGenerationChange = onGenerationChange;
    this.around = around;
    this.annotatingNow = annotating;
  }

  get controller() {
    return this.owner;
  }

  get annotating() {
    return this.annotatingNow();
  }

  get generation() {
    return this.epoch;
  }

  private enqueue<A>(run: () => Promise<A>, agent = false): Promise<A> {
    this.latestHuman = null;
    const result = this.tail.then(() => this.around(run, agent));
    this.tail = result.then(
      () => this.pending,
      () => this.pending,
    );
    return result;
  }

  /** An action can respond before its navigation commits, while later actions still wait. */
  track(work: Promise<unknown>) {
    this.pending = Promise.all([this.pending, settle(work)]).then(() => undefined);
  }

  /** Viewer input stays responsive, but control handoffs still drain its navigations. */
  trackUntilHandoff(work: Promise<unknown>) {
    const settled = settle(work).finally(() => {
      this.handoff.delete(settled);
    });
    this.handoff.add(settled);
  }

  private assertOpen() {
    if (this.closed)
      throw new BrowserControlInterrupted({
        message: "This browser tab is closed.",
        reason: "closed",
      });
  }

  private changeOwner(owner: string | null) {
    this.latestHuman = null;
    this.owner = owner;
    this.epoch++;
    this.onGenerationChange();
  }

  private async action<A>(allowed: () => boolean, run: () => Promise<A>, deadlineMs?: number) {
    this.assertOpen();
    if (!allowed())
      throw new BrowserControlInterrupted({ message: "You do not control this browser tab." });
    const epoch = this.epoch;
    // Only agents act while nobody controls the tab.
    const agent = this.owner === null;
    return this.enqueue(async () => {
      this.assertOpen();
      if (epoch !== this.epoch || !allowed()) throw new BrowserControlInterrupted();
      if (deadlineMs !== undefined && performance.now() >= deadlineMs) {
        throw new DOMException(
          "This browser request expired before it could start.",
          "TimeoutError",
        );
      }
      return run();
    }, agent);
  }

  agentMayAct(agentId: string) {
    return this.agentId === null || this.agentId === agentId;
  }

  agent<A>(agentId: string, run: () => Promise<A>, deadlineMs?: number) {
    if (!this.agentMayAct(agentId))
      return Promise.reject(
        new BrowserControlInterrupted({
          message: "This tab belongs to another agent.",
          reason: "agentMismatch",
        }),
      );
    if (this.owner !== null)
      return Promise.reject(
        new BrowserControlInterrupted({
          message: "A human controls this tab.",
          reason: "humanControl",
        }),
      );
    if (this.annotating) return Promise.reject(humanAnnotating());
    return this.action(
      () => this.agentMayAct(agentId) && this.owner === null,
      // Work queued before the hold began must not run under it either.
      () => (this.annotating ? Promise.reject(humanAnnotating()) : run()),
      deadlineMs,
    );
  }

  agentCanActNow(agentId: string) {
    return this.agentMayAct(agentId) && this.owner === null && !this.annotating;
  }

  assertNotAnnotating() {
    if (this.annotating) throw humanAnnotating();
  }

  /** Read without control or queueing so agents can observe without delaying human input. */
  observe<A>(run: () => Promise<A>) {
    this.assertOpen();
    return this.around(run, true);
  }

  system<A>(run: () => Promise<A>) {
    this.assertOpen();
    return this.enqueue(async () => {
      this.assertOpen();
      return run();
    });
  }

  human<A>(viewerId: string, run: () => Promise<A>) {
    return this.action(() => this.owner === viewerId, run);
  }

  /**
   * Merge into only adjacent waiting work with the same key; the running action and
   * intervening actions keep their order. Work sharing a key must share its input type.
   */
  humanLatest<A>(
    viewerId: string,
    key: string,
    input: A,
    run: (input: A) => Promise<void>,
    merge: (waiting: A, next: A) => A = (_waiting, next) => next,
  ): Promise<void> {
    if (this.closed || this.owner !== viewerId) return this.human(viewerId, () => run(input));
    const latest = this.latestHuman;
    if (latest?.entry.viewerId === viewerId && latest.entry.key === key) {
      latest.entry.input = merge(latest.entry.input as A, input);
      latest.entry.run = run;
      return latest.result;
    }
    const entry = { viewerId, key, input, run };
    const result = this.human(viewerId, async () => {
      if (this.latestHuman?.entry === entry) this.latestHuman = null;
      await entry.run(entry.input);
    });
    this.latestHuman = { entry, result };
    return result;
  }

  async take(viewerId: string) {
    this.assertOpen();
    if (this.owner !== null && this.owner !== viewerId) {
      throw new BrowserControlInterrupted({ message: "Another viewer controls this browser tab." });
    }
    if (this.owner !== viewerId) this.changeOwner(viewerId);
    return this.human(viewerId, async () => {});
  }

  async release(viewerId: string, afterDrain: () => Promise<void> = async () => {}) {
    this.assertOpen();
    if (this.owner !== viewerId) {
      throw new BrowserControlInterrupted({
        message: "Only the controlling viewer can release this browser tab.",
      });
    }
    this.changeOwner(null);
    await this.enqueue(async () => {
      await Promise.all(this.handoff);
      await afterDrain();
    });
  }

  async disconnect(viewerId: string, afterDrain?: () => Promise<void>) {
    if (!this.closed && this.owner === viewerId) await this.release(viewerId, afterDrain);
  }

  async close() {
    if (!this.closed) {
      this.closed = true;
      this.changeOwner(null);
    }
    await this.tail;
  }
}
