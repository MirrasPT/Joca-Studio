// Joca Studio — o que uma área entrega para ir na cópia de segurança. Uma cópia tem secções; cada
// área dona de dados regista a sua (`registarSeccao`) e a cópia não sabe o que levam. Já existem
// «cofre», «conversas» e «assistentes»; outras juntam-se da mesma maneira.
// Uma cópia com uma secção que esta app não conhece abre-se na mesma e diz que a saltou.

export interface FicheiroDaCopia {
  /** Relative, with "/": never "..", a drive or an absolute path. */
  readonly nome: string;
  /** Read once, in order. A file that vanished since the listing may throw `ENOENT`: it is skipped. */
  readonly ler: () => AsyncIterable<Uint8Array>;
}

export interface SeccaoExportada {
  /** How many things a person would count (logins, conversations). */
  readonly itens: number;
  readonly ficheiros: Iterable<FicheiroDaCopia> | AsyncIterable<FicheiroDaCopia>;
  /** Removes what was made for this export. Runs also after a failure. */
  readonly limpar?: () => Promise<void>;
}

/** What `verificar` accepted. Nothing in use changed yet. */
export interface ReposicaoPreparada {
  /** There is something here it takes the place of, so the owner confirms first. */
  readonly substitui: boolean;
  /**
   * Leaves in `destino`, a folder not made yet, what the next start puts in place (`arranque.ts`, which
   * knows each section). What is in use does not change.
   */
  readonly preparar: (destino: string) => Promise<void>;
}

export interface SeccaoDeCopia {
  readonly id: string;
  /** Raised when the files change shape; `verificar` gets the version of the copy. */
  readonly versao: number;
  /** Secrets: its files are never written to disk while restoring, only handed over in memory. */
  readonly soEmMemoria: boolean;
  /** Roughly what `exportar` would take, without making it. Null as in `exportar`. */
  readonly medir: () => Promise<{
    readonly itens: number;
    readonly bytes: number;
    /** Shortcuts left out. */
    readonly atalhos?: number;
  } | null>;
  /** Null: nothing to copy here (a machine without the vault). */
  readonly exportar: (pastaTemporaria: string) => Promise<SeccaoExportada | null>;
  /**
   * Checks what came out of a copy before anything is written. `pasta` holds the files, or
   * `memoria` for a section with `soEmMemoria`. Throws `ErroDeCopia` to refuse.
   */
  readonly verificar: (input: {
    readonly versao: number;
    readonly pasta: string;
    readonly memoria: ReadonlyMap<string, Uint8Array>;
  }) => Promise<ReposicaoPreparada>;
}

export type MotivoDaCopia =
  /** No recovery phrase yet, or the vault that holds the key does not answer. */
  | "sem-frase"
  | "sem-chave"
  | "sem-destino"
  | "destino"
  | "espaco"
  /** The phrase does not open this copy. */
  | "frase"
  /** Changed, cut short or not a copy. */
  | "estragada"
  /** Made by a newer app. */
  | "versao"
  | "conflito"
  | "interrompida"
  | "falhou";

/** `message` is for the log: never a value from the vault nor a word of the phrase. */
// oxlint-disable-next-line effecttsgo/extends-native-error -- thrown inside promises; the service turns it into JocaBackupError.
export class ErroDeCopia extends Error {
  readonly motivo: MotivoDaCopia;
  constructor(motivo: MotivoDaCopia, message: string) {
    super(message);
    this.name = "ErroDeCopia";
    this.motivo = motivo;
  }
}

const seccoes = new Map<string, SeccaoDeCopia>();

/** Returns the way out. Two owners of one id is a programming error. */
export const registarSeccao = (seccao: SeccaoDeCopia): (() => void) => {
  if (seccoes.has(seccao.id)) throw new Error(`Backup section "${seccao.id}" already exists.`);
  seccoes.set(seccao.id, seccao);
  return () => {
    if (seccoes.get(seccao.id) === seccao) seccoes.delete(seccao.id);
  };
};

export const seccoesRegistadas = (): ReadonlyArray<SeccaoDeCopia> => [...seccoes.values()];
