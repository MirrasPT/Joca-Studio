/**
 * Splits a terminal command the way Bash, PowerShell or cmd would, so the rules look at what runs
 * and not at what is only written in it (a commit message, a search, the text of an email). Pure.
 */

export type Shell = "bash" | "powershell" | "cmd";

export interface Palavra {
  readonly texto: string;
  /** The shell fills part of it in: a variable, the output of a command, a glob. */
  readonly dinamica: boolean;
  /** …and outside quotes, where it can become several words, options included. */
  readonly parte: boolean;
  /** It opens with `$(git branch --show-current)`: the branch the command is on. */
  readonly ramoAtual?: true;
  /** It opens with a quote: in PowerShell, first in its command, it is a text and not a program. */
  readonly aspas?: true;
}

/** What joins a command to the one before it. */
export type Ligacao = "&&" | "||" | "|" | "&" | ";";

export interface Comando {
  readonly tipo: "comando";
  readonly palavras: ReadonlyArray<Palavra>;
  /** Files it reads or writes through `<` and `>`. */
  readonly ficheiros: ReadonlyArray<{ readonly escreve: boolean; readonly alvo: Palavra }>;
  /** Text given to it: `<<EOF` and `<<<`. */
  readonly entradas: ReadonlyArray<string>;
  readonly ligacao: Ligacao;
}

export interface Grupo {
  readonly tipo: "grupo";
  readonly itens: ReadonlyArray<Item>;
  readonly ligacao: Ligacao;
}

export type Item = Comando | Grupo;

interface EmCurso {
  texto: string;
  dinamica: boolean;
  parte: boolean;
  citada: boolean;
  ramoAtual?: true;
  aspas?: true;
}

interface Aberto {
  palavras: Array<Palavra>;
  ficheiros: Array<{ escreve: boolean; alvo: Palavra }>;
  entradas: Array<string>;
}

const aberto = (): Aberto => ({ palavras: [], ficheiros: [], entradas: [] });

const MAX_PROFUNDIDADE = 20;

export const separar = (
  texto: string,
  shell: Shell,
  casa?: string,
): {
  readonly itens: ReadonlyArray<Item>;
  readonly ilegivel: boolean;
  /** Something in it is left running with `&`. */
  readonly solta: boolean;
} => {
  const bash = shell === "bash";
  const escape = bash ? "\\" : shell === "powershell" ? "`" : "^";
  // A command that moves the home folder says nothing about what `~` is afterwards.
  const lar = /\b(?:HOME|USERPROFILE)\s*=/iu.test(texto) ? undefined : casa;
  const pendentes: Array<{
    fim: string;
    citado: boolean;
    tira: boolean;
    destino: Array<string>;
    antes: Array<Item>;
  }> = [];
  let i = 0;
  let ilegivel = false;
  let solta = false;

  const variavel = (palavra: EmCurso, citada: boolean, antes: Array<Item>, nivel: number) => {
    // At `$`.
    if (texto[i + 1] === "(") {
      i += 2;
      const inicio = i;
      antes.push({ tipo: "grupo", itens: ler(")", nivel + 1), ligacao: ";" });
      // The one output that can be told before it runs.
      if (palavra.texto === "" && texto.slice(inicio, i).trim() === "git branch --show-current") {
        palavra.ramoAtual = true;
      }
      palavra.texto += "$()";
      palavra.dinamica = true;
      palavra.parte ||= !citada;
      return;
    }
    const nome =
      /^\$(?:\{([^}]*)\}|((?:env:)?[A-Za-z_]\w*|[0-9@*#?!$-]))/u.exec(texto.slice(i, i + 200)) ??
      undefined;
    if (nome === undefined) {
      palavra.texto += "$";
      // `$'…'` and `$"…"` are quotes in Bash; the `$` is not part of the text.
      if (bash && /['"]/u.test(texto[i + 1] ?? "") && !citada) {
        palavra.texto = palavra.texto.slice(0, -1);
        palavra.dinamica ||= texto[i + 1] === "'";
      }
      return;
    }
    i += nome[0].length - 1;
    const qual = (nome[1] ?? nome[2] ?? "").replace(/^env:/iu, "");
    if (lar !== undefined && /^(?:HOME|USERPROFILE)$/iu.test(qual)) {
      palavra.texto += lar;
      return;
    }
    palavra.texto += nome[0];
    palavra.dinamica = true;
    palavra.parte ||= !citada && bash;
  };

  const aspas = (palavra: EmCurso, antes: Array<Item>, nivel: number) => {
    // At the opening `"`.
    i += 1;
    for (; i < texto.length; i += 1) {
      const char = texto[i]!;
      if (char === '"') {
        if (!bash && texto[i + 1] === '"') i += 1;
        else return;
        palavra.texto += '"';
      } else if (char === escape && shell !== "cmd") {
        const seguinte = texto[i + 1];
        if (bash && !/["\\$`\n]/u.test(seguinte ?? "")) {
          palavra.texto += char;
          continue;
        }
        i += 1;
        if (bash && seguinte === "\n") continue;
        palavra.texto += seguinte ?? "";
      } else if (char === "$" && shell !== "cmd") {
        variavel(palavra, true, antes, nivel);
      } else if (char === "`" && bash) {
        i += 1;
        antes.push({ tipo: "grupo", itens: ler("`", nivel + 1), ligacao: ";" });
        palavra.texto += "$()";
        palavra.dinamica = true;
      } else palavra.texto += char;
    }
    ilegivel = true;
  };

  /** The bodies of the `<<EOF` opened on the line that ends here. */
  const corpos = () => {
    // At the newline.
    for (const { fim, citado, tira, destino, antes } of pendentes.splice(0)) {
      const linhas: Array<string> = [];
      let fechou = false;
      while (i < texto.length && !fechou) {
        const inicio = i + 1;
        const quebra = texto.indexOf("\n", inicio);
        const ate = quebra === -1 ? texto.length : quebra;
        const linha = texto.slice(inicio, ate).replace(/\r$/u, "");
        // `EOF)` closes a `$(cat <<EOF`, as Bash allows with a warning.
        const limpa = tira ? linha.replace(/^\t+/u, "") : linha;
        if (limpa === fim) {
          fechou = true;
          i = ate;
        } else if (limpa.startsWith(`${fim})`)) {
          fechou = true;
          i = inicio + linha.indexOf(fim) + fim.length - 1;
        } else {
          linhas.push(linha);
          i = ate;
        }
        if (inicio > texto.length) break;
      }
      if (!fechou) ilegivel = true;
      const corpo = linhas.join("\n");
      destino.push(corpo);
      if (!citado && /\$\(|`/u.test(corpo)) {
        const dentro = separar(`"${corpo.replaceAll('"', '\\"')}"`, shell, casa);
        antes.push(...dentro.itens.filter(({ tipo }) => tipo === "grupo"));
        ilegivel ||= dentro.ilegivel;
        solta ||= dentro.solta;
      }
    }
  };

  const ler = (fim: ")" | "`" | null, nivel: number): Array<Item> => {
    const itens: Array<Item> = [];
    let atual = aberto();
    let antes: Array<Item> = [];
    let palavra: EmCurso | undefined;
    let redireciona: "<" | ">" | "<<" | "<<-" | "<<<" | undefined;
    let ligacao: Ligacao = ";";
    let vazio = true;
    const naPalavra = () =>
      (palavra ??= { texto: "", dinamica: false, parte: false, citada: false });
    /** For PowerShell only: nobody else asks. */
    const entreAspas = () => {
      const nova = palavra === undefined;
      const alvo = naPalavra();
      alvo.citada = true;
      if (nova && shell === "powershell") alvo.aspas = true;
      return alvo;
    };
    const fecharPalavra = () => {
      if (palavra === undefined) return;
      const { citada, ...resto } = palavra;
      palavra = undefined;
      const lida: Palavra = resto;
      const op = redireciona;
      redireciona = undefined;
      if (op === undefined) atual.palavras.push(lida);
      else if (op === "<<<") atual.entradas.push(lida.texto);
      else if (op === "<<" || op === "<<-") {
        pendentes.push({
          fim: lida.texto,
          citado: citada,
          tira: op === "<<-",
          destino: atual.entradas,
          antes: itens,
        });
      } else atual.ficheiros.push({ escreve: op === ">", alvo: lida });
    };
    const fecharComando = (seguinte: Ligacao) => {
      fecharPalavra();
      if (antes.length > 0) itens.push(...antes);
      antes = [];
      const { palavras, ficheiros, entradas } = atual;
      const temAlgo = palavras.length > 0 || ficheiros.length > 0 || entradas.length > 0;
      if (temAlgo) itens.push({ tipo: "comando", ...atual, ligacao });
      // A newline after `&&` continues it.
      if (temAlgo || !vazio || seguinte !== ";" || ligacao === ";") ligacao = seguinte;
      vazio = true;
      atual = aberto();
    };
    if (nivel > MAX_PROFUNDIDADE) {
      ilegivel = true;
      i = texto.length;
      return itens;
    }
    for (; i < texto.length; i += 1) {
      const char = texto[i]!;
      const seguinte = texto[i + 1];
      if (char === fim) {
        fecharComando(";");
        return itens;
      }
      if (char === "'" && shell !== "cmd") {
        const alvo = entreAspas();
        // PowerShell: `@'` on its own line opens a text that ends with `'@`.
        const fecho = !bash && alvo.texto === "@" && /^\r?\n/u.test(texto.slice(i + 1, i + 3));
        const ate = texto.indexOf(fecho ? "\n'@" : "'", i + 1);
        if (ate === -1) {
          ilegivel = true;
          alvo.texto += texto.slice(i + 1);
          i = texto.length;
        } else {
          alvo.texto = `${fecho ? "" : alvo.texto}${texto.slice(i + 1, ate)}`;
          i = fecho ? ate + 2 : ate;
          if (!bash && !fecho && texto[i + 1] === "'") alvo.texto += "'";
        }
      } else if (char === '"') {
        const alvo = entreAspas();
        if (!bash && alvo.texto === "@" && /^\r?\n/u.test(texto.slice(i + 1, i + 3))) {
          const ate = texto.indexOf('\n"@', i + 1);
          if (ate === -1) ilegivel = true;
          alvo.texto = texto.slice(i + 1, ate === -1 ? undefined : ate);
          alvo.dinamica = /\$/u.test(alvo.texto);
          i = ate === -1 ? texto.length : ate + 2;
        } else aspas(alvo, antes, nivel);
      } else if (char === escape && seguinte !== undefined) {
        i += 1;
        if (texto[i] === "\r" && texto[i + 1] === "\n") i += 1;
        if (texto[i] !== "\n") naPalavra().texto += texto[i]!;
      } else if (char === "$" && shell !== "cmd") {
        variavel(naPalavra(), false, antes, nivel);
      } else if (char === "`" && bash) {
        const alvo = naPalavra();
        i += 1;
        antes.push({ tipo: "grupo", itens: ler("`", nivel + 1), ligacao: ";" });
        alvo.texto += "$()";
        alvo.dinamica = true;
        alvo.parte = true;
      } else if (char === "%" && shell !== "bash") {
        const nome = /^%(\w+)%/u.exec(texto.slice(i, i + 80));
        const alvo = naPalavra();
        if (nome !== null && lar !== undefined && /^USERPROFILE$/iu.test(nome[1]!)) {
          alvo.texto += lar;
        } else {
          alvo.texto += nome?.[0] ?? "%";
          alvo.dinamica = true;
        }
        i += (nome?.[0].length ?? 1) - 1;
      } else if (char === "#" && palavra === undefined && shell !== "cmd") {
        while (i + 1 < texto.length && texto[i + 1] !== "\n") i += 1;
      } else if (char === "\n") {
        fecharPalavra();
        if (pendentes.length > 0) corpos();
        fecharComando(";");
      } else if (char === "&" && (seguinte === ">" || /[<>]/u.test(texto[i - 1] ?? ""))) {
        // `&>file` and `2>&1`.
        if (seguinte !== ">") {
          redireciona = undefined;
          const copia = /^&[\d-]+/u.exec(texto.slice(i, i + 8));
          if (copia === null) redireciona = ">";
          else i += copia[0].length - 1;
        }
      } else if (char === "&" || char === "|" || char === ";") {
        const dupla = seguinte === char && char !== ";";
        if (char === "&" && !dupla) {
          const antes = [...atual.palavras, ...(palavra === undefined ? [] : [palavra])];
          const dito = antes.map((uma) => uma.texto).join(" ");
          // In cmd it only goes on to the next one, and in PowerShell it calls what comes after it,
          // unless there is a whole command before.
          solta ||=
            bash ||
            (shell === "powershell" &&
              (dito !== "" || !vazio || /\}[ \t]*$/u.test(texto.slice(Math.max(0, i - 99), i))) &&
              !/^(?:[$[].*=|\$\w+ in|return|throw|exit)$/su.test(dito));
        }
        if (dupla || (char === "|" && seguinte === "&")) i += 1;
        fecharComando(char === ";" ? ";" : dupla ? (char === "&" ? "&&" : "||") : char);
      } else if (char === "<" || char === ">") {
        // `2>`: the number is not a word.
        if (palavra !== undefined && !palavra.citada && /^\d$/u.test(palavra.texto)) {
          palavra = undefined;
        } else fecharPalavra();
        const op = /^(?:<<<|<<-|<<|<|>>|>\||>)/u.exec(texto.slice(i, i + 3))![0];
        i += op.length - 1;
        redireciona = op === ">>" || op === ">|" ? ">" : (op as "<" | ">" | "<<" | "<<-" | "<<<");
        if (!bash && op.startsWith("<<")) redireciona = "<";
      } else if (char === "(") {
        const chamada = palavra;
        if (redireciona !== undefined && chamada === undefined) {
          redireciona = undefined;
          i += 1;
          antes.push({ tipo: "grupo", itens: ler(")", nivel + 1), ligacao: ";" });
          atual.palavras.push({ texto: "$()", dinamica: true, parte: false });
          continue;
        }
        // PowerShell: `Remove-Item (Get-Item x)` and `@(…)` are arguments.
        if (!bash && (chamada !== undefined || atual.palavras.length > 0)) {
          const lista = shell === "powershell" && chamada?.texto === "@" && !chamada.citada;
          if (lista) palavra = undefined;
          else fecharPalavra();
          i += 1;
          const itensDentro = ler(")", nivel + 1);
          const [unico] = itensDentro;
          antes.push({ tipo: "grupo", itens: itensDentro, ligacao: ";" });
          // `@('push','origin')`: the words themselves.
          if (lista && itensDentro.length === 1 && unico!.tipo === "comando") {
            atual.palavras.push(...unico!.palavras);
            continue;
          }
          atual.palavras.push({ texto: "$()", dinamica: true, parte: true });
          continue;
        }
        const estaLigacao = ligacao;
        fecharComando(";");
        i += 1;
        itens.push({ tipo: "grupo", itens: ler(")", nivel + 1), ligacao: estaLigacao });
        ligacao = ";";
        vazio = false;
      } else if (char === ")") {
        fecharComando(";");
      } else if (!bash && (char === "{" || char === "}")) {
        if (palavra?.texto === "@") {
          palavra.texto += char;
          palavra.dinamica = true;
        } else if (palavra !== undefined && char === "}" && palavra.texto.startsWith("@{")) {
          palavra.texto += char;
        } else fecharComando(";");
      } else if (shell === "powershell" && char === ",") {
        fecharPalavra();
      } else if (/\s/u.test(char)) {
        fecharPalavra();
      } else {
        const alvo = naPalavra();
        alvo.texto += char;
        if (
          /[*?[]/u.test(char) ||
          (bash &&
            char === "{" &&
            /^\{(?:[^}\s]{0,999},|[^}\s]{1000})/u.test(texto.slice(i, i + 1002)))
        ) {
          alvo.dinamica = true;
          alvo.parte = true;
        }
        if (
          char === "~" &&
          alvo.texto === "~" &&
          /^(?:[\\/\s;|&)]|$)/u.test(texto.slice(i + 1, i + 2))
        ) {
          if (lar === undefined) alvo.dinamica = true;
          else alvo.texto = lar;
        }
      }
    }
    if (fim !== null) ilegivel = true;
    fecharComando(";");
    return itens;
  };

  const itens = ler(null, 0);
  if (pendentes.length > 0) ilegivel = true;
  return { itens, ilegivel, solta };
};
