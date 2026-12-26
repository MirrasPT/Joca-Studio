import {
  type EnvironmentId,
  type ThreadId,
  type JocaCorrectionForget,
  JocaPreparedRequest,
  type JocaRequestWaiting,
  type JocaTranslationPoint,
  type JocaTranslatorPreferences,
  type JocaRequestCorrect,
  type JocaTranslatorOverride,
  type JocaTranslatorMode,
  type ServerConfig,
  type ServerProvider,
  type ModelSelection,
  WS_METHODS,
} from "@t3tools/contracts";
import { resolveJocaFastModelSelection } from "@t3tools/shared/jocaGasto";
import {
  jocaRequestText,
  needsJocaTranslation,
  readJocaRequest,
} from "@t3tools/shared/jocaTradutor";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Atom, AtomRegistry } from "effect/reactivity";
import type { EnvironmentRegistry } from "../../connection/registry.ts";
import { resolveProviderInstanceDisplayName } from "../providerInstanceDisplay.ts";
import { type AtomCommand, createEnvironmentRpcCommand } from "../runtime.ts";
import type { JocaPrepared, JocaSend } from "./tipos.ts";

type Chat = { environmentId: EnvironmentId; threadId: ThreadId };
const keyOf = ({ environmentId, threadId }: Chat) => JSON.stringify([environmentId, threadId]);
/** Unique on its own. A new chat changes machine and thread while its draft stays the same. */
type Draft = { readonly draftKey: string };

interface Preview {
  readonly result: JocaPreparedRequest;
  /** What went out, until it leaves the composer for good or a failed send puts it back. */
  readonly sent?: string | undefined;
  readonly emptied?: boolean | undefined;
}
export interface TranslationStorage {
  readonly load: () => string | null;
  readonly save: (value: string) => void;
}
const decodeStored = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, JocaPreparedRequest)),
);
const drafts = new Map<string, Preview>();
/** The text each draft last had on screen; before that an empty editor may still be loading. */
const shown = new Map<string, string>();
let storage: TranslationStorage | null = null;
/** Queued messages being edited, so words that come back unchanged keep their translation. */
interface Edited {
  readonly result: Omit<JocaPreparedRequest, "original">;
  readonly rewritten: string | undefined;
}
const edited = new Map<string, Edited>();
const EDITED_LIMIT = 30;
const editedKey = (chat: Chat, words: string) => JSON.stringify([keyOf(chat), words.trim()]);
const choices = new Map<string, JocaTranslatorPreferences>();
const updates = new Set<() => void>();
const changed = () => updates.forEach((listener) => listener());

export function watchTranslator(listener: () => void) {
  updates.add(listener);
  return () => {
    updates.delete(listener);
  };
}
export function translatorChoices(chat: Chat) {
  return choices.get(keyOf(chat));
}
export function translatorMode(chat: Chat, personal: JocaTranslatorMode) {
  const prefs = translatorChoices(chat);
  return prefs?.chat ?? prefs?.assistant ?? personal;
}
const readStored = () => {
  const stored = decodeStored(storage?.load() ?? "");
  return stored._tag === "Some" ? stored.value : {};
};
/** Changes one draft in what is on disk now, which another window may have written since. */
function persist(draftKey: string) {
  if (!storage) return;
  const { [draftKey]: _, ...others } = readStored();
  const result = drafts.get(draftKey)?.result;
  storage.save(JSON.stringify(result ? { ...others, [draftKey]: result } : others));
}
/** Brings back the person's own words for drafts left in the composer. */
export function keepTranslations(target: TranslationStorage) {
  storage = target;
  for (const [key, result] of Object.entries(readStored())) drafts.set(key, { result });
}
export function translationDraft({ draftKey }: Draft) {
  return drafts.get(draftKey)?.result;
}
export function clearTranslation({ draftKey }: Draft) {
  if (!drafts.delete(draftKey)) return;
  persist(draftKey);
  changed();
}

const wordsIn = (text: string) =>
  text
    .normalize("NFC")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
/** Most of the version the person started from is still there. */
function keepsMostOf(version: string, text: string) {
  const left = new Map<string, number>();
  for (const word of wordsIn(text)) left.set(word, (left.get(word) ?? 0) + 1);
  // Short words are in any sentence; they only count when there is nothing else.
  const all = wordsIn(version);
  const telling = all.filter((word) => word.length > 3);
  const words = telling.length > 0 ? telling : all;
  let kept = 0;
  for (const word of words) {
    const count = left.get(word) ?? 0;
    if (count === 0) continue;
    left.set(word, count - 1);
    kept++;
  }
  return kept >= words.length * 0.6;
}
/** One change took the whole text away, as pasting or dictating over a selection does. */
function replacedWhole(before: string, after: string) {
  if (before === after) return false;
  const limit = Math.min(before.length, after.length);
  let start = 0;
  while (start < limit && before[start] === after[start]) start++;
  let end = 0;
  while (end < limit - start && before[before.length - 1 - end] === after[after.length - 1 - end])
    end++;
  return start + end < before.length * 0.2;
}
/**
 * Losing a translation costs little; showing a request the person deleted does not. So any doubt
 * about whether the text still comes from the translation lets it go.
 */
function stillTranslated(draftKey: string, text: string) {
  const version = drafts.get(draftKey)?.result.technical;
  const before = shown.get(draftKey);
  return (
    version !== undefined &&
    (before === undefined || before === "" || !replacedWhole(before, text)) &&
    keepsMostOf(version, text)
  );
}
/** Follows the composer: another request starts clean, a failed send gets its translation back. */
export function followTranslation(draft: Draft, text: string) {
  const { draftKey } = draft;
  const preview = drafts.get(draftKey);
  if (!text) {
    // Still on disk: only the send knows whether the message arrived.
    if (preview?.sent !== undefined) drafts.set(draftKey, { ...preview, emptied: true });
    else if (shown.has(draftKey)) clearTranslation(draft);
    return;
  }
  const related = !preview || stillTranslated(draftKey, text);
  shown.set(draftKey, text);
  if (!related) return clearTranslation(draft);
  if (preview?.sent === undefined) return;
  const unchanged = text.trim() === preview.sent.trim();
  if (preview.emptied && !unchanged) return clearTranslation(draft);
  if (preview.emptied || !unchanged) drafts.set(draftKey, { result: preview.result });
}
/** The message arrived, so its draft has nothing left to give back. */
export function translationSent(draft: Draft) {
  if (drafts.get(draft.draftKey)?.sent !== undefined) clearTranslation(draft);
}
/**
 * What a send takes out of the composer, or null without a translation. The composer may move on
 * meanwhile, so the send holds the translation itself until the server has the message.
 */
export function leavingTranslation({ draftKey }: Draft) {
  const held = drafts.get(draftKey);
  // Emptied since it was sent: it already left with that message, not with this one.
  if (held?.sent === undefined || held.emptied) return null;
  const { result, sent } = held;
  const text = sent.trim();
  /** Everything the person wrote, for a place that cannot show both versions. */
  const words = text === result.technical ? result.original : `${result.original}\n\n${text}`;
  /** The text is back in the composer, so its original is too. */
  const returned = () => {
    drafts.set(draftKey, { result });
    shown.set(draftKey, sent);
    persist(draftKey);
    changed();
  };
  return {
    words,
    arrived() {
      if (drafts.get(draftKey)?.result === result) translationSent({ draftKey });
    },
    returned,
    /**
     * What a failed send puts back. Behind words typed meanwhile it is the person's own, unlinked,
     * so «Undo» cannot take the new ones with it.
     */
    giveBack(typed: string, sentText: string) {
      if (typed.trim()) return words;
      returned();
      return sentText;
    },
  };
}
/** The words of a sent message going back to the composer. Unchanged, they keep their translation. */
export function editableRequest(chat: Chat, text: string) {
  const request = readJocaRequest(text);
  if (!request) return text;
  const { original, technical, ...translation } = request;
  const key = editedKey(chat, original);
  edited.delete(key);
  edited.set(key, { result: { ...translation, cleaned: original }, rewritten: technical });
  const [oldest] = edited.keys();
  if (edited.size > EDITED_LIMIT && oldest !== undefined) edited.delete(oldest);
  return original;
}
export function translatorModels(
  providers: ReadonlyArray<ServerProvider>,
  current: "fast" | ModelSelection,
) {
  const options = new Map<string, { label: string; value: ModelSelection }>();
  const add = (value: ModelSelection) => {
    const provider = providers.find(({ instanceId }) => instanceId === value.instanceId);
    const name = provider ? resolveProviderInstanceDisplayName(provider) : value.instanceId;
    const model = provider?.models.find(({ slug }) => slug === value.model)?.name ?? value.model;
    options.set(value.instanceId + " / " + value.model, { label: `${name} · ${model}`, value });
  };
  for (const provider of providers) {
    if (!provider.enabled || provider.supportsTextGeneration === false) continue;
    for (const model of provider.models) {
      if (model.supportsTextGeneration !== false)
        add({ instanceId: provider.instanceId, model: model.slug });
    }
  }
  const chosen = current === "fast" ? undefined : current.instanceId + " / " + current.model;
  if (current !== "fast" && !options.has(current.instanceId + " / " + current.model)) add(current);
  const labels = [...options.values()].map(({ label }) => label);
  // The screens pick by label, so two of the same also carry the ids.
  return [...options].map(([id, { label, value }]) => ({
    label: labels.indexOf(label) === labels.lastIndexOf(label) ? label : `${label} (${id})`,
    value,
    current: id === chosen,
  }));
}

/** What «fast model» stands for. Each machine has its own, so there can be more than one. */
export function fastModelNames(configs: Iterable<ServerConfig>) {
  const names = new Set<string>();
  for (const { environment, providers, settings } of configs) {
    if (environment.capabilities.jocaTranslator !== true) continue;
    const { instanceId, model } = resolveJocaFastModelSelection(settings, providers);
    const provider = providers.find((candidate) => candidate.instanceId === instanceId);
    names.add(provider?.models.find(({ slug }) => slug === model)?.name ?? model);
  }
  return [...names].join(", ");
}

/** The server gives up at 30 seconds; this only bounds a connection that went silent. */
const BUTTON_TIMEOUT = "32 seconds";

export function createTranslator<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  registry: AtomRegistry.AtomRegistry,
  /** Whether the machine has the translator; an older one does not know its requests. */
  supported: (environmentId: EnvironmentId) => boolean,
) {
  const prepare = createEnvironmentRpcCommand(runtime, {
    label: "joca:request-prepare",
    tag: WS_METHODS.jocaRequestPrepare,
  });
  const correct = createEnvironmentRpcCommand(runtime, {
    label: "joca:request-correct",
    tag: WS_METHODS.jocaRequestCorrect,
  });
  const read = createEnvironmentRpcCommand(runtime, {
    label: "joca:translator-read",
    tag: WS_METHODS.jocaTranslatorRead,
  });
  const set = createEnvironmentRpcCommand(runtime, {
    label: "joca:translator-set",
    tag: WS_METHODS.jocaTranslatorSet,
  });
  const sendAsIs = createEnvironmentRpcCommand(runtime, {
    label: "joca:request-send-as-is",
    tag: WS_METHODS.jocaRequestSendAsIs,
  });
  const termsSeen = createEnvironmentRpcCommand(runtime, {
    label: "joca:terms-seen",
    tag: WS_METHODS.jocaTermsSeen,
  });
  const corrections = createEnvironmentRpcCommand(runtime, {
    label: "joca:corrections",
    tag: WS_METHODS.jocaCorrections,
  });
  const forget = createEnvironmentRpcCommand(runtime, {
    label: "joca:correction-forget",
    tag: WS_METHODS.jocaCorrectionForget,
  });
  async function call<I, A, F>(
    command: AtomCommand<{ environmentId: EnvironmentId; input: I }, A, F>,
    environmentId: EnvironmentId,
    input: I,
    options: { readonly timeout?: Duration.Input; readonly signal?: AbortSignal } = {},
  ) {
    return Effect.runPromise(
      command
        .run(registry, { environmentId, input })
        .pipe(Effect.timeout(options.timeout ?? "10 seconds")),
      options.signal ? { signal: options.signal } : undefined,
    );
  }
  const revisions = new Map<string, number>();
  async function preferences(chat: Chat, change?: Pick<JocaTranslatorOverride, "scope" | "mode">) {
    const key = keyOf(chat);
    const revision = (revisions.get(key) ?? 0) + 1;
    revisions.set(key, revision);
    const result = change
      ? await call(set, chat.environmentId, { threadId: chat.threadId, ...change })
      : await call(read, chat.environmentId, { threadId: chat.threadId });
    if (revision === revisions.get(key)) {
      choices.set(key, result);
      changed();
    }
    return result;
  }
  return {
    prepare,
    correct,
    set,
    forget,
    supported,
    preferences,
    async correctPoint(environmentId: EnvironmentId, input: JocaRequestCorrect) {
      await call(correct, environmentId, input);
      edited.clear();
    },
    correctionsPermission: corrections.permissionAtom,
    sendAsIsPermission: sendAsIs.permissionAtom,
    corrections: (environmentId: EnvironmentId) => call(corrections, environmentId, {}),
    forgetCorrection: (environmentId: EnvironmentId, input: JocaCorrectionForget) =>
      call(forget, environmentId, input),
    /** The agent starts now, with the person's own words. */
    sendAsIs: (environmentId: EnvironmentId, input: JocaRequestWaiting) =>
      call(sendAsIs, environmentId, input),
    /** Explanations that were on screen are not repeated in the next request. */
    seen(environmentId: EnvironmentId, points: ReadonlyArray<JocaTranslationPoint>) {
      const terms = points.flatMap(({ term, meaning }) => (meaning ? [term] : []));
      if (terms.length > 0 && registry.get(termsSeen.permissionAtom(environmentId)))
        // Losing this only explains a term once more.
        void call(termsSeen, environmentId, { terms }).catch(() => undefined);
    },
    /** `problem` on the result says why it did not work; aborting rejects. */
    preview: (send: JocaSend, locale: string, signal: AbortSignal) =>
      call(
        prepare,
        send.environmentId,
        {
          threadId: send.threadId,
          original: send.prompt,
          locale,
          button: true,
          alreadyTranslated: false,
        },
        { timeout: BUTTON_TIMEOUT, signal },
      ),
    remember(send: JocaSend, result: JocaPreparedRequest) {
      drafts.set(send.draftKey, { result });
      if (result.technical) shown.set(send.draftKey, result.technical);
      persist(send.draftKey);
      changed();
    },
    /** What to send now. The server translates after the message is in the chat. */
    send(send: JocaSend, locale: string, personal: JocaTranslatorMode): JocaPrepared {
      const asIs = { prompt: send.prompt };
      if (!send.prompt.trim() || readJocaRequest(send.prompt)) return asIs;
      const preview = translationDraft(send);
      if (preview?.technical) {
        if (stillTranslated(send.draftKey, send.prompt)) {
          drafts.set(send.draftKey, { result: preview, sent: send.prompt });
          const text = send.prompt.trim();
          const both = jocaRequestText(preview, text === preview.technical ? undefined : text);
          return readJocaRequest(both) ? { prompt: both } : asIs;
        }
        clearTranslation(send);
      }
      const known = edited.get(editedKey(send, send.prompt));
      if (known)
        return {
          prompt: jocaRequestText({ ...known.result, cleaned: send.prompt }, known.rewritten),
        };
      if (
        translatorMode(send, personal) !== "auto" ||
        !needsJocaTranslation(send.prompt) ||
        !supported(send.environmentId) ||
        !registry.get(prepare.permissionAtom(send.environmentId))
      )
        return asIs;
      return { ...asIs, request: { state: "preparing", locale } };
    },
  };
}
