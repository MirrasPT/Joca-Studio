/**
 * This device's side of the audio queue: keeps each recording until its text is in the chat,
 * hands it to the machine that transcribes, and finishes what only a client can do.
 */
import {
  EnvironmentId,
  JOCA_AUDIO_CHUNK_BYTES,
  type JocaAudioAction,
  type JocaAudioChanged,
  type JocaAudioCleanupContext,
  type JocaAudioDetails,
  type JocaAudioEnqueue,
  type JocaAudioError,
  type JocaAudioReadInput,
  type JocaAudioPosted,
  type JocaAudioReadResult,
  JocaAudioRecording,
  JocaAudioTarget,
  type JocaAudioUpdate,
  jocaAudioMessageId,
  type SpeechTranscriptionOptions,
} from "@t3tools/contracts";
import {
  jocaAudioDestination,
  jocaAudiosNextInLine,
  jocaAudioTyped,
} from "@t3tools/shared/jocaAudio";
import { encodeSpeechWav } from "@t3tools/shared/speech";
import * as Base64 from "effect/encoding/Base64";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

const Entry = Schema.Struct({
  jobId: Schema.String,
  target: JocaAudioTarget,
  sequence: Schema.Number,
  /** Null until a machine is free to take it. */
  machineId: Schema.NullOr(EnvironmentId),
  /** This queue picked that machine, so it may pick again until the machine has a part of it. */
  picked: Schema.optionalKey(Schema.Boolean),
  /** Machines the person moved it away from, which must drop it once they are back. */
  left: Schema.optionalKey(Schema.Array(EnvironmentId)),
  /** Finished here, and kept only for the machines in `left`. */
  over: Schema.optionalKey(Schema.Boolean),
  /** The person let the chat's next audios go ahead of this one. */
  skipped: Schema.optionalKey(Schema.Boolean),
  reminded: Schema.optionalKey(Schema.Boolean),
  /** Null when another device recorded it and only its text comes here. */
  recording: Schema.NullOr(JocaAudioRecording),
  /** The machine may have part of it, so it can no longer go to another one. */
  started: Schema.Boolean,
  received: Schema.Boolean,
  wantsDraft: Schema.Boolean,
  cancelled: Schema.Boolean,
  rejected: Schema.Boolean,
  /** Saved before the machine lets go of the text, so closing the app in between loses nothing. */
  draft: Schema.NullOr(
    Schema.Struct({
      text: Schema.String,
      receiptId: Schema.String,
      /** Only what the person had typed, without the dictated words. */
      typed: Schema.optionalKey(Schema.Boolean),
      /** Going into the composer. After a restart it may be there already. */
      placing: Schema.optionalKey(Schema.Boolean),
    }),
  ),
});
type Entry = typeof Entry.Type;
const EntryJson = Schema.fromJsonString(Entry);
const encodeEntry = Schema.encodeSync(EntryJson);
const decodeEntry = Schema.decodeUnknownResult(EntryJson);

export interface JocaAudioStorage {
  readonly load: () => Promise<ReadonlyArray<string>>;
  readonly save: (jobId: string, entry: string, audio?: Uint8Array) => Promise<void>;
  readonly readAudio: (jobId: string) => Promise<Uint8Array | null>;
  readonly remove: (jobId: string) => Promise<void>;
}

export type JocaAudioReply<A> =
  | { readonly ok: true; readonly value: A }
  | { readonly ok: false; readonly reason: JocaAudioError["reason"] | "offline" };

export interface JocaAudioMachine {
  readonly enqueue: (input: JocaAudioEnqueue) => Promise<JocaAudioReply<JocaAudioChanged>>;
  readonly get: (jobId: string) => Promise<JocaAudioReply<JocaAudioDetails | null>>;
  readonly read: (input: JocaAudioReadInput) => Promise<JocaAudioReply<JocaAudioReadResult>>;
  readonly action: (input: JocaAudioAction) => Promise<JocaAudioReply<JocaAudioChanged>>;
}

/** A recording that gave no words. */
export interface JocaAudioAside {
  readonly jobId: string;
  readonly target: JocaAudioTarget;
  readonly sequence: number;
  readonly encoding: JocaAudioRecording["encoding"];
  /** Absent when another device recorded it. */
  readonly options: SpeechTranscriptionOptions | undefined;
  readonly bytes: Uint8Array;
  readonly silent: boolean;
}

type ThreadTarget = Extract<JocaAudioTarget, { readonly kind: "thread" }>;

/** This device could not store a recording: every other copy of it stays until `safe` settles. */
export interface JocaAudioUnsaved {
  /** The machine has it, it got stored after all, or it is done with. */
  readonly safe: Promise<void>;
}

export interface JocaAudioPorts {
  readonly storage: JocaAudioStorage;
  /** Null while it can't be reached, has no queue, or this client may not use it. */
  readonly machine: (id: EnvironmentId) => JocaAudioMachine | null;
  /** The machine for a recording that did not name one. */
  readonly pickMachine: () => EnvironmentId | null | Promise<EnvironmentId | null>;
  /** False while another window of this app looks after it. */
  readonly own: (jobId: string) => Promise<boolean>;
  /** Another machine that could take a recording from this one, if any is connected. */
  readonly otherMachine: (than: EnvironmentId | null) => EnvironmentId | null;
  /** Resolves once the draft is stored. `typed` text was there first, so it goes back on top. */
  readonly insertDraft: (
    target: JocaAudioTarget,
    text: string,
    jobId: string,
    typed: boolean,
  ) => Promise<void>;
  /**
   * Puts a recording without words where the person finds it later, and tells them. Absent on a
   * device with no such place; false when it did not fit.
   */
  readonly keepAside?: (audio: JocaAudioAside) => Promise<boolean>;
  /** Whether an earlier run already put it there. `typed` text went on top, on lines of its own. */
  readonly draftHas: (target: JocaAudioTarget, text: string, typed: boolean) => Promise<boolean>;
  readonly canPost: (target: ThreadTarget) => boolean;
  /** Posts as the person. The same audio twice makes one message. */
  readonly post: (
    target: ThreadTarget,
    audio: JocaAudioDetails,
  ) => Promise<JocaAudioReply<JocaAudioPosted>>;
  readonly newId: () => string;
  readonly now: () => number;
  readonly report: (message: string, error: unknown) => void;
}

export type JocaAudioStatus =
  | "unsent"
  | "sending"
  | "waiting"
  /** Its machine can't be reached. */
  | "away"
  | "transcribing"
  | "cleaning"
  | "delivering"
  | "draft"
  | "failed";

export type JocaAudioChoice = "cancel" | "retry" | "send" | "draft" | "skip" | "elsewhere";

export interface JocaPendingAudio {
  readonly jobId: string;
  readonly target: JocaAudioTarget;
  readonly sequence: number;
  readonly status: JocaAudioStatus;
  readonly errorCode: JocaAudioChanged["errorCode"];
  readonly waitingFor?: JocaAudioChanged["waitingFor"];
  /** It takes along something the person had typed. */
  readonly hasWritten: boolean;
  /** Its text goes to the composer, where the person has to send it. */
  readonly toDraft: boolean;
  /** This device could not store it, so it is lost if the app closes before it is sent. */
  readonly unsaved: boolean;
  /** It has waited for a long time, and the person was not told yet. */
  readonly forgotten: boolean;
  /** The machine has the whole recording, so this device is no longer needed. */
  readonly sent: boolean;
  readonly choices: ReadonlyArray<JocaAudioChoice>;
}

/** How often the app calls `check`. */
export const JOCA_AUDIO_CHECK_MS = 10_000;
/** A client that took a delivery and went quiet for this long has gone. */
const CLAIM_LAPSES_MS = 30_000;
const FIRST_RETRY_MS = 15_000;
const LAST_RETRY_MS = 5 * 60_000;
const FORGOTTEN_MS = 30 * 24 * 60 * 60_000;

const isOver = ({ state }: Pick<JocaAudioChanged, "state">) =>
  state === "delivered" || state === "cancelled";

/** Folds the machine's updates into every audio it still has to finish. */
export const foldJocaAudioUpdates = <E, R>(stream: Stream.Stream<JocaAudioUpdate, E, R>) =>
  stream.pipe(
    Stream.scan(
      (): ReadonlyArray<JocaAudioChanged> | null => null,
      (known, { reset, jobs }) => {
        const changed = new Set(jobs.map(({ jobId }) => jobId));
        return [
          ...(reset || !known ? [] : known.filter(({ jobId }) => !changed.has(jobId))),
          ...jobs.filter((job) => !isOver(job)),
        ];
      },
    ),
    Stream.filter((jobs) => jobs !== null),
  );

function machineStatus(job: JocaAudioChanged): JocaAudioStatus {
  if (job.delivering) return "delivering";
  switch (job.state) {
    case "transcribing":
      return "transcribing";
    case "preparing":
      return "cleaning";
    case "failed":
      return "failed";
    case "draft":
      return "draft";
    default:
      return "waiting";
  }
}

/** The machine could not make words of it, so a draft is only what the person had typed. */
const isWordless = ({ errorCode }: JocaAudioChanged) =>
  errorCode === "transcription" || errorCode === "no-speech";

const withoutWritten = ({ written: _written, ...recording }: JocaAudioRecording) => recording;

function machineChoices(
  job: JocaAudioChanged,
  keepsAside: boolean,
): ReadonlyArray<JocaAudioChoice> {
  if (job.delivering) return [];
  const skip = job.skipped ? [] : (["skip"] as const);
  switch (job.state) {
    case "uploading":
      return [...skip, "cancel"];
    case "failed":
      return [
        "retry",
        ...(isWordless(job) && !job.hasWritten && !keepsAside ? [] : (["draft"] as const)),
        ...skip,
        "cancel",
      ];
    case "draft":
      if (isWordless(job)) return ["draft", "cancel"];
      return job.target.kind === "thread" ? ["send", "draft", "cancel"] : ["draft", "cancel"];
  }
  if (job.intent === "draft") return ["cancel"];
  // Words that may be in the chat already can't become a draft: that would be a second message.
  const draft = job.maybeSent ? [] : (["draft"] as const);
  return [...(job.waitingFor ? skip : []), ...draft, "cancel"];
}

const isChat = (target: JocaAudioTarget, environmentId: EnvironmentId, threadId: string) =>
  target.kind === "thread" &&
  target.environmentId === environmentId &&
  target.threadId === threadId;

/** The audios of one chat, in the order they were recorded. */
export const jocaAudiosOfChat = (
  audios: ReadonlyArray<JocaPendingAudio>,
  environmentId: EnvironmentId,
  threadId: string,
) => audios.filter(({ target }) => isChat(target, environmentId, threadId));

/** The audios of one chat that waited for a long time without the person being told. */
export function jocaAudiosForgotten(audios: ReadonlyArray<JocaPendingAudio>) {
  for (const { forgotten, target } of audios)
    if (forgotten && target.kind === "thread") {
      const { environmentId, threadId } = target;
      const inChat = jocaAudiosOfChat(audios, environmentId, threadId);
      const jobIds = inChat.filter((audio) => audio.forgotten).map(({ jobId }) => jobId);
      return { environmentId, threadId, jobIds };
    }
  return null;
}

export class JocaAudioQueue {
  private readonly ports: JocaAudioPorts;
  private readonly entries = new Map<string, Entry>();
  /** Kept only until the machine has them, in case this device could not store them. */
  private readonly recent = new Map<string, Uint8Array>();
  private readonly contexts = new Map<string, JocaAudioCleanupContext>();
  private readonly machines = new Map<EnvironmentId, ReadonlyArray<JocaAudioChanged>>();
  private readonly claims = new Map<
    string,
    { readonly revision: number; readonly since: number }
  >();
  private readonly retries = new Map<string, { readonly tries: number; readonly at: number }>();
  private readonly uploading = new Set<string>();
  private readonly unsaved = new Set<string>();
  /** Settles the `safe` of a recording that is being added. */
  private readonly safety = new Map<string, () => void>();
  /** When the text typed with a silent audio was last asked for: the answer takes a moment. */
  private readonly unheard = new Map<string, number>();
  /** Being cancelled now, so nothing else gives their text back meanwhile. */
  private readonly cancelling = new Set<string>();
  /** Texts on their way from the machine to the composer. */
  private readonly handing = new Set<string>();
  private readonly listeners = new Set<() => void>();
  private snapshot: ReadonlyArray<JocaPendingAudio> = [];
  /** Work that never waits for each other: one lane for each machine and what it does. */
  private readonly lanes = new Map<string, { again: boolean; run: Promise<void> }>();

  constructor(ports: JocaAudioPorts) {
    this.ports = ports;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  readonly getSnapshot = (): ReadonlyArray<JocaPendingAudio> => this.snapshot;

  /** Picks up what an earlier run left, and looks again in case a change was missed. */
  check(): Promise<void> {
    this.lane("adopt", async () => {
      await this.adopt();
      void this.wake();
    });
    return this.idle();
  }

  /** Resolves once this device tried to store the recording; the rest goes on by itself. */
  async add(input: {
    readonly recording: JocaAudioRecording;
    readonly audio: Uint8Array;
    readonly machineId: EnvironmentId | null;
    readonly context?: JocaAudioCleanupContext;
  }): Promise<JocaAudioUnsaved | undefined> {
    const { recording, audio, machineId, context } = input;
    const { jobId, target, sequence } = recording;
    if (audio.byteLength === 0) throw new Error("The recording is empty.");
    this.recent.set(jobId, audio);
    if (context) this.contexts.set(jobId, context);
    await this.ports.own(jobId);
    const entry: Entry = {
      jobId,
      target,
      sequence,
      machineId,
      recording,
      started: false,
      received: false,
      wantsDraft: recording.intent === "draft",
      cancelled: false,
      rejected: false,
      draft: null,
    };
    this.entries.set(jobId, entry);
    this.publish();
    // Without room to store it, it still goes out from memory.
    this.unsaved.add(jobId);
    const safe = new Promise<void>((resolve) => this.safety.set(jobId, resolve));
    await this.store(entry);
    void this.wake();
    return this.unsaved.has(jobId) ? { safe } : undefined;
  }

  /** What a connected machine still has to finish, or null once it can't be reached. */
  machineChanged(id: EnvironmentId, jobs: ReadonlyArray<JocaAudioChanged> | null): void {
    if (jobs) this.machines.set(id, jobs);
    else this.machines.delete(id);
    this.publish();
    void this.wake();
  }

  /** Returns false when it changed meanwhile or its machine can't be reached now. */
  async choose(jobId: string, choice: JocaAudioChoice, chatGone = false): Promise<boolean> {
    const entry = this.entries.get(jobId);
    // Its text is about to be in the composer: too late to take it back.
    if (choice === "cancel" && this.handing.has(jobId)) return false;
    if (entry && choice === "elsewhere") return this.move(entry);
    if (entry && (!entry.received || !this.find(jobId))) {
      if (choice === "cancel") await this.cancelHere(entry, chatGone);
      else if (choice === "skip") await this.save({ ...entry, skipped: true });
      else if (entry.received) return false;
      else if (choice === "retry") await this.save({ ...entry, rejected: false });
      else if (choice === "draft" && entry.rejected) await this.draftHere(entry);
      else if (choice === "draft" && entry.recording && !entry.started)
        await this.save({
          ...entry,
          wantsDraft: true,
          recording: { ...entry.recording, intent: "draft" },
        });
      else return false;
      void this.wake();
      return true;
    }
    if (choice === "elsewhere") return false;
    const found = this.find(jobId);
    const machine = found && this.ports.machine(found.machineId);
    if (!found || !machine) return false;
    const { job, machineId } = found;
    if (choice === "cancel" && job.hasWritten && !chatGone)
      return this.cancelWritten(entry, machine, machineId, job);
    if (choice === "draft") {
      // Kept first: the text comes to the device that asked for it, even if it closes now.
      await this.save({ ...(entry ?? this.adopted(job)), machineId, wantsDraft: true });
      if (job.state === "draft") {
        void this.wake();
        return true;
      }
    }
    const reply = await machine.action({
      jobId,
      action: choice,
      expectedRevision: job.revision,
    });
    if (choice === "draft" && !reply.ok) {
      if (entry) await this.save(entry);
      else await this.forget(jobId);
    }
    if (choice === "skip" && reply.ok && entry) await this.save({ ...entry, skipped: true });
    if (choice === "send" && reply.ok && entry) await this.save({ ...entry, wantsDraft: false });
    void this.wake();
    return reply.ok;
  }

  /** An audio another device recorded, once its text comes here. */
  private adopted({ jobId, target, sequence }: JocaAudioChanged): Entry {
    return {
      jobId,
      target,
      sequence,
      machineId: null,
      recording: null,
      started: true,
      received: true,
      wantsDraft: false,
      cancelled: false,
      rejected: false,
      draft: null,
    };
  }

  /** Cancelling throws away what was said, never what the person had typed. */
  private async cancelHere(entry: Entry, chatGone = false): Promise<void> {
    const written = chatGone ? undefined : entry.recording?.written;
    await this.save({
      ...entry,
      cancelled: true,
      draft: written
        ? { text: jocaAudioTyped(written), receiptId: this.ports.newId(), typed: true }
        : null,
    });
  }

  private async cancelWritten(
    entry: Entry | undefined,
    machine: JocaAudioMachine,
    machineId: EnvironmentId,
    { jobId }: JocaAudioChanged,
  ): Promise<boolean> {
    if (this.cancelling.has(jobId)) return false;
    this.cancelling.add(jobId);
    try {
      const found = await machine.get(jobId);
      if (!found.ok || !found.value?.written) return false;
      const receiptId = this.ports.newId();
      const taken: Entry = {
        ...(entry ?? this.adopted(found.value)),
        machineId,
        // Kept first: closing the app now must not lose it.
        draft: { text: jocaAudioTyped(found.value.written), receiptId, typed: true },
      };
      await this.save(taken);
      const reply = await machine.action({
        jobId,
        action: "cancel",
        expectedRevision: found.value.revision,
        receiptId,
      });
      if (reply.ok) {
        await this.place(taken);
        await this.forget(jobId);
      } else if (reply.reason !== "offline") {
        if (entry) await this.save(entry);
        else await this.forget(jobId);
      }
      return reply.ok;
    } finally {
      this.cancelling.delete(jobId);
      void this.wake();
    }
  }

  /** Its machine refused it: the recording waits elsewhere, and what was typed comes back. */
  private async draftHere(entry: Entry): Promise<void> {
    const bytes = await this.localAudio(entry.jobId);
    if (!bytes || (await this.aside(entry, bytes, false))) return this.cancelHere(entry);
    if (!entry.recording?.written) return;
    const { recording } = entry;
    const text = jocaAudioTyped(entry.recording.written);
    const draft = { text, receiptId: this.ports.newId(), typed: true };
    await this.place({ ...entry, draft });
    await this.save({ ...entry, recording: withoutWritten(recording), draft: null });
  }

  private async aside(entry: Entry, bytes: Uint8Array, silent: boolean): Promise<boolean> {
    const { jobId, target, sequence, recording } = entry;
    const encoding = recording?.encoding ?? this.find(jobId)?.job.encoding;
    if (!encoding || !this.ports.keepAside) return false;
    const { options } = recording ?? {};
    return this.ports.keepAside({ jobId, target, sequence, encoding, options, bytes, silent });
  }

  /** It keeps its id, so it is one message even if both machines finish it. */
  private async move(entry: Entry): Promise<boolean> {
    const machineId = entry.recording && this.ports.otherMachine(entry.machineId);
    if (!machineId || !(await this.localAudio(entry.jobId))) return false;
    await this.save({
      ...entry,
      machineId,
      picked: false,
      started: false,
      received: false,
      rejected: false,
      draft: null,
      left: [
        ...(entry.left ?? []).filter((id) => id !== machineId),
        ...(entry.started && entry.machineId ? [entry.machineId] : []),
      ],
    });
    void this.wake();
    return true;
  }

  /** The person was told about an audio that has waited for a long time. */
  async reminded(jobId: string): Promise<void> {
    const entry = this.entries.get(jobId);
    if (entry) await this.save({ ...entry, reminded: true });
    const found = this.find(jobId);
    if (found)
      await this.ports
        .machine(found.machineId)
        ?.action({ jobId, action: "remind", expectedRevision: found.job.revision });
  }

  /** The chat was deleted, and what was still on its way to it goes too. */
  async chatDeleted(environmentId: EnvironmentId, threadId: string): Promise<void> {
    await Promise.all(
      this.snapshot
        .filter(({ target }) => isChat(target, environmentId, threadId))
        .map(({ jobId }) => this.choose(jobId, "cancel", true)),
    );
  }

  /** The recording as a file a player can open, from this device or from its machine. */
  async audio(jobId: string): Promise<{ bytes: Uint8Array; mimeType: string } | null> {
    const entry = this.entries.get(jobId);
    const found = this.find(jobId);
    const encoding = entry?.recording?.encoding ?? found?.job.encoding;
    if (!encoding) return null;
    const bytes =
      (await this.localAudio(jobId)) ??
      (found ? await this.machineAudio(jobId, found.machineId, found.job.byteLength) : null);
    if (!bytes) return null;
    if (encoding === "m4a") return { bytes, mimeType: "audio/mp4" };
    const samples =
      encoding === "pcm16" ? { s16le: bytes } : new Float32Array(new Uint8Array(bytes).buffer);
    return { bytes: new Uint8Array(encodeSpeechWav(samples)), mimeType: "audio/wav" };
  }

  /** Does everything that can be done now, and resolves once nothing is left to do. */
  wake(): Promise<void> {
    this.lane("pick", () => this.pick());
    for (const machineId of new Set([...this.entries.values()].map((entry) => entry.machineId)))
      this.lane(`entries:${machineId}`, () => this.advanceAll(machineId));
    for (const [machineId, jobs] of this.machines) {
      const places = new Set(
        jobs.flatMap(({ target }) =>
          target.kind === "thread" && target.environmentId !== machineId
            ? [target.environmentId]
            : [],
        ),
      );
      for (const place of places)
        this.lane(`deliver:${machineId}:${place}`, () => this.deliver(machineId, place));
    }
    this.publish();
    return this.idle();
  }

  private lane(name: string, round: () => Promise<void>): void {
    const busy = this.lanes.get(name);
    if (busy) {
      busy.again = true;
      return;
    }
    const lane = { again: true, run: Promise.resolve() };
    this.lanes.set(name, lane);
    lane.run = (async () => {
      await Promise.resolve();
      while (lane.again) {
        lane.again = false;
        try {
          await round();
        } catch (error) {
          this.ports.report("an audio could not go on; it will be tried again", error);
        }
      }
      this.lanes.delete(name);
      this.publish();
    })();
  }

  private async idle(): Promise<void> {
    while (this.lanes.size > 0) await Promise.all([...this.lanes.values()].map(({ run }) => run));
  }

  private inOrder(): ReadonlyArray<Entry> {
    return [...this.entries.values()].sort((a, b) => a.sequence - b.sequence);
  }

  /** Gives a machine to each recording that has none. */
  private async pick(): Promise<void> {
    for (const entry of this.inOrder()) {
      const { jobId, machineId, started, picked } = entry;
      if (started || entry.received || entry.cancelled) continue;
      if (machineId && !(picked && !this.ports.machine(machineId))) continue;
      // One machine keeps the order of a chat, so its next audios follow the ones still there.
      const next = this.machineOf(entry) ?? (await this.ports.pickMachine());
      const latest = this.entries.get(jobId);
      if (latest !== entry || next === machineId) continue;
      if (next && !this.ports.machine(next)) continue;
      await this.save({ ...entry, machineId: next, picked: true });
      void this.wake();
    }
  }

  private machineOf({ jobId, target }: Entry): EnvironmentId | null {
    const destination = jocaAudioDestination(target);
    for (const other of this.inOrder())
      if (
        other.jobId !== jobId &&
        other.machineId &&
        other.started &&
        !other.skipped &&
        !other.cancelled &&
        !other.over &&
        jocaAudioDestination(other.target) === destination
      )
        return other.machineId;
    for (const [machineId, jobs] of this.machines)
      if (
        jobs.some(
          (job) =>
            job.jobId !== jobId &&
            !job.skipped &&
            !this.entries.get(job.jobId)?.left?.includes(machineId) &&
            jocaAudioDestination(job.target) === destination,
        )
      )
        return machineId;
    return null;
  }

  private async advanceAll(machineId: EnvironmentId | null): Promise<void> {
    for (const entry of this.inOrder())
      if (entry.machineId === machineId) {
        try {
          await this.advance(entry);
        } catch (error) {
          this.ports.report("an audio could not go on; it will be tried again", error);
        }
      }
  }

  /** Entries stored by an earlier run, or by a window that has closed. */
  private async adopt(): Promise<void> {
    const stored = await this.ports.storage.load().catch((error: unknown) => {
      this.ports.report("could not read the stored recordings", error);
      return [];
    });
    for (const text of stored) {
      const decoded = decodeEntry(text);
      if (Result.isFailure(decoded)) {
        this.ports.report("a stored recording could not be read", decoded.failure);
        continue;
      }
      const entry = decoded.success;
      if (!this.entries.has(entry.jobId) && (await this.ports.own(entry.jobId)))
        this.entries.set(entry.jobId, entry);
    }
  }

  private async advance(entry: Entry): Promise<void> {
    if (this.entries.get(entry.jobId) !== entry) return;
    if (entry.left?.length) {
      const left: Array<EnvironmentId> = [];
      for (const id of entry.left)
        if ((await this.cancelOn(id, entry.jobId)) === "pending") left.push(id);
      const latest = this.entries.get(entry.jobId);
      if (!latest) return;
      if (left.length < entry.left.length) await this.save({ ...latest, left });
      return this.advanceHere(this.entries.get(entry.jobId)!);
    }
    return this.advanceHere(entry);
  }

  private async advanceHere(entry: Entry): Promise<void> {
    if (entry.over) return this.forget(entry.jobId);
    if (entry.cancelled) {
      const machineId = entry.started ? entry.machineId : null;
      let { draft } = entry;
      // What was typed does not wait for a machine that is off.
      if (draft && (!machineId || !this.ports.machine(machineId))) {
        await this.place(entry);
        draft = null;
        await this.save({ ...entry, draft });
      }
      const end = machineId
        ? await this.cancelOn(machineId, entry.jobId, draft?.receiptId)
        : "cancelled";
      if (end === "pending") return;
      if (draft && end === "cancelled") await this.place(entry);
      await this.forget(entry.jobId);
      return;
    }
    if (entry.received) return this.follow(entry);
    if (!entry.rejected && !this.isHeld(entry)) await this.upload(entry);
  }

  /** The machine can only keep the order of the recordings it knows about. */
  private isHeld({ target, sequence, jobId }: Entry): boolean {
    const destination = jocaAudioDestination(target);
    return [...this.entries.values()].some(
      (other) =>
        other.jobId !== jobId &&
        other.sequence < sequence &&
        !other.received &&
        !other.cancelled &&
        !other.skipped &&
        !other.over &&
        jocaAudioDestination(other.target) === destination,
    );
  }

  /**
   * `pending` until that machine will do nothing more with it, then whether this cancelled it or it
   * was `over` in some other way: in the chat, or cancelled by a device that took the text.
   */
  private async cancelOn(
    machineId: EnvironmentId,
    jobId: string,
    receiptId?: string,
  ): Promise<"pending" | "cancelled" | "over"> {
    const machine = this.ports.machine(machineId);
    if (!machine) return "pending";
    const found = await machine.get(jobId);
    if (!found.ok) return "pending";
    if (!found.value) return "cancelled";
    if (isOver(found.value))
      return receiptId && found.value.receiptId === receiptId ? "cancelled" : "over";
    const reply = await machine.action({
      jobId,
      action: "cancel",
      expectedRevision: found.value.revision,
      ...(receiptId ? { receiptId } : {}),
    });
    // Its own update may take a moment, and the audio must not come back on screen until then.
    const jobs = this.machines.get(machineId);
    if (reply.ok && jobs)
      this.machines.set(
        machineId,
        jobs.filter((job) => job.jobId !== jobId),
      );
    return reply.ok ? "cancelled" : "pending";
  }

  private async upload(initial: Entry): Promise<void> {
    let entry = initial;
    if (!entry.recording) return;
    const { machineId } = entry;
    const machine = machineId && this.ports.machine(machineId);
    if (!machineId || !machine) return;
    const { recording, jobId } = entry;
    let offset = 0;
    if (entry.started) {
      const found = await machine.get(jobId);
      if (!found.ok) return;
      if (found.value && found.value.state !== "uploading") {
        await this.save({ ...entry, received: true });
        void this.wake();
        return;
      }
      offset = found.value?.receivedBytes ?? 0;
    }
    const audio = await this.localAudio(jobId);
    if (audio?.byteLength !== recording.byteLength) {
      await this.save({ ...entry, rejected: true });
      return;
    }
    if (!entry.started) {
      entry = { ...entry, started: true };
      await this.save(entry);
    }
    this.uploading.add(jobId);
    this.publish();
    try {
      const context = this.contexts.get(jobId);
      while (true) {
        const reply = await machine.enqueue({
          ...recording,
          offset,
          data: Base64.encode(audio.subarray(offset, offset + JOCA_AUDIO_CHUNK_BYTES)),
          ...(context && offset + JOCA_AUDIO_CHUNK_BYTES >= audio.byteLength ? { context } : {}),
        });
        const latest = this.entries.get(jobId);
        if (!latest || latest.cancelled) return;
        if (!reply.ok) {
          if (reply.reason === "conflict" || reply.reason === "invalid")
            await this.save({ ...latest, rejected: true });
          return;
        }
        if (reply.value.state !== "uploading") {
          await this.save({ ...latest, received: true });
          if (!this.unsaved.has(jobId)) this.recent.delete(jobId);
          this.contexts.delete(jobId);
          void this.wake();
          return;
        }
        if (reply.value.receivedBytes <= offset) return;
        offset = reply.value.receivedBytes;
      }
    } finally {
      this.uploading.delete(jobId);
    }
  }

  private async follow(entry: Entry): Promise<void> {
    const { jobId, machineId } = entry;
    const machine = machineId && this.ports.machine(machineId);
    if (!machine || !machineId || !this.machines.has(machineId) || this.cancelling.has(jobId))
      return;
    const known = this.machines.get(machineId)?.find((job) => job.jobId === jobId);
    if (known && this.isUnheard(known)) {
      if (this.ports.now() - (this.unheard.get(jobId) ?? -Infinity) < FIRST_RETRY_MS) return;
      this.unheard.set(jobId, this.ports.now());
      await this.choose(jobId, "draft");
      return;
    }
    if (known && !entry.draft && !(known.state === "draft" && entry.wantsDraft)) return;
    const found = await machine.get(jobId);
    if (!found.ok) return;
    const details = found.value;
    if (!details) {
      // The machine lost it. This device still has the recording, unless it never did.
      if (entry.recording) await this.save({ ...entry, started: false, received: false });
      else await this.forget(jobId);
      return;
    }
    if (entry.draft && details.receiptId === entry.draft.receiptId) {
      this.handing.add(jobId);
      try {
        await this.place(entry);
        await this.handedBack(entry, isOver(details));
      } finally {
        this.handing.delete(jobId);
      }
      return;
    }
    if (details.state === "draft" && entry.wantsDraft)
      return this.takeDraft(entry, machine, details);
    if (isOver(details)) await this.forget(jobId);
    else if (entry.draft && !entry.wantsDraft) {
      // The app closed before the machine heard of it, so nothing was cancelled.
      if (entry.recording) await this.save({ ...entry, draft: null });
      else await this.forget(jobId);
    }
  }

  /** Nobody spoke: what was typed goes back by itself, and the audio leaves the queue. */
  private isUnheard(job: JocaAudioChanged): boolean {
    return (
      job.state === "failed" &&
      job.errorCode === "no-speech" &&
      job.receiptId === undefined &&
      (job.hasWritten === true || this.ports.keepAside !== undefined)
    );
  }

  /** The text is in the composer. The recording is over, or stays on the machine without it. */
  private async handedBack(entry: Entry, over: boolean): Promise<void> {
    if (over || !entry.recording) return this.forget(entry.jobId);
    await this.save({
      ...entry,
      recording: withoutWritten(entry.recording),
      draft: null,
      wantsDraft: false,
    });
  }

  private async takeDraft(
    entry: Entry,
    machine: JocaAudioMachine,
    details: JocaAudioDetails,
  ): Promise<void> {
    const { jobId } = entry;
    const words = details.cleaned ?? details.original;
    const receiptId = entry.draft?.receiptId ?? this.ports.newId();
    const draft =
      words === undefined
        ? { text: details.written ? jocaAudioTyped(details.written) : "", receiptId, typed: true }
        : { text: words, receiptId };
    const taken = { ...entry, draft };
    await this.save(taken);
    const isKept =
      words !== undefined ||
      (this.ports.keepAside !== undefined && (await this.asideOf(entry, details)));
    const answer = { jobId, expectedRevision: details.revision, receiptId };
    this.handing.add(jobId);
    try {
      const reply = await machine.action(
        isKept ? { ...answer, action: "draft", outcome: "draft" } : { ...answer, action: "keep" },
      );
      // Unanswered or refused: the next look tells whether this device got it.
      if (!reply.ok) return;
      await this.place(taken);
      await this.handedBack(taken, isKept);
    } finally {
      this.handing.delete(jobId);
    }
  }

  private async asideOf(entry: Entry, { errorCode, byteLength }: JocaAudioDetails) {
    const { jobId, machineId } = entry;
    const bytes =
      (await this.localAudio(jobId)) ??
      (machineId ? await this.machineAudio(jobId, machineId, byteLength) : null);
    return bytes !== null && (await this.aside(entry, bytes, errorCode === "no-speech"));
  }

  private async place(entry: Entry): Promise<void> {
    const { draft, target, jobId } = entry;
    if (!draft?.text.trim()) return;
    if (draft.placing && (await this.ports.draftHas(target, draft.text, draft.typed === true)))
      return;
    await this.save({ ...entry, draft: { ...draft, placing: true } });
    await this.ports.insertDraft(target, draft.text, jobId, draft.typed === true);
  }

  /** A chat on another machine gets its message from a client, which posts as the person. */
  private async deliver(machineId: EnvironmentId, place: EnvironmentId): Promise<void> {
    const jobs = this.machines.get(machineId) ?? [];
    const heads = jocaAudiosNextInLine(jobs);
    for (const job of jobs) {
      const { jobId, target, revision } = job;
      if (
        job.state !== "ready" ||
        job.intent !== "send" ||
        target.kind !== "thread" ||
        target.environmentId !== place ||
        !heads.has(jobId) ||
        !this.ports.canPost(target) ||
        this.ports.now() < (this.retries.get(jobId)?.at ?? 0)
      )
        continue;
      if (job.delivering) {
        if (!job.claimed) continue;
        const claim = this.claims.get(jobId);
        if (claim?.revision !== revision) {
          this.claims.set(jobId, { revision, since: this.ports.now() });
          continue;
        }
        if (this.ports.now() - claim.since < CLAIM_LAPSES_MS) continue;
      }
      const machine = this.ports.machine(machineId);
      if (!machine) return;
      const claimed = await machine.action({ jobId, action: "claim", expectedRevision: revision });
      if (!claimed.ok) continue;
      this.claims.delete(jobId);
      const audio = await machine.get(jobId);
      if (!audio.ok || !audio.value) continue;
      const posted = await this.ports.post(target, audio.value);
      const now = { jobId, expectedRevision: claimed.value.revision };
      if (!posted.ok) {
        const tries = (this.retries.get(jobId)?.tries ?? 0) + 1;
        const wait = Math.min(LAST_RETRY_MS, FIRST_RETRY_MS * 2 ** (tries - 1));
        this.retries.set(jobId, { tries, at: this.ports.now() + wait });
        await machine.action({ ...now, action: "release" });
        continue;
      }
      const { status, messageId } = posted.value;
      if (status === "busy") {
        this.retries.set(jobId, { tries: 0, at: this.ports.now() + FIRST_RETRY_MS });
        await machine.action({ ...now, action: "release", waitingFor: "agent" });
        continue;
      }
      this.retries.delete(jobId);
      if (status === "sent") {
        await machine.action({
          ...now,
          action: "send",
          receiptId: messageId ?? jocaAudioMessageId(jobId),
          outcome: "sent",
        });
        continue;
      }
      const failed = await machine.action({ ...now, action: "fail" });
      if (status === "gone" && failed.ok)
        await machine.action({ jobId, action: "cancel", expectedRevision: failed.value.revision });
    }
  }

  private find(jobId: string) {
    for (const [machineId, jobs] of this.machines) {
      const job = jobs.find((candidate) => candidate.jobId === jobId);
      if (job) return { machineId, job };
    }
    return null;
  }

  private async localAudio(jobId: string): Promise<Uint8Array | null> {
    return (
      this.recent.get(jobId) ??
      (await this.ports.storage.readAudio(jobId).catch(() => null)) ??
      null
    );
  }

  private async machineAudio(jobId: string, machineId: EnvironmentId, byteLength: number) {
    const machine = this.ports.machine(machineId);
    if (!machine) return null;
    const whole = new Uint8Array(byteLength);
    let offset: number | null = 0;
    while (offset !== null) {
      const reply: JocaAudioReply<JocaAudioReadResult> = await machine.read({ jobId, offset });
      if (!reply.ok) return null;
      const chunk = Base64.decode(reply.value.data);
      if (Result.isFailure(chunk) || offset + chunk.success.byteLength > byteLength) return null;
      whole.set(chunk.success, offset);
      offset = reply.value.next;
    }
    return whole;
  }

  private async save(entry: Entry): Promise<void> {
    this.entries.set(entry.jobId, entry);
    this.publish();
    await this.store(entry);
  }

  private async store(entry: Entry): Promise<void> {
    const { jobId } = entry;
    const audio = this.unsaved.has(jobId) ? this.recent.get(jobId) : undefined;
    try {
      await this.ports.storage.save(jobId, encodeEntry(entry), audio);
      if (audio) this.unsaved.delete(jobId);
      if (entry.received && !this.unsaved.has(jobId)) this.recent.delete(jobId);
    } catch (error) {
      this.ports.report("could not store a recording", error);
    }
    if (entry.received || !this.unsaved.has(jobId)) this.settle(jobId);
    this.publish();
  }

  private settle(jobId: string): void {
    this.safety.get(jobId)?.();
    this.safety.delete(jobId);
  }

  private async forget(jobId: string): Promise<void> {
    const entry = this.entries.get(jobId);
    this.recent.delete(jobId);
    this.contexts.delete(jobId);
    this.unsaved.delete(jobId);
    this.unheard.delete(jobId);
    this.settle(jobId);
    if (entry?.left?.length) {
      const over = { ...entry, over: true };
      this.entries.set(jobId, over);
      if (!entry.over) await this.ports.storage.save(jobId, encodeEntry(over), new Uint8Array());
    } else {
      await this.ports.storage.remove(jobId);
      this.entries.delete(jobId);
    }
    this.publish();
  }

  private waitingChoices(entry: Entry): ReadonlyArray<JocaAudioChoice> {
    const { machineId, recording, rejected, started, received, wantsDraft, skipped } = entry;
    const stuck = rejected || (machineId !== null && !this.ports.machine(machineId));
    return [
      ...(rejected ? (["retry"] as const) : []),
      ...(stuck && !skipped ? (["skip"] as const) : []),
      ...(stuck && recording && this.ports.otherMachine(machineId) ? (["elsewhere"] as const) : []),
      ...(rejected
        ? recording?.written || this.ports.keepAside
          ? (["draft"] as const)
          : []
        : started || received || wantsDraft
          ? []
          : (["draft"] as const)),
      "cancel",
    ];
  }

  private publish(): void {
    const pending = new Map<string, JocaPendingAudio>();
    const waitedLong = (sequence: number) => this.ports.now() - sequence >= FORGOTTEN_MS;
    for (const entry of this.entries.values()) {
      const { jobId, target, sequence, machineId, received } = entry;
      if (entry.cancelled || entry.over) continue;
      // Once it has the whole recording, its machine says how it goes.
      if (received && machineId && this.ports.machine(machineId)) continue;
      pending.set(jobId, {
        jobId,
        target,
        sequence,
        status: entry.rejected
          ? "failed"
          : received
            ? "away"
            : this.uploading.has(jobId)
              ? "sending"
              : "unsent",
        errorCode: entry.rejected ? "storage" : undefined,
        hasWritten: entry.recording?.written !== undefined,
        toDraft: entry.wantsDraft,
        unsaved: this.unsaved.has(jobId),
        forgotten: !entry.reminded && waitedLong(sequence),
        sent: received,
        choices: this.waitingChoices(entry),
      });
    }
    for (const [machineId, jobs] of this.machines) {
      for (const job of jobs) {
        const entry = this.entries.get(job.jobId);
        if (pending.has(job.jobId) || entry?.cancelled || entry?.over) continue;
        if (entry?.left?.includes(machineId)) continue;
        pending.set(job.jobId, {
          jobId: job.jobId,
          target: job.target,
          sequence: job.sequence,
          status: machineStatus(job),
          errorCode: job.errorCode,
          ...(job.waitingFor ? { waitingFor: job.waitingFor } : {}),
          hasWritten: job.hasWritten === true,
          toDraft: job.intent === "draft",
          unsaved: false,
          forgotten: !job.reminded && !entry?.reminded && waitedLong(job.sequence),
          sent: job.state !== "uploading",
          choices: machineChoices(job, this.ports.keepAside !== undefined),
        });
      }
    }
    const next = [...pending.values()].sort((a, b) => a.sequence - b.sequence);
    if (JSON.stringify(next) === JSON.stringify(this.snapshot)) return;
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }
}
