// O único sítio que regista teclas globais das áreas do Joca Studio. Sem Electron, para se testar.
import type {
  JocaShortcutCommand,
  JocaShortcutFired,
  JocaShortcutReason,
  JocaShortcutSetResult,
  JocaShortcutState,
  KeybindingShortcut,
} from "@t3tools/contracts";

import type { VigiaDaLargada } from "./largada.ts";
import { acelerador, alternativas, normalizar, utilizavel } from "./teclas.ts";

const SUGESTOES = 3;

type Registo = Pick<Electron.GlobalShortcut, "register" | "unregister" | "isRegistered">;

interface Ativo {
  readonly shortcut: KeybindingShortcut;
  /** Falso enquanto está suspenso, ou se ao voltar a tecla já era de outro programa. */
  registado: boolean;
}

interface Pressao {
  readonly sessionId: string;
  readonly desistir: () => void;
}

export interface GestorDeAtalhos {
  readonly pedir: (
    command: JocaShortcutCommand,
    shortcut: KeybindingShortcut | null,
  ) => JocaShortcutSetResult;
  readonly ler: () => ReadonlyArray<JocaShortcutState>;
  /** Solta as teclas enquanto se escolhe outra combinação; `false` volta a registá-las. */
  readonly suspender: (suspenso: boolean) => void;
  /** Acaba as pressões a meio sem as dar por largadas: suspensão, ecrã bloqueado. */
  readonly cancelar: () => void;
  readonly largarTudo: () => void;
}

export function criarGestor(input: {
  readonly platform: NodeJS.Platform;
  /** Falso em Wayland, onde registar não dá erro nem funciona. */
  readonly disponivel: boolean;
  readonly registo: Registo;
  readonly vigia: () => VigiaDaLargada | null;
  readonly novaSessao: () => string;
  readonly aoDisparar: (evento: JocaShortcutFired) => void;
}): GestorDeAtalhos {
  const ativos = new Map<JocaShortcutCommand, Ativo>();
  const pressoes = new Map<JocaShortcutCommand, Pressao>();
  let suspenso = false;

  const acabar = (command: JocaShortcutCommand, phase: "up" | "cancel") => {
    const pressao = pressoes.get(command);
    if (pressao === undefined) return;
    pressoes.delete(command);
    pressao.desistir();
    input.aoDisparar({ command, phase, sessionId: pressao.sessionId });
  };

  const carregar = (command: JocaShortcutCommand, shortcut: KeybindingShortcut) => {
    // O sistema pode repetir a tecla enquanto está em baixo; só a primeira conta.
    if (pressoes.has(command)) return;
    const sessionId = input.novaSessao();
    const vigia = input.vigia();
    pressoes.set(command, { sessionId, desistir: () => undefined });
    input.aoDisparar({ command, phase: "down", sessionId });
    if (vigia === null) {
      acabar(command, "up");
      return;
    }
    // Quem ouve o `down` pode ter mudado ou desligado o atalho.
    if (pressoes.get(command)?.sessionId !== sessionId) return;
    pressoes.set(command, {
      sessionId,
      desistir: vigia(shortcut, () => acabar(command, "up")),
    });
  };

  const registar = (command: JocaShortcutCommand, shortcut: KeybindingShortcut): boolean => {
    try {
      return input.registo.register(acelerador(shortcut), () => carregar(command, shortcut));
    } catch {
      // O Electron lança quando não conhece a tecla; para quem pede é uma tecla que não dá.
      return false;
    }
  };

  const soltar = (command: JocaShortcutCommand) => {
    const ativo = ativos.get(command);
    if (ativo === undefined) return;
    acabar(command, "cancel");
    if (ativo.registado) input.registo.unregister(acelerador(ativo.shortcut));
    ativo.registado = false;
  };

  const estado = (command: JocaShortcutCommand): JocaShortcutState => {
    const ativo = ativos.get(command);
    return {
      command,
      active: ativo !== undefined && (ativo.registado || suspenso) ? ativo.shortcut : null,
      release: input.vigia() !== null,
    };
  };

  const livre = (shortcut: KeybindingShortcut): boolean => {
    const tecla = acelerador(shortcut);
    if (usadaPor(shortcut) !== undefined) return false;
    try {
      if (!input.registo.register(tecla, () => undefined)) return false;
    } catch {
      return false;
    }
    input.registo.unregister(tecla);
    return true;
  };

  const usadaPor = (
    shortcut: KeybindingShortcut,
    exceto?: JocaShortcutCommand,
  ): JocaShortcutCommand | "app" | undefined => {
    const tecla = acelerador(shortcut);
    for (const [command, ativo] of ativos) {
      if (acelerador(ativo.shortcut) === tecla) return command === exceto ? undefined : command;
    }
    return input.registo.isRegistered(tecla) ? "app" : undefined;
  };

  const recusar = (
    command: JocaShortcutCommand,
    reason: JocaShortcutReason,
    pedido?: KeybindingShortcut,
    usedBy?: JocaShortcutCommand | "app",
  ): JocaShortcutSetResult => {
    const suggestions: KeybindingShortcut[] = [];
    if (pedido !== undefined) {
      for (const candidata of alternativas(pedido, input.platform)) {
        if (suggestions.length === SUGESTOES) break;
        if (livre(candidata)) suggestions.push(candidata);
      }
    }
    return {
      registered: false,
      reason,
      ...(usedBy === undefined ? {} : { usedBy }),
      suggestions,
      state: estado(command),
    };
  };

  return {
    pedir: (command, pedido) => {
      if (pedido === null) {
        soltar(command);
        ativos.delete(command);
        return { registered: false, suggestions: [], state: estado(command) };
      }
      if (!input.disponivel) return recusar(command, "unavailable");
      const shortcut = normalizar(pedido, input.platform);
      if (!utilizavel(shortcut, command === "joca.capture.cancel")) {
        return recusar(command, "invalid");
      }
      const anterior = ativos.get(command);
      const mesma =
        anterior !== undefined && acelerador(anterior.shortcut) === acelerador(shortcut);
      if (mesma && anterior.registado) {
        return { registered: true, suggestions: [], state: estado(command) };
      }
      const usedBy = usadaPor(shortcut, command);
      if (usedBy !== undefined) return recusar(command, "in-use", shortcut, usedBy);
      // A nova primeiro: se falhar, a anterior nunca chegou a ser largada.
      if (!registar(command, shortcut)) return recusar(command, "busy", shortcut);
      soltar(command);
      ativos.set(command, { shortcut, registado: true });
      return { registered: true, suggestions: [], state: estado(command) };
    },
    ler: () => [...ativos.keys()].map(estado),
    suspender: (valor) => {
      if (valor === suspenso) return;
      suspenso = valor;
      for (const [command, ativo] of ativos) {
        if (valor) soltar(command);
        else ativo.registado ||= registar(command, ativo.shortcut);
      }
    },
    cancelar: () => {
      for (const command of pressoes.keys()) acabar(command, "cancel");
    },
    largarTudo: () => {
      for (const command of ativos.keys()) soltar(command);
      ativos.clear();
    },
  };
}
