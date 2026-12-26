/** From a link or a folder to an installed skill, showing first what it does and what it can reach. */
import { useAtomValue } from "@effect/atom-react";
import {
  skillAccessLines,
  skillInstallKind,
  skillSourceFrom,
} from "@t3tools/client-runtime/state/joca-skills";
import type {
  EnvironmentId,
  JocaSkillPreview,
  JocaSkillPreviewResult,
  JocaSkillSource,
  JocaSkillsResult,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Spinner } from "../../components/ui/spinner";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import type { Resultado } from "../assistente/avisos/rpc";
import { CampoDaPasta } from "../memoria/CampoDaPasta";
import { instalarSkill, verSkill } from "./rpc";

export function JuntarSkill(props: {
  readonly environmentId: EnvironmentId;
  /** Where to look at once, for a skill an assistant wrote. */
  readonly source?: JocaSkillSource;
  readonly onClose: () => void;
  readonly onInstalada: (skills: JocaSkillsResult) => void;
}) {
  const gt = useGT();
  const { environmentId, source } = props;
  const local = useAtomValue(localEnvironmentIdAtom);
  const [texto, setTexto] = useState("");
  const [vista, setVista] = useState<JocaSkillPreviewResult | null>(null);
  const [aVer, setAVer] = useState(source !== undefined);
  const [aInstalar, setAInstalar] = useState<string | null>(null);
  const [instaladas, setInstaladas] = useState<ReadonlyArray<string>>([]);
  const [falha, setFalha] = useState<string | null>(null);

  const mostrar = (resultado: Resultado<JocaSkillPreviewResult>) => {
    setAVer(false);
    if (resultado._tag === "Success") setVista(resultado.value);
    else setFalha(resultado.error);
  };
  const mostrarPrimeira = useEffectEvent(mostrar);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server to read the skill when the dialog opens with one already chosen
  useEffect(() => {
    if (source === undefined) return;
    let atual = true;
    void verSkill(environmentId, source).then((resultado) => {
      if (atual) mostrarPrimeira(resultado);
    });
    return () => {
      atual = false;
    };
  }, [environmentId, source]);

  const instalar = async (previewId: string, name: string) => {
    setAInstalar(name);
    setFalha(null);
    const resultado = await instalarSkill(environmentId, { previewId, name });
    setAInstalar(null);
    if (resultado._tag === "Failure") return setFalha(resultado.error);
    props.onInstalada(resultado.value);
    if (vista?.skills.length === 1) props.onClose();
    else setInstaladas((antes) => [...antes, name]);
  };

  return (
    <Dialog open onOpenChange={(aberto) => (aberto ? undefined : props.onClose())}>
      <DialogPopup className="max-w-xl">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (texto.trim() === "") return;
            setAVer(true);
            setFalha(null);
            void verSkill(environmentId, skillSourceFrom(texto)).then(mostrar);
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {vista === null ? <T>Add a skill</T> : <T>Before you install</T>}
            </DialogTitle>
            <DialogDescription>
              {vista === null ? (
                <T>You see what it does and what it can reach before anything is installed.</T>
              ) : (
                <T>
                  This was read from its files. Nothing in it ran, and nothing runs when you install
                  it.
                </T>
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              {vista !== null || source !== undefined ? null : (
                <CampoDaPasta
                  rotulo={gt`Link or folder`}
                  valor={texto}
                  onChange={setTexto}
                  nestaMaquina={environmentId === local}
                  placeholder="https://github.com/…"
                />
              )}
              {aVer ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
                  <Spinner size="sm" />
                  <T>Reading it…</T>
                </p>
              ) : null}
              {vista?.skills.map((skill) => (
                <Previsao
                  key={skill.name}
                  skill={skill}
                  aInstalar={aInstalar === skill.name}
                  instalada={instaladas.includes(skill.name)}
                  disabled={aInstalar !== null}
                  onInstalar={() => void instalar(vista.previewId, skill.name)}
                />
              ))}
              {falha === null ? null : (
                <p role="alert" className="text-sm whitespace-pre-wrap text-destructive-foreground">
                  {falha}
                </p>
              )}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={props.onClose}>
              {instaladas.length === 0 ? <T>Cancel</T> : <T>Close</T>}
            </Button>
            {vista !== null || source !== undefined ? null : (
              <Button type="submit" disabled={aVer || texto.trim() === ""}>
                <T>See what it does</T>
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function Previsao(props: {
  readonly skill: JocaSkillPreview;
  readonly aInstalar: boolean;
  readonly instalada: boolean;
  readonly disabled: boolean;
  readonly onInstalar: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { skill } = props;
  const tipo = skillInstallKind(skill);
  return (
    <article className="flex flex-col gap-3 rounded-md border border-border p-3 text-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="font-medium wrap-anywhere" data-joca-sem-traducao>
            {skill.name}
          </h3>
          <p className="wrap-anywhere text-muted-foreground" data-joca-sem-traducao>
            {skill.description}
          </p>
        </div>
        {props.instalada ? (
          <span className="shrink-0 text-muted-foreground">
            <T>Installed</T>
          </span>
        ) : tipo === null ? null : (
          <Button
            type="button"
            size="sm"
            className="shrink-0"
            disabled={props.disabled}
            onClick={props.onInstalar}
          >
            {props.aInstalar ? (
              <T>Installing…</T>
            ) : tipo === "update" ? (
              <T>Update</T>
            ) : (
              <T>Install</T>
            )}
          </Button>
        )}
      </div>
      {tipo === null ? (
        <p>
          <T>You already have a skill of your own with this name. The app doesn't write over it.</T>
        </p>
      ) : null}
      {skill.unlisted ? (
        <p>
          {props.instalada ? (
            <T>
              You already had a version of this skill on this computer. It was kept before
              installing.
            </T>
          ) : (
            <T>
              You already have a version of this skill on this computer. It is kept before
              installing.
            </T>
          )}
        </p>
      ) : null}
      {skill.changed && !skill.unlisted && !props.instalada ? (
        <p>
          <T>
            You changed this skill. Updating puts the new one in its place; yours is kept, and you
            can go back to it.
          </T>
        </p>
      ) : null}
      <div className="flex flex-col gap-1">
        <h4 className="text-xs font-medium text-muted-foreground">
          <T>What it can reach</T>
        </h4>
        <ul className="flex flex-col gap-1">
          {skillAccessLines(skill.access).map((linha) => (
            <li
              key={m(linha.text)}
              className={
                linha.danger ? "wrap-anywhere text-destructive-foreground" : "wrap-anywhere"
              }
            >
              {m(linha.text)}
              {linha.names.length === 0 ? null : (
                <span className="font-mono text-xs" data-joca-sem-traducao>
                  {` ${linha.names.join(", ")}`}
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">
          {gt`Read its text (${{ count: skill.files }} files)`}
        </summary>
        <pre
          className="mt-2 max-h-56 overflow-auto rounded-sm bg-muted p-2 text-xs wrap-anywhere whitespace-pre-wrap"
          data-joca-sem-traducao
        >
          {skill.excerpt}
        </pre>
      </details>
    </article>
  );
}
