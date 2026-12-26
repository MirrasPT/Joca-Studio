// Quando um aviso pode chamar a pessoa: igual no servidor, na web e no telemóvel. A janela de silêncio
// é da pessoa e pode passar a meia-noite.
const minutos = (hora: string) => {
  const [h, m] = hora.split(":");
  return Number(h) * 60 + Number(m);
};

const minutoLocal = (agora: Date, fuso: string) => {
  const partes = new Intl.DateTimeFormat("en-GB", {
    timeZone: fuso,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(agora);
  const valor = (tipo: string) => Number(partes.find((parte) => parte.type === tipo)?.value ?? 0);
  return valor("hour") * 60 + valor("minute");
};

export const emSilencio = (
  agora: Date,
  janela: { readonly start: string; readonly end: string } | null,
  fuso: string,
): boolean => {
  if (janela === null) return false;
  const inicio = minutos(janela.start);
  const fim = minutos(janela.end);
  if (inicio === fim) return false;
  const agoraMin = minutoLocal(agora, fuso);
  return inicio < fim ? agoraMin >= inicio && agoraMin < fim : agoraMin >= inicio || agoraMin < fim;
};

/** As horas são as de quem as escolhe, mesmo que os avisos nasçam num servidor noutro fuso. */
export const fusoDaPessoa = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

export interface PreferenciasDeAviso {
  readonly jocaQuietHours: { readonly start: string; readonly end: string } | null;
  readonly jocaQuietTimeZone: string | null;
  readonly jocaQuietExceptions: ReadonlyArray<"alarm" | "needsYou" | "payment">;
  readonly jocaMutedProjects: ReadonlyArray<string>;
  readonly jocaMutedAssistants: ReadonlyArray<string>;
}

/** As horas seguem o sítio onde a pessoa está: o fuso a guardar quando já não é o guardado. */
export const fusoAGuardar = (
  preferencias: Pick<PreferenciasDeAviso, "jocaQuietHours" | "jocaQuietTimeZone">,
  aqui: string,
): string | null =>
  preferencias.jocaQuietHours !== null && preferencias.jocaQuietTimeZone !== aqui ? aqui : null;

export interface AvisoAJulgar {
  readonly kind: "done" | "needsYou" | "alarm";
  /** `source.type` of the notice. */
  readonly source?: string | undefined;
  /** A payment waiting on the person. */
  readonly payment?: boolean;
  readonly projectId?: string | undefined;
  readonly assistantId?: string | undefined;
}

/** Finished notices from these are about money or safety: muting never takes them. */
const PROTEGIDAS: ReadonlySet<string> = new Set(["payment", "spend", "rule", "checker"]);

/**
 * Um aviso calado fica só no sino. Calar um projeto ou assistente cala só o que avisa que um
 * trabalho acabou: pedidos, alarmes, pagamentos e o que protege chamam sempre.
 */
export const avisoCalado = (
  aviso: AvisoAJulgar,
  preferencias: PreferenciasDeAviso,
  agora: Date,
  fusoPorOmissao: string,
): boolean => {
  if (
    aviso.kind === "done" &&
    !PROTEGIDAS.has(aviso.source ?? "") &&
    ((aviso.projectId !== undefined && preferencias.jocaMutedProjects.includes(aviso.projectId)) ||
      (aviso.assistantId !== undefined &&
        preferencias.jocaMutedAssistants.includes(aviso.assistantId)))
  ) {
    return true;
  }
  // Cada caixa faz o que diz: um pagamento é um pagamento, e não «outra pergunta».
  const caixa = aviso.payment === true ? "payment" : aviso.kind;
  if (caixa !== "done" && preferencias.jocaQuietExceptions.includes(caixa)) return false;
  const janela = preferencias.jocaQuietHours;
  try {
    return emSilencio(agora, janela, preferencias.jocaQuietTimeZone ?? fusoPorOmissao);
  } catch {
    // Um fuso que esta máquina não conhece.
    return emSilencio(agora, janela, fusoPorOmissao);
  }
};
