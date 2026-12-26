// Joca Studio — importar no telemóvel, as versões antigas e o que ficou numa cópia posta de lado. Primeiro
// diz o que vai entrar (nunca valores), a pessoa decide os repetidos, e só depois grava.
import {
  JOCA_PERSONAL_FIELDS,
  readVaultContents,
  vaultContentsChanged,
} from "@t3tools/client-runtime/state/joca-cofre";
import type {
  EnvironmentId,
  JocaVaultAsideList,
  JocaVaultImportChoice,
  JocaVaultImportPlan,
  JocaVaultImportResult,
  JocaVaultImportSource,
  JocaVaultItemRevealed,
  JocaVaultVersionedEntry,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { formatarQuando } from "../avisos/logica";
import { escolherFicheiro, type FicheiroEscolhido } from "./ficheiro";
import { comProva } from "./prova";
import { CAMPOS, FORMATOS, MUDANCAS, NAO_LIDO, SALTADAS, TIPOS_DE_ENTRADA } from "./rotulos";
import {
  importar,
  lerPostosDeLado,
  lerVersoes,
  mostrarVersao,
  planearImportacao,
  reporVersao,
} from "./rpc";

const MOSTRAR_MS = 30_000;

/** Where an import comes from; a file also has its name, to say which one to delete. */
interface Origem {
  readonly source: JocaVaultImportSource;
  readonly ficheiro: FicheiroEscolhido["nome"] | null;
}

export function SeccaoImportar(props: { readonly ambiente: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const { ambiente } = props;
  const [origem, setOrigem] = useState<Origem | null>(null);
  const [copias, setCopias] = useState<JocaVaultAsideList["copies"]>([]);
  const [entradas, setEntradas] = useState<ReadonlyArray<JocaVaultVersionedEntry> | null>(null);
  const [aVerVersoes, setAVerVersoes] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the vault's old versions and put-aside copies from its machine
  useEffect(() => {
    let atual = true;
    const parar = readVaultContents(() => {
      void lerVersoes(ambiente).then((resultado) => {
        if (!atual) return;
        if (resultado._tag === "Success") {
          setEntradas(resultado.value.entries);
          setErro(null);
        } else setErro(resultado.error);
      });
      void lerPostosDeLado(ambiente).then((resultado) => {
        if (atual && resultado._tag === "Success") setCopias(resultado.value.copies);
      });
    });
    return () => {
      atual = false;
      parar();
    };
  }, [ambiente]);

  const escolher = async () => {
    setErro(null);
    try {
      const escolha = await escolherFicheiro();
      if (escolha === "grande") setErro(m(NAO_LIDO.tooBig));
      else if (escolha !== null) {
        setOrigem({ source: { kind: "file", content: escolha.content }, ficheiro: escolha.nome });
      }
    } catch {
      // Never the cause: it may quote the file.
      setErro(gt`Couldn’t read that file`);
    }
  };

  return (
    <>
      <ListSection
        title={gt`Import and old versions`}
        problem={erro ?? undefined}
        separated
        footer={gt`From the CSV file of Chrome, Edge, Brave, Firefox, Safari, Apple Passwords or Bitwarden. You see what comes in before anything is saved.`}
      >
        <ListActionRow label={gt`Import passwords`} onPress={() => void escolher()} />
        <ListActionRow
          label={gt`Old versions`}
          description={
            entradas?.length === 0
              ? gt`Nothing has changed yet. When something does, the old value stays here.`
              : gt`What changed and when, with a way back.`
          }
          disabled={!entradas?.length}
          onPress={() => setAVerVersoes(true)}
        />
        {copias.map((copia) => (
          <ListActionRow
            key={copia.id}
            label={gt`Copy put aside`}
            description={gt`Saved on ${{ date: formatarQuando(copia.savedAt) }}. Entries: ${{ count: copia.entries }}. It stays encrypted on this machine.`}
            onPress={() => setOrigem({ source: { kind: "aside", id: copia.id }, ficheiro: null })}
          />
        ))}
      </ListSection>
      {origem === null ? null : (
        <FolhaImportar
          ambiente={ambiente}
          origem={origem}
          onImportado={vaultContentsChanged}
          onFechar={() => setOrigem(null)}
        />
      )}
      {aVerVersoes ? (
        <FolhaDasVersoes
          ambiente={ambiente}
          entradas={entradas ?? []}
          onReposta={vaultContentsChanged}
          onFechar={() => setAVerVersoes(false)}
        />
      ) : null}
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

function FolhaImportar(props: {
  readonly ambiente: EnvironmentId;
  readonly origem: Origem;
  readonly onImportado: () => void;
  readonly onFechar: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { ambiente, origem } = props;
  const [passo, setPasso] = useState<Passo>({ passo: "a-ler" });
  const [escolhas, setEscolhas] = useState<Readonly<Record<string, JocaVaultImportChoice>>>({});
  const [aGravar, setAGravar] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server what the file would bring, when the sheet opens
  useEffect(() => {
    let atual = true;
    void planearImportacao(ambiente, origem.source).then((resultado) => {
      if (!atual) return;
      if (resultado._tag === "Failure") setPasso({ passo: "falhou", motivo: resultado.error });
      else if (resultado.value.status === "unreadable") {
        setPasso({ passo: "falhou", motivo: m(NAO_LIDO[resultado.value.reason]) });
      } else setPasso({ passo: "ver", plano: resultado.value });
    });
    return () => {
      atual = false;
    };
  }, [ambiente, origem, m]);

  const gravar = async () => {
    setAGravar(true);
    const resultado = await importar(ambiente, {
      source: origem.source,
      choices: Object.entries(escolhas).map(([key, choice]) => ({ key, choice })),
    });
    setAGravar(false);
    if (resultado._tag === "Failure") {
      setPasso({ passo: "falhou", motivo: resultado.error });
      return;
    }
    props.onImportado();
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
  const repetidas = plano?.repeated ?? [];
  const versoes = plano?.versions ?? 0;
  const nadaAFazer =
    plano !== null &&
    plano.added.logins + plano.added.codes + plano.added.others + plano.added.cards === 0 &&
    plano.conflicts.length === 0 &&
    repetidas.length === 0 &&
    versoes === 0;

  return (
    <Sheet
      title={daCopia ? gt`Bring back from the copy` : gt`Import passwords`}
      fullHeight
      onClose={props.onFechar}
      dismissDisabled={aGravar}
      {...(plano === null || nadaAFazer
        ? {}
        : {
            confirm: {
              label: daCopia ? gt`Bring back` : gt`Import`,
              loading: aGravar,
              onPress: () => void gravar(),
            },
          })}
    >
      <SheetScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, gap: 20 }}>
        {passo.passo === "a-ler" ? (
          <Text textRole="body" className="text-foreground-muted">
            {gt`Reading…`}
          </Text>
        ) : null}
        {passo.passo === "falhou" ? <ListSection problem={passo.motivo}>{null}</ListSection> : null}
        {plano === null ? null : (
          <>
            <ListSection title={m(FORMATOS[plano.format])} separated>
              <ListRowLayout label={gt`New passwords: ${{ count: plano.added.logins }}`} />
              {plano.added.codes > 0 ? (
                <ListRowLayout label={gt`New two-step codes: ${{ count: plano.added.codes }}`} />
              ) : null}
              {plano.added.others > 0 ? (
                <ListRowLayout label={gt`Other new items: ${{ count: plano.added.others }}`} />
              ) : null}
              {plano.added.cards > 0 ? (
                <ListRowLayout label={gt`New cards: ${{ count: plano.added.cards }}`} />
              ) : null}
              <ListRowLayout
                label={gt`Already in the vault, the same: ${{ count: plano.equal }}`}
              />
              <ListRowLayout
                label={gt`Different from the vault: ${{ count: plano.conflicts.length }}`}
              />
              {versoes > 0 ? (
                <ListRowLayout label={gt`Old versions to bring back: ${{ count: versoes }}`} />
              ) : null}
            </ListSection>
            {plano.conflicts.length === 0 ? null : (
              <ListSection
                title={gt`Choose what to do with each one`}
                separated
                footer={gt`A password that is replaced stays in the old versions.`}
              >
                {paraTodas.map(({ rotulo, valor }) => (
                  <ListActionRow
                    key={valor}
                    label={rotulo}
                    disabled={aGravar}
                    onPress={() =>
                      setEscolhas((antes) => ({
                        ...antes,
                        ...Object.fromEntries(plano.conflicts.map(({ key }) => [key, valor])),
                      }))
                    }
                  />
                ))}
              </ListSection>
            )}
            {plano.conflicts.map((conflito) => (
              <ListSection
                key={conflito.key}
                title={[
                  conflito.name || conflito.site,
                  m(TIPOS_DE_ENTRADA[conflito.kind]),
                  conflito.site,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                separated
              >
                {opcoes.map(({ rotulo, valor }) => (
                  <ListChoiceRow
                    key={valor}
                    label={rotulo}
                    selected={(escolhas[conflito.key] ?? "keep") === valor}
                    disabled={aGravar}
                    onPress={() => setEscolhas((antes) => ({ ...antes, [conflito.key]: valor }))}
                  />
                ))}
              </ListSection>
            ))}
            {repetidas.map((repetida) => (
              <ListSection
                key={repetida.key}
                title={[repetida.name || repetida.site, repetida.site].filter(Boolean).join(" · ")}
                footer={gt`Lines: ${{ count: repetida.lines }}`}
                separated
              >
                {linhas.map(({ rotulo, valor }) => (
                  <ListChoiceRow
                    key={valor}
                    label={rotulo}
                    selected={(escolhas[repetida.key] ?? "keep") === valor}
                    disabled={aGravar}
                    onPress={() => setEscolhas((antes) => ({ ...antes, [repetida.key]: valor }))}
                  />
                ))}
              </ListSection>
            ))}
            {plano.skipped.length === 0 ? null : (
              <ListSection
                title={gt`Lines with something left out: ${{ count: plano.skipped.length }}`}
                separated
              >
                {plano.skipped.map(({ line, reason }) => (
                  <ListRowLayout
                    key={`${line} ${reason}`}
                    label={gt`Line ${{ line }}`}
                    description={m(SALTADAS[reason])}
                  />
                ))}
              </ListSection>
            )}
            {nadaAFazer ? (
              <Text textRole="body" className="text-foreground">
                {gt`There is nothing new to bring in.`}
              </Text>
            ) : null}
          </>
        )}
        {passo.passo === "feito" ? (
          <Text textRole="body" className="text-foreground">
            {gt`Done. New: ${{ added: passo.resultado.added }}. Replaced: ${{ replaced: passo.resultado.replaced }}. Kept both: ${{ both: passo.resultado.both }}.`}
          </Text>
        ) : null}
        {passo.passo === "feito" && passo.resultado.leftOutVersions !== undefined ? (
          <Text textRole="body" className="text-foreground">
            {gt`Old versions that did not fit: ${{ count: passo.resultado.leftOutVersions }}`}
          </Text>
        ) : null}
        {origem.ficheiro !== null && (passo.passo === "feito" || nadaAFazer) ? (
          <Text textRole="body" className="text-danger-foreground">
            {gt`The file still shows your passwords to anyone who opens it.`}{" "}
            {gt`Delete it yourself: ${{ name: origem.ficheiro }}.`}
          </Text>
        ) : null}
      </SheetScrollView>
    </Sheet>
  );
}

function FolhaDasVersoes(props: {
  readonly ambiente: EnvironmentId;
  readonly entradas: ReadonlyArray<JocaVaultVersionedEntry>;
  readonly onReposta: () => void;
  readonly onFechar: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { ambiente } = props;
  const [mostrado, setMostrado] = useState<{
    readonly chave: string;
    readonly valor: JocaVaultItemRevealed;
  } | null>(null);
  const [ocupada, setOcupada] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a shown value hides itself after a while
  useEffect(() => {
    if (mostrado === null) return;
    const prazo = setTimeout(() => setMostrado(null), MOSTRAR_MS);
    return () => clearTimeout(prazo);
  }, [mostrado]);

  const mostrar = async (id: string, version: string) => {
    const chave = `${id} ${version}`;
    if (mostrado?.chave === chave) return setMostrado(null);
    setOcupada(true);
    setErro(null);
    const resultado = await comProva(ambiente, "reveal", id, (proof) =>
      mostrarVersao(ambiente, { id, version, proof }),
    );
    setOcupada(false);
    if (resultado._tag === "Success") setMostrado({ chave, valor: resultado.value });
    else setErro(resultado.error);
  };

  const repor = async (id: string, version: string) => {
    setOcupada(true);
    setErro(null);
    const resultado = await reporVersao(ambiente, { id, version });
    setOcupada(false);
    if (resultado._tag === "Success") props.onReposta();
    else setErro(resultado.error);
  };

  return (
    <Sheet title={gt`Old versions`} fullHeight onClose={props.onFechar} dismissDisabled={ocupada}>
      <SheetScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, gap: 20 }}>
        {erro === null ? null : <ListSection problem={erro}>{null}</ListSection>}
        {props.entradas.map((entrada) =>
          entrada.versions.map((versao) => {
            const chave = `${entrada.id} ${versao.version}`;
            const valor = mostrado?.chave === chave ? mostrado.valor : null;
            return (
              <ListSection
                key={chave}
                title={[
                  entrada.name || entrada.site,
                  m(TIPOS_DE_ENTRADA[entrada.kind]),
                  entrada.site,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                separated
              >
                <ListRowLayout
                  label={gt`Until ${{ date: formatarQuando(versao.at) }}`}
                  description={gt`then changed: ${{ what: versao.changed.map((o) => m(MUDANCAS[o])).join(", ") }}`}
                />
                <ListActionRow
                  label={valor === null ? gt`Show` : gt`Hide`}
                  {...(valor === null
                    ? {}
                    : {
                        description: [
                          valor.secret,
                          valor.note,
                          ...JOCA_PERSONAL_FIELDS.map(({ field }) =>
                            valor.personal?.[field] === undefined
                              ? undefined
                              : `${m(CAMPOS[field])}: ${valor.personal[field]}`,
                          ),
                        ]
                          .filter(Boolean)
                          .join("\n"),
                      })}
                  disabled={ocupada}
                  onPress={() => void mostrar(entrada.id, versao.version)}
                />
                <ListActionRow
                  label={gt`Restore this one`}
                  disabled={ocupada}
                  onPress={() =>
                    void Dialog.confirm({
                      title: gt`Restore this one`,
                      message: gt`Go back to this one? The current one is kept as a version.`,
                      confirmText: gt`Restore`,
                      onConfirm: () => void repor(entrada.id, versao.version),
                    })
                  }
                />
              </ListSection>
            );
          }),
        )}
      </SheetScrollView>
    </Sheet>
  );
}
