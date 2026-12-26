// Joca Studio — importar de um ficheiro ou de uma cópia posta de lado: primeiro diz o que vai entrar (nunca
// valores), a pessoa decide os repetidos, e só depois grava. No fim de um ficheiro, lembra de o apagar.
import {
  JOCA_ENTRY_KINDS,
  JOCA_IMPORT_FORMATS,
  JOCA_IMPORT_SKIPS,
  JOCA_IMPORT_UNREADABLE,
  readVaultContents,
  vaultContentsChanged,
} from "@t3tools/client-runtime/state/joca-cofre";
import type {
  JocaVaultAsideList,
  JocaVaultImportChoice,
  JocaVaultImportPlan,
  JocaVaultImportResult,
  JocaVaultImportSource,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { SettingsRow } from "~/components/settings/settingsLayout";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";

import { dataCurta } from "./datas";
import { escolherFicheiro, type FicheiroEscolhido } from "./ficheiro";
import { importar, lerPostosDeLado, planearImportacao } from "./rpc";

/** Where an import comes from; a file also carries how to delete it. */
interface Origem {
  readonly source: JocaVaultImportSource;
  readonly ficheiro: Pick<FicheiroEscolhido, "nome" | "apagar"> | null;
}

export function LinhaImportar(props: { readonly pode: boolean }) {
  const gt = useGT();
  const m = useMessages();
  const [origem, setOrigem] = useState<Origem | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aEscolher, setAEscolher] = useState(false);

  const escolher = async () => {
    setErro(null);
    setAEscolher(true);
    try {
      const escolha = await escolherFicheiro();
      if (escolha === "grande") setErro(m(JOCA_IMPORT_UNREADABLE.tooBig));
      else if (escolha !== null) {
        const { apagar, content, nome } = escolha;
        setOrigem({ source: { kind: "file", content }, ficheiro: { nome, apagar } });
      }
    } catch {
      // Never the cause: it may quote the file.
      setErro(gt`Couldn’t read that file`);
    }
    setAEscolher(false);
  };

  return (
    <>
      <SettingsRow
        title={gt`Import passwords`}
        description={
          erro ??
          gt`From the CSV file of Chrome, Edge, Brave, Firefox, Safari, Apple Passwords or Bitwarden. You see what comes in before anything is saved.`
        }
        control={
          <Button
            size="sm"
            type="button"
            variant="outline"
            disabled={!props.pode || aEscolher}
            onClick={() => void escolher()}
          >
            {gt`Choose file`}
          </Button>
        }
      />
      <Dialog open={origem !== null} onOpenChange={(open) => !open && setOrigem(null)}>
        {origem === null ? null : (
          <DialogoImportar origem={origem} onFechar={() => setOrigem(null)} />
        )}
      </Dialog>
    </>
  );
}

/** The vaults that were put aside when another took their place: what is missing can come back. */
export function LinhasPostasDeLado(props: { readonly pode: boolean }) {
  const gt = useGT();
  const [copias, setCopias] = useState<JocaVaultAsideList["copies"]>([]);
  const [origem, setOrigem] = useState<Origem | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads which copies are on this machine's disk
  useEffect(() => {
    let atual = true;
    const parar = readVaultContents(
      () =>
        void lerPostosDeLado().then((resultado) => {
          if (atual && resultado._tag === "Success") setCopias(resultado.value.copies);
        }),
    );
    return () => {
      atual = false;
      parar();
    };
  }, []);

  return (
    <>
      {copias.map((copia) => (
        <SettingsRow
          key={copia.id}
          title={gt`Copy put aside`}
          description={gt`Saved on ${{ date: dataCurta(copia.savedAt) }}. Entries: ${{ count: copia.entries }}. It stays encrypted on this machine.`}
          control={
            <Button
              size="sm"
              type="button"
              variant="outline"
              disabled={!props.pode}
              onClick={() => setOrigem({ source: { kind: "aside", id: copia.id }, ficheiro: null })}
            >
              {gt`Bring back`}
            </Button>
          }
        />
      ))}
      <Dialog open={origem !== null} onOpenChange={(open) => !open && setOrigem(null)}>
        {origem === null ? null : (
          <DialogoImportar origem={origem} onFechar={() => setOrigem(null)} />
        )}
      </Dialog>
    </>
  );
}

type Passo =
  | { readonly passo: "a-ler" }
  | { readonly passo: "falhou"; readonly motivo: string }
  | {
      readonly passo: "ver";
      readonly plano: Extract<JocaVaultImportPlan, { readonly status: "ready" }>;
    }
  | { readonly passo: "feito"; readonly resultado: JocaVaultImportResult };

function DialogoImportar({
  origem,
  onFechar,
}: {
  readonly origem: Origem;
  readonly onFechar: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [passo, setPasso] = useState<Passo>({ passo: "a-ler" });
  const [escolhas, setEscolhas] = useState<Readonly<Record<string, JocaVaultImportChoice>>>({});
  const [aGravar, setAGravar] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server what the file would bring, when the dialog opens
  useEffect(() => {
    let atual = true;
    void planearImportacao(origem.source).then((resultado) => {
      if (!atual) return;
      if (resultado._tag === "Failure") setPasso({ passo: "falhou", motivo: resultado.error });
      else if (resultado.value.status === "unreadable") {
        setPasso({ passo: "falhou", motivo: m(JOCA_IMPORT_UNREADABLE[resultado.value.reason]) });
      } else setPasso({ passo: "ver", plano: resultado.value });
    });
    return () => {
      atual = false;
    };
  }, [origem, m]);

  const gravar = async () => {
    setAGravar(true);
    const resultado = await importar({
      source: origem.source,
      choices: Object.entries(escolhas).map(([key, choice]) => ({ key, choice })),
    });
    setAGravar(false);
    if (resultado._tag === "Failure") {
      setPasso({ passo: "falhou", motivo: resultado.error });
      return;
    }
    vaultContentsChanged();
    setPasso({ passo: "feito", resultado: resultado.value });
  };

  // A put-aside copy holds older values: nothing in it is "the new one".
  const daCopia = origem.ficheiro === null;
  const opcoes: ReadonlyArray<{ readonly valor: JocaVaultImportChoice; readonly rotulo: string }> =
    [
      { valor: "keep", rotulo: gt`Keep mine` },
      { valor: "replace", rotulo: daCopia ? gt`Use the one from the copy` : gt`Use the new one` },
      { valor: "both", rotulo: gt`Keep both` },
    ];

  const paraTodas: typeof opcoes = [
    { valor: "keep", rotulo: gt`Keep all mine` },
    { valor: "replace", rotulo: daCopia ? gt`Use all from the copy` : gt`Use all the new ones` },
    { valor: "both", rotulo: gt`Keep both for all` },
  ];

  // For an account the file has on several lines.
  const linhas: typeof opcoes = [
    { valor: "keep", rotulo: gt`Only the last line` },
    { valor: "both", rotulo: gt`Keep every line` },
  ];

  const plano = passo.passo === "ver" ? passo.plano : null;
  const novas =
    plano === null
      ? 0
      : plano.added.logins + plano.added.codes + plano.added.others + plano.added.cards;
  const repetidas = plano?.repeated ?? [];
  const versoes = plano?.versions ?? 0;
  const nadaAFazer =
    plano !== null &&
    novas === 0 &&
    plano.conflicts.length === 0 &&
    repetidas.length === 0 &&
    versoes === 0;
  const deFora = plano?.skipped.length ?? 0;

  return (
    <DialogPopup className="sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>{daCopia ? gt`Bring back from the copy` : gt`Import passwords`}</DialogTitle>
      </DialogHeader>
      <DialogPanel>
        <div className="flex flex-col gap-3 text-sm">
          {origem.ficheiro === null ? null : (
            <p className="text-muted-foreground break-all" data-joca-sem-traducao>
              {origem.ficheiro.nome}
            </p>
          )}
          {passo.passo === "a-ler" ? <p>{gt`Reading…`}</p> : null}
          {passo.passo === "falhou" ? (
            <p role="alert" className="text-destructive">
              {passo.motivo}
            </p>
          ) : null}
          {plano === null ? null : (
            <>
              <p className="text-muted-foreground">{m(JOCA_IMPORT_FORMATS[plano.format])}</p>
              <ul className="flex flex-col gap-1">
                <li>{gt`New passwords: ${{ count: plano.added.logins }}`}</li>
                {plano.added.codes > 0 ? (
                  <li>{gt`New two-step codes: ${{ count: plano.added.codes }}`}</li>
                ) : null}
                {plano.added.others > 0 ? (
                  <li>{gt`Other new items: ${{ count: plano.added.others }}`}</li>
                ) : null}
                {plano.added.cards > 0 ? (
                  <li>{gt`New cards: ${{ count: plano.added.cards }}`}</li>
                ) : null}
                <li>{gt`Already in the vault, the same: ${{ count: plano.equal }}`}</li>
                <li>{gt`Different from the vault: ${{ count: plano.conflicts.length }}`}</li>
                {versoes > 0 ? (
                  <li>{gt`Old versions to bring back: ${{ count: versoes }}`}</li>
                ) : null}
              </ul>
              {plano.conflicts.length > 0 ? (
                <div className="flex flex-col gap-2 border-t pt-3">
                  <p className="font-medium">{gt`Choose what to do with each one`}</p>
                  <div className="-ms-2 flex flex-wrap gap-1">
                    {paraTodas.map(({ rotulo, valor }) => (
                      <Button
                        key={valor}
                        size="xs"
                        type="button"
                        variant="ghost-muted"
                        onClick={() =>
                          setEscolhas((atuais) => ({
                            ...atuais,
                            ...Object.fromEntries(plano.conflicts.map(({ key }) => [key, valor])),
                          }))
                        }
                      >
                        {rotulo}
                      </Button>
                    ))}
                  </div>
                  {plano.conflicts.map((conflito) => (
                    <div key={conflito.key} className="flex items-center gap-2">
                      <div className="min-w-0 grow">
                        <p className="wrap-anywhere" data-joca-sem-traducao>
                          {conflito.name || conflito.site}
                        </p>
                        <p className="text-muted-foreground wrap-anywhere">
                          {m(JOCA_ENTRY_KINDS[conflito.kind])}
                          {conflito.site === "" ? null : (
                            <span data-joca-sem-traducao> · {conflito.site}</span>
                          )}
                        </p>
                      </div>
                      <Select
                        value={escolhas[conflito.key] ?? "keep"}
                        onValueChange={(valor) =>
                          setEscolhas((atuais) => ({
                            ...atuais,
                            [conflito.key]: valor as JocaVaultImportChoice,
                          }))
                        }
                      >
                        <SelectTrigger
                          className="w-44 shrink-0"
                          aria-label={gt`What to do with ${{ name: conflito.name || conflito.site }}`}
                        >
                          <SelectValue>
                            {
                              opcoes.find(
                                ({ valor }) => valor === (escolhas[conflito.key] ?? "keep"),
                              )!.rotulo
                            }
                          </SelectValue>
                        </SelectTrigger>
                        <SelectPopup>
                          {opcoes.map(({ rotulo, valor }) => (
                            <SelectItem key={valor} value={valor}>
                              {rotulo}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    </div>
                  ))}
                  <p className="text-muted-foreground">
                    {gt`A password that is replaced stays in the old versions.`}
                  </p>
                </div>
              ) : null}
              {repetidas.length > 0 ? (
                <div className="flex flex-col gap-2 border-t pt-3">
                  <p className="font-medium">{gt`Accounts on several lines of the file`}</p>
                  {repetidas.map((repetida) => (
                    <div key={repetida.key} className="flex items-center gap-2">
                      <div className="min-w-0 grow">
                        <p className="wrap-anywhere" data-joca-sem-traducao>
                          {repetida.name || repetida.site}
                        </p>
                        <p className="text-muted-foreground wrap-anywhere">
                          <span>{gt`Lines: ${{ count: repetida.lines }}`}</span>
                          {repetida.site === "" ? null : (
                            <span data-joca-sem-traducao> · {repetida.site}</span>
                          )}
                        </p>
                      </div>
                      <Select
                        value={escolhas[repetida.key] ?? "keep"}
                        onValueChange={(valor) =>
                          setEscolhas((atuais) => ({
                            ...atuais,
                            [repetida.key]: valor as JocaVaultImportChoice,
                          }))
                        }
                      >
                        <SelectTrigger
                          className="w-44 shrink-0"
                          aria-label={gt`What to do with ${{ name: repetida.name || repetida.site }}`}
                        >
                          <SelectValue>
                            {
                              linhas.find(
                                ({ valor }) => valor === (escolhas[repetida.key] ?? "keep"),
                              )!.rotulo
                            }
                          </SelectValue>
                        </SelectTrigger>
                        <SelectPopup>
                          {linhas.map(({ rotulo, valor }) => (
                            <SelectItem key={valor} value={valor}>
                              {rotulo}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    </div>
                  ))}
                </div>
              ) : null}
              {deFora > 0 ? (
                <div className="flex flex-col gap-1 border-t pt-3">
                  <p className="font-medium">{gt`Lines with something left out: ${{ count: deFora }}`}</p>
                  <ul className="text-muted-foreground max-h-32 overflow-y-auto">
                    {plano.skipped.map(({ line, reason }) => (
                      <li key={`${line} ${reason}`}>
                        {/* Each in its own element: the translator joins neighbouring texts. */}
                        <span>{gt`Line ${{ line }}`}</span>:{" "}
                        <span>{m(JOCA_IMPORT_SKIPS[reason])}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {nadaAFazer ? <p>{gt`There is nothing new to bring in.`}</p> : null}
            </>
          )}
          {passo.passo === "feito" ? (
            <p role="status">
              {gt`Done. New: ${{ added: passo.resultado.added }}. Replaced: ${{ replaced: passo.resultado.replaced }}. Kept both: ${{ both: passo.resultado.both }}.`}
            </p>
          ) : null}
          {passo.passo === "feito" && passo.resultado.leftOutVersions !== undefined ? (
            <p>{gt`Old versions that did not fit: ${{ count: passo.resultado.leftOutVersions }}`}</p>
          ) : null}
          {origem.ficheiro !== null && (passo.passo === "feito" || nadaAFazer) ? (
            <ApagarFicheiro ficheiro={origem.ficheiro} />
          ) : null}
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={aGravar} onClick={onFechar}>
          {plano !== null && !nadaAFazer ? gt`Cancel` : gt`Close`}
        </Button>
        {plano !== null && !nadaAFazer ? (
          <Button type="button" disabled={aGravar} onClick={() => void gravar()}>
            {aGravar ? gt`Saving…` : daCopia ? gt`Bring back` : gt`Import`}
          </Button>
        ) : null}
      </DialogFooter>
    </DialogPopup>
  );
}

/** The exported file has every password in plain sight: offers to delete it, and says when it cannot. */
function ApagarFicheiro({ ficheiro }: { readonly ficheiro: NonNullable<Origem["ficheiro"]> }) {
  const gt = useGT();
  const [estado, setEstado] = useState<"avisar" | "confirmar" | "apagado" | "falhou">("avisar");
  const { apagar, nome } = ficheiro;
  return (
    <div
      role="alert"
      className="border-warning/40 bg-warning/8 flex flex-col gap-2 rounded-md border p-3"
    >
      {estado === "apagado" ? (
        <p>{gt`The file was deleted.`}</p>
      ) : (
        <p>{gt`The file still shows your passwords to anyone who opens it.`}</p>
      )}
      {estado === "falhou" || apagar === null ? (
        <p>
          {estado === "falhou"
            ? gt`It couldn’t be deleted here. Delete it yourself: ${{ name: nome }}.`
            : gt`This browser can’t delete it. Delete it yourself: ${{ name: nome }}.`}
        </p>
      ) : null}
      {estado === "avisar" && apagar !== null ? (
        <Button
          className="self-start"
          size="sm"
          type="button"
          variant="destructive-outline"
          onClick={() => setEstado("confirmar")}
        >
          {gt`Delete the file`}
        </Button>
      ) : null}
      {estado === "confirmar" && apagar !== null ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="grow">{gt`Delete the file for good?`}</p>
          <Button size="sm" type="button" variant="outline" onClick={() => setEstado("avisar")}>
            {gt`Keep it`}
          </Button>
          <Button
            size="sm"
            type="button"
            variant="destructive"
            onClick={() =>
              void apagar().then(
                (apagado) => setEstado(apagado ? "apagado" : "falhou"),
                () => setEstado("falhou"),
              )
            }
          >
            {gt`Delete for good`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
