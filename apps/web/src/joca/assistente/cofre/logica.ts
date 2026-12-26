// Joca Studio — COFRE-SRV: rótulos e contas do cofre no servidor (puros, testáveis sem o GT). Nada daqui
// guarda nem devolve o número, o CVC ou o titular de um cartão: só a forma do erro.
import type {
  JocaNotice,
  JocaPaymentView,
  JocaVaultCard,
  JocaVaultStatus,
} from "@t3tools/contracts";
import { msg, mSource, part, plural } from "gt-react";

import type { MessageResolver } from "../../../i18n/messages";

/** O estado do cofre numa frase; `name` é o nome da máquina que o guarda, quando é outra. */
export function rotuloDoEstado(
  status: JocaVaultStatus,
  resolve: MessageResolver = mSource,
): string {
  const name = status.host?.label ?? "";
  switch (status.state) {
    case "open":
      // «Open» já é «Abrir» (verbo) no dicionário, que não vê o contexto.
      return resolve(msg`Unlocked`);
    case "noKey":
      return resolve(msg`No key: open the desktop app on this machine.`);
    case "unreadable":
      return resolve(msg`Unreadable: the key doesn't match. Nothing was overwritten.`);
    case "remote":
      return resolve(msg`Kept on ${{ name }}`);
    case "remoteUnavailable":
      return resolve(msg`${{ name }} is not reachable`);
  }
}

/** Só a máquina do cofre, aberta, gere cartões (os cartões nunca saem dela). */
export function podeGerirCartoes(status: JocaVaultStatus): boolean {
  return status.host === null && status.state === "open";
}

/** O que o cofre aberto guarda, cada contagem à parte para se traduzir sozinha. */
export function contagemDoCofre(
  status: Pick<JocaVaultStatus, "logins" | "cards">,
  resolve: MessageResolver = mSource,
): ReadonlyArray<string> {
  const { logins, cards } = status;
  return [
    resolve(
      msg`${plural(
        { count: logins },
        {
          one: part`${{ count: logins }} password`,
          other: part`${{ count: logins }} passwords`,
        },
      )}`,
    ),
    resolve(
      msg`${plural(
        { count: cards },
        { one: part`${{ count: cards }} card`, other: part`${{ count: cards }} cards` },
      )}`,
    ),
  ];
}

/** Porque é que os cartões não se gerem aqui: a máquina do cofre é outra, ou é esta e não o lê. */
export function semCartoesPorque(
  status: Pick<JocaVaultStatus, "host" | "state">,
  resolve: MessageResolver = mSource,
): string {
  if (status.host !== null) return resolve(msg`Manage cards on the vault machine.`);
  return status.state === "unreadable"
    ? resolve(
        msg`The vault can’t be read on this machine, so cards can’t be managed here. If you have a backup, restore it under “Backups and recovery”.`,
      )
    : resolve(msg`The vault can’t be read on this machine, so cards can’t be managed here.`);
}

/**
 * A ponte da app de computador tem assinatura e biometria (a web num browser comum não tem), e a casa do
 * JOCA é este computador: a chave do aprovador vive na máquina do cofre (MOVEL-JOCA).
 */
export function podeAprovarAqui(bridge: unknown, casaEAqui: boolean): boolean {
  if (!casaEAqui || typeof bridge !== "object" || bridge === null) return false;
  const candidato = bridge as { signJocaApproval?: unknown; jocaBiometrics?: unknown };
  return (
    typeof candidato.signJocaApproval === "function" &&
    typeof candidato.jocaBiometrics === "function"
  );
}

/** «08/29»; um mês ou ano fora do normal fica como veio (Lei 3). */
export function validadeTexto(expMonth: number, expYear: number): string {
  const mes = Number.isInteger(expMonth) ? String(expMonth).padStart(2, "0") : String(expMonth);
  const ano =
    Number.isInteger(expYear) && expYear >= 0
      ? String(expYear % 100).padStart(2, "0")
      : String(expYear);
  return `${mes}/${ano}`;
}

/** «Visa ••4242 · 08/29». */
export function cartaoCurto(
  card: Pick<JocaVaultCard, "brand" | "last4" | "expMonth" | "expYear">,
): string {
  return `${card.brand} ••${card.last4} · ${validadeTexto(card.expMonth, card.expYear)}`;
}

/** Só os dígitos do que se escreveu (para medir a forma; nunca se mostra nem se guarda). */
export function numeroSoDigitos(texto: string): string {
  return texto.replace(/\D/g, "");
}

function luhn(digitos: string): boolean {
  let soma = 0;
  for (let i = 0; i < digitos.length; i++) {
    let d = Number(digitos[digitos.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    soma += d;
  }
  return soma % 10 === 0;
}

export type ErroDoCartao = "number" | "expired" | "cvc";

/**
 * O primeiro erro de forma do formulário, ou `null`. O servidor volta a validar; isto só poupa uma
 * ida e dá a frase certa. `agora` entra para os testes. Campos ausentes (mudar sem os reescrever) passam.
 */
export function erroDoFormulario(
  campos: {
    readonly number?: string;
    readonly expMonth?: string;
    readonly expYear?: string;
    readonly cvc?: string;
  },
  agora: Date = new Date(),
): ErroDoCartao | null {
  if (campos.number !== undefined) {
    const digitos = numeroSoDigitos(campos.number);
    if (
      digitos.length < 12 ||
      digitos.length > 19 ||
      /[^\d\s.-]/.test(campos.number) ||
      /^(\d)\1+$/.test(digitos) ||
      !luhn(digitos)
    ) {
      return "number";
    }
  }
  if (campos.expMonth !== undefined || campos.expYear !== undefined) {
    const mes = Number(campos.expMonth?.trim() ?? "");
    let ano = Number(campos.expYear?.trim() ?? "");
    if (!Number.isInteger(mes) || mes < 1 || mes > 12 || !Number.isInteger(ano)) return "expired";
    if (ano < 100) ano += 2000;
    const fim = Date.UTC(ano, mes, 1);
    if (fim <= agora.getTime() || ano > agora.getUTCFullYear() + 30) return "expired";
  }
  if (campos.cvc !== undefined && !/^\d{3,4}$/.test(campos.cvc.trim())) return "cvc";
  return null;
}

export function textoDoErro(erro: ErroDoCartao, resolve: MessageResolver = mSource): string {
  switch (erro) {
    case "number":
      return resolve(msg`The card number isn't valid.`);
    case "expired":
      return resolve(msg`The card has expired.`);
    case "cvc":
      return resolve(msg`The CVC has 3 or 4 digits.`);
  }
}

/** Pagamento ou inscrição de aparelho: decidem-se com biometria, nunca pelo «Aprovar» dos avisos. */
export function ehAvisoDoCofre(notice: Pick<JocaNotice, "action">): boolean {
  return notice.action?.type === "payment" || notice.action?.type === "approver";
}

/** O estado de um pedido de pagamento já fora de «à espera»; `null` enquanto espera pelo dono. */
export function rotuloDoPagamento(
  state: JocaPaymentView["state"],
  resolve: MessageResolver = mSource,
): string | null {
  switch (state) {
    case "asked":
      return null;
    case "approved":
      return resolve(msg`Approved`);
    case "paid":
      return resolve(msg`Submitted`);
    case "uncertain":
      return resolve(msg`Uncertain: check the order.`);
    case "declined":
      return resolve(msg`Declined`);
    case "expired":
      return resolve(msg`Expired`);
    case "failed":
    case "refused":
    case "paused":
      return resolve(msg`Couldn't approve`);
  }
}
