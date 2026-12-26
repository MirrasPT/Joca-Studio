import {
  EnvironmentId,
  type JocaPreparedRequest,
  ProviderInstanceId,
  type ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import {
  jocaRequestText,
  needsJocaTranslation,
  readJocaRequest,
} from "@t3tools/shared/jocaTradutor";
import * as Layer from "effect/Layer";
import { Atom, AtomRegistry } from "effect/reactivity";
import { expect, it } from "vite-plus/test";

import { withJocaRequest } from "./envio.ts";
import {
  createTranslator,
  editableRequest,
  followTranslation,
  keepTranslations,
  leavingTranslation,
  translationDraft,
  translatorModels,
} from "./tradutor.ts";

const chat = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("chat") };
const points = [{ said: "aquilo", technical: "Corrigir o botão.", term: "botão" }];
const words = "Arranja aquilo.";
const technical = "Corrigir o botão de guardar na página da loja.";
const result: JocaPreparedRequest = { original: words, cleaned: words, technical, points };
// Nothing here may reach a machine: the runtime has no connection to use.
const translator = (supported = true) =>
  createTranslator(Atom.runtime(Layer.empty) as never, AtomRegistry.make(), () => supported);
/** A draft whose words were just replaced by the technical version. */
const translated = (draftKey: string) => {
  const draft = { ...chat, draftKey };
  followTranslation(draft, words);
  translator().remember({ ...draft, prompt: words }, result);
  followTranslation(draft, technical);
  return draft;
};

it("sends a reviewed translation without the model, and gives it back when the send fails", () => {
  const draft = translated("a");
  const { send } = translator();
  const sent = readJocaRequest(send({ ...draft, prompt: technical }, "pt-PT", "auto").prompt);
  expect(sent).toMatchObject({ original: words, points });
  expect(sent?.technical).toBeUndefined();
  const leaving = leavingTranslation(draft)!;
  followTranslation(draft, "");
  // The composer moves on while the server decides.
  followTranslation(draft, "Outra coisa.");
  followTranslation(draft, "");
  expect(translationDraft(draft)).toBeUndefined();
  leaving.returned();
  followTranslation(draft, technical);
  expect(translationDraft(draft)).toEqual(result);

  const azul = technical.replace("botão", "botão azul");
  followTranslation(draft, azul);
  const edited = send({ ...draft, prompt: azul }, "pt-PT", "auto").prompt;
  expect(readJocaRequest(edited)?.technical).toBe(azul);
  followTranslation(draft, "");
  followTranslation(draft, "O");
  expect(translationDraft(draft)).toBeUndefined();
});

it("puts only the person's own words behind what they typed meanwhile", () => {
  const draft = translated("side");
  translator().send({ ...draft, prompt: technical }, "pt-PT", "auto");
  const leaving = leavingTranslation(draft)!;
  followTranslation(draft, "");
  followTranslation(draft, "Outra coisa.");
  expect(leaving.giveBack("Outra coisa.", technical)).toBe(words);
  // Nothing left for «Undo» to replace the whole composer with.
  expect(translationDraft(draft)).toBeUndefined();

  const other = translated("side, empty composer");
  translator().send({ ...other, prompt: technical }, "pt-PT", "auto");
  const back = leavingTranslation(other)!;
  followTranslation(other, "");
  expect(back.giveBack("", technical)).toBe(technical);
  expect(translationDraft(other)).toEqual(result);
});

it("does not hand an earlier message's translation to a send without text", () => {
  const draft = translated("attachment only");
  translator().send({ ...draft, prompt: technical }, "pt-PT", "auto");
  expect(leavingTranslation(draft)).not.toBeNull();
  followTranslation(draft, "");
  expect(leavingTranslation(draft)).toBeNull();
});

it.each([
  ["pasted over it", ["Muda a cor do rodapé para azul."]],
  ["typed over it", ["M", "Mu", "Muda", "Muda a cor do rodapé."]],
  ["deleted word by word", ["Corrigir o botão", "Corrigir", "Corrigir o rodapé azul"]],
])("lets the translation go when another request is %s", (_, steps) => {
  const draft = translated("other " + steps[0]);
  for (const text of steps) followTranslation(draft, text);
  const prompt = steps.at(-1)!;
  expect(translationDraft(draft)).toBeUndefined();
  expect(translator().send({ ...draft, prompt }, "pt-PT", "button")).toEqual({ prompt });
});

it("keeps the person's words on disk until the message arrives, and only then lets them go", () => {
  let disk = "";
  keepTranslations({
    load: () => disk,
    save: (value) => {
      disk = value;
    },
  });
  const draft = translated("b");
  translator().send({ ...draft, prompt: technical }, "pt-PT", "auto");
  const leaving = leavingTranslation(draft)!;
  followTranslation(draft, "");
  expect(JSON.parse(disk)).toEqual({ b: result });

  // Another window adds its own; neither may erase the other's.
  disk = JSON.stringify({ ...JSON.parse(disk), other: result });
  leaving.arrived();
  expect(JSON.parse(disk)).toEqual({ other: result });
  expect(translationDraft(draft)).toBeUndefined();
});

it("keeps the words of a new chat when it changes machine", () => {
  const draft = translated("c");
  const elsewhere = {
    environmentId: EnvironmentId.make("other"),
    threadId: ThreadId.make("new"),
    draftKey: "c",
  };
  followTranslation(elsewhere, technical);
  const { prompt } = translator().send({ ...elsewhere, prompt: technical }, "pt-PT", "auto");
  expect(translationDraft(draft)).toEqual(result);
  expect(readJocaRequest(prompt)?.original).toBe(words);
});

it("saves an unchanged queued message with the version it had, in any mode", () => {
  const sent = jocaRequestText({ cleaned: words, points }, "Corrigir o botão azul.");
  expect(editableRequest(chat, sent)).toBe(words);
  const save = (prompt: string) =>
    translator().send({ ...chat, draftKey: "d", prompt }, "pt-PT", "button");
  expect(save(words)).toEqual({ prompt: sent });
  expect(save("Arranja outra coisa.")).toEqual({ prompt: "Arranja outra coisa." });
});

it("asks nothing of a machine without the translator", () => {
  const prompt = "Quando carrego em guardar aquilo não acontece nada.";
  const send = (supported: boolean) =>
    translator(supported).send({ ...chat, draftKey: "e", prompt }, "pt-PT", "auto");
  expect(send(false)).toEqual({ prompt });
});

it("does not carry an earlier message's wait into the next one", () => {
  const request = { state: "preparing", locale: "pt-PT" } as const;
  const waiting = withJocaRequest(undefined, request);
  expect(waiting).toEqual({ version: 1, records: [], jocaRequest: request });
  expect(withJocaRequest(waiting, undefined)).toBeUndefined();
});

it.each([
  ["Põe aí o botão maior e muda a cor", true],
  ["Olha, sei lá, põe o botão maior ali", true],
  ["Corrige a validação do campo de email no formulário de registo", false],
])("decides whether «%s» goes to the model", (text, expected) => {
  expect(needsJocaTranslation(text)).toBe(expected);
});

it("lists models by the names of the provider and the model", () => {
  const provider = (instanceId: string, driver: string, name: string) =>
    ({
      instanceId,
      driver,
      enabled: true,
      models: [{ slug: `${instanceId}-model`, name }],
    }) as unknown as ServerProvider;
  const chosen = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claudeAgent-model" };
  expect(
    translatorModels([provider("claudeAgent", "claudeAgent", "Claude Sonnet")], chosen),
  ).toEqual([{ label: "Claude · Claude Sonnet", value: chosen, current: true }]);
});
