/**
 * What a command does on another machine through `ssh`: reading there goes ahead; changing,
 * restarting or deleting asks, and so does what cannot be read. Inside a container, `docker` or
 * `kubectl`, only deleting asks. Pure.
 */
import { type Corrida, depoisDasOpcoes, lerComando } from "../comandos/ler.ts";

const COM_VALOR = /^-[bBcDeEFIiJLlmOoPpQRSWw]$/u;
const SO_LEEM = new Set(
  "ls ll dir cat bat less more head tail grep egrep zgrep zcat rg find stat file wc sort uniq cut tr awk sed jq diff cmp md5sum sha256sum df du free uptime uname hostname whoami id who w last date ps top htop pgrep lsof ss netstat ip ifconfig ping dig nslookup host traceroute env printenv echo printf pwd cd test [ [[ true which type command readlink realpath basename dirname lscpu lsblk mount journalctl dmesg vmstat iostat nproc timedatectl locale getent crontab nginx caddy apache2ctl php node python python3 composer npm mysqldump pg_dump tar sleep column xargs exit".split(
    " ",
  ),
);
/** Programs of the list that also change things, and the words with which they only read. */
const SE_FOR: ReadonlyMap<string, RegExp> = new Map([
  [
    "git",
    /^(?:-C \S+ )?(?:status|log|diff|show|branch(?: -[avr]+| --\S+)*$|remote(?: -v)?$|rev-parse|ls-files|describe|fetch|config --get\S*)/u,
  ],
  [
    "docker",
    /^(?:ps|logs|inspect|images|stats|version|info|top|port|(?:compose|container|image|volume|network)(?: -\S+(?: \S+)?)* (?:ps|ls|logs|inspect|config|images|top))\b/u,
  ],
  ["docker-compose", /^(?:-\S+(?: \S+)? )*(?:ps|logs|config|images|top)\b/u],
  ["systemctl", /^(?:-\S+ )*(?:status|is-active|is-enabled|is-failed|list-\S+|show|cat)\b/u],
  ["service", /^\S+ status$|^--status-all$/u],
  ["supervisorctl", /^(?:status|tail|avail|pid)\b/u],
  ["pm2", /^(?:ls|list|status|logs|show|describe|monit|info|jlist)\b/u],
  ["crontab", /^-l\b/u],
  ["nginx", /^-(?:t|T|v|V)\b/u],
  ["caddy", /^(?:version|validate|list-modules|environ)\b/u],
  ["apache2ctl", /^(?:-(?:t|S|M|v)|configtest|status)\b/u],
  [
    "php",
    /^(?:-v|-i|-m|--version|--ini|(?:\S*\/)?artisan (?:about|list|route:list|migrate:status|schedule:list|queue:failed|--version|config:show|env))\b/u,
  ],
  ["node", /^(?:-v|--version)$/u],
  ["python", /^(?:-V|--version)$/u],
  ["python3", /^(?:-V|--version)$/u],
  ["composer", /^(?:show|licenses|diagnose|outdated|validate|--version|-V)\b/u],
  ["npm", /^(?:ls|list|outdated|view|--version|-v)\b/u],
  ["tar", /^-?[a-zA-Z]*t[a-zA-Z]*\b/u],
  [
    "wp",
    /^(?:\S+ (?:list|get|status|path|is-installed|is-active|version|verify-checksums|size|tables|prefix|check|exists|has)\b|core version|--info|cli )/u,
  ],
  ["mount", /^$/u],
  ["date", /^(?:\+.*|-u.*|-d.*|)$/u],
  ["hostname", /^(?:-\w+)?$/u],
  ["ip", /^(?:-\S+ )*(?:a|addr|address|r|route|link|neigh)(?: (?:show|list|get).*)?$/u],
  ["dmesg", /^(?!.*(?:-c|-C|--clear)\b)/u],
  ["journalctl", /^(?!.*--(?:vacuum|rotate|flush))/u],
  ["redis-cli", /^(?:-\S+ \S+ )*(?:info|ping|dbsize|get|keys|ttl|type)\b/iu],
]);

const soLeLa = ({ programa, args, ficheiros, linha }: Corrida): boolean => {
  if (
    ficheiros.some(
      ({ escreve, alvo }) => escreve && !/^\/dev\/(?:null|stderr|stdout)$/u.test(alvo.texto),
    )
  ) {
    return false;
  }
  // They run the command after them, which is read on its own.
  if (/^(?:sudo|env|timeout|nice|nohup|time|bash|sh|:)$/u.test(programa)) {
    return !/^(?:bash|sh)$/u.test(programa) || args.some(({ texto }) => /^-\w*c$/u.test(texto));
  }
  const texto = args.map(({ texto: um }) => um).join(" ");
  const se = SE_FOR.get(programa);
  if (se !== undefined) return se.test(texto);
  if (!SO_LEEM.has(programa)) return false;
  if (programa === "sed") return !/(?:^|\s)-\w*i|--in-place|\bw\s+\//u.test(texto);
  if (programa === "find") return !/-(?:delete|exec|execdir|ok|okdir|fprint\w*)\b/u.test(texto);
  if (programa === "awk") return !/system|getline|>/u.test(linha);
  if (programa === "sort") return !/(?:^|\s)(?:-o|--output)/u.test(texto);
  return true;
};

const lerLa = (texto: string) => lerComando(texto, { pasta: null, shell: "bash" });

/** What this `ssh` hands the other machine to run; `cego`: something there cannot be read. */
const paraLa = ({ programa, args, entradas }: Corrida) => {
  if (!/^(?:ssh|plink|mosh|autossh)$/u.test(programa)) return null;
  let indice = 0;
  let semComando = false;
  let cego = false;
  for (; indice < args.length && args[indice]!.texto.startsWith("-"); indice += 1) {
    const { texto } = args[indice]!;
    if (/^-(?:V|G|Q)$/u.test(texto)) return null;
    if (/^-\w*N/u.test(texto)) semComando = true;
    cego ||= /ProxyCommand|LocalCommand|RemoteCommand/iu.test(
      `${texto} ${args[indice + 1]?.texto ?? ""}`,
    );
    if (COM_VALOR.test(texto)) indice += 1;
  }
  const maquina = args[indice]?.texto ?? "";
  if (!cego && (semComando || /^git@(?:github|gitlab|bitbucket)\./u.test(maquina))) return null;
  if (args[indice + 1]?.texto === "--") indice += 1;
  const comando = args.slice(indice + 1);
  const textos =
    comando.length > 0 ? [comando.map(({ texto }) => texto).join(" "), ...entradas] : entradas;
  // A session with nobody typing, or typed into by something else.
  return { textos, cego: cego || textos.length === 0 || comando.some(({ parte }) => parte) };
};

const DO_DOCKER = /^--(?:host|context|config|log-level)$/u;
const DO_COMPOSE =
  /^--(?:file|project-name|project-directory|profile|env-file|parallel|ansi|progress)$/u;
const DO_EXEC = /^--(?:env|user|workdir|detach-keys|env-file|index)$/u;
const DO_RUN =
  /^--(?:env|user|workdir|env-file|env-from-file|volume|publish|name|entrypoint|label|pull|cap-add|cap-drop)$/u;
/** Of `docker run --help`: a plain `run` names an image after many more of these. */
const DA_IMAGEM =
  /^--(?:add-host|annotation|attach|blkio-weight|blkio-weight-device|cap-add|cap-drop|cgroup-parent|cgroupns|cidfile|cpu-count|cpu-percent|cpu-period|cpu-quota|cpu-rt-period|cpu-rt-runtime|cpu-shares|cpus|cpuset-cpus|cpuset-mems|detach-keys|device|device-cgroup-rule|device-read-bps|device-read-iops|device-write-bps|device-write-iops|dns|dns-opt|dns-option|dns-search|domainname|entrypoint|env|env-file|expose|gpus|group-add|health-cmd|health-interval|health-retries|health-start-interval|health-start-period|health-timeout|hostname|io-maxbandwidth|io-maxiops|ip|ip6|ipc|isolation|kernel-memory|label|label-file|link|link-local-ip|log-driver|log-opt|mac-address|memory|memory-reservation|memory-swap|memory-swappiness|mount|name|net|net-alias|network|network-alias|oom-score-adj|pid|pids-limit|platform|publish|pull|restart|runtime|security-opt|shm-size|stop-signal|stop-timeout|storage-opt|sysctl|tmpfs|ulimit|user|userns|uts|volume|volume-driver|volumes-from|workdir)$/u;

/** One word the way Bash writes it, so it is read back as that one word. */
const escrita = (texto: string) =>
  /^[\w@%+=:,./-]+$/u.test(texto) ? texto : `'${texto.replaceAll("'", "'\\''")}'`;

/** The words as one command, with what it is fed: `psql < dump.sql`, `sh <<EOF`. */
const oQueLaCorre = (
  comando: ReadonlyArray<string>,
  { entradas, ficheiros }: Corrida,
): string | null =>
  comando.length === 0
    ? null
    : [
        ...comando.map(escrita),
        ...entradas.map((entrada) => `<<<${escrita(entrada)}`),
        ...ficheiros.filter((um) => !um.escreve).map(({ alvo: um }) => `< ${escrita(um.texto)}`),
      ].join(" ");

/** What `docker`, `podman` or `kubectl` hands a container to run: `exec`, `run`, `compose run`. */
const noContentor = (corrida: Corrida): string | null => {
  const { programa, args } = corrida;
  if (programa === "kubectl") {
    const fim = args.findIndex(({ texto }) => texto === "--");
    if (fim === -1 || !args.slice(0, fim).some(({ texto }) => texto === "exec")) return null;
    return oQueLaCorre(
      args.slice(fim + 1).map(({ texto }) => texto),
      corrida,
    );
  }
  if (!/^(?:docker|podman|docker-compose)$/u.test(programa)) return null;
  let compose = programa === "docker-compose";
  let indice = compose
    ? depoisDasOpcoes(args, 0, "fp", DO_COMPOSE)
    : depoisDasOpcoes(args, 0, "Hcl", DO_DOCKER);
  if (!compose && args[indice]?.texto === "compose") {
    compose = true;
    indice = depoisDasOpcoes(args, indice + 1, "fp", DO_COMPOSE);
  } else if (!compose && args[indice]?.texto === "container") indice += 1;
  const verbo = args[indice]?.texto;
  if (verbo !== "exec" && verbo !== "run") return null;
  const alvo =
    verbo === "exec"
      ? depoisDasOpcoes(args, indice + 1, "euw", DO_EXEC)
      : compose
        ? depoisDasOpcoes(args, indice + 1, "euwvpl", DO_RUN)
        : depoisDasOpcoes(args, indice + 1, "acehlmpuvw", DA_IMAGEM);
  const entrypoint = args
    .slice(indice + 1, alvo)
    .map(({ texto }, onde, opcoes) =>
      texto === "--entrypoint" ? opcoes[onde + 1]?.texto : /^--entrypoint=(.*)$/u.exec(texto)?.[1],
    )
    .find((um) => um !== undefined);
  const comando = [
    ...(entrypoint !== undefined
      ? [entrypoint]
      : // This image is the program.
        verbo === "run" && /(?:^|\/)stripe-cli(?:[:@]|$)/u.test(args[alvo]?.texto ?? "")
        ? ["stripe"]
        : []),
    ...args.slice(args[alvo + 1]?.texto === "--" ? alvo + 2 : alvo + 1).map(({ texto }) => texto),
  ];
  return oQueLaCorre(comando, corrida);
};

const textosLaFora = (corrida: Corrida): ReadonlyArray<string> => {
  const la = paraLa(corrida);
  if (la !== null) return la.textos;
  const dentro = noContentor(corrida);
  return dentro === null ? [] : [dentro];
};

/** What Laravel Sail runs in the container of the project by that same name. */
const NO_SAIL = /^(?:php|composer|node|npm|npx|pnpm|pnpx|yarn|bun|bunx|bin|deno)$/u;

const noSail = (corrida: Corrida): string | null => {
  const palavras = [corrida.programa, ...corrida.args.map(({ texto }) => texto)];
  const [sail = "", verbo = "", ...resto] = /^(?:ba|z|da)?sh$/u.test(corrida.programa)
    ? palavras.slice(1)
    : palavras;
  if (!/(?:^|[\\/])sail$/u.test(sail)) return null;
  if (NO_SAIL.test(verbo)) return oQueLaCorre([verbo, ...resto], corrida);
  if (/^(?:artisan|art|a)$/u.test(verbo)) return oQueLaCorre(["php", "artisan", ...resto], corrida);
  // The rest it hands to Docker Compose as it is.
  if (/^(?:exec|run)$/u.test(verbo)) {
    return oQueLaCorre(["docker", "compose", verbo, ...resto], corrida);
  }
  return verbo === "tinker" ? "php artisan tinker" : null;
};

/**
 * What a command has run elsewhere, to be followed. A container usually runs the files of the
 * project (`doProjeto`); another machine has its own.
 */
export const corridoLaFora = (
  corrida: Corrida,
): { readonly textos: ReadonlyArray<string>; readonly doProjeto: boolean } => {
  const doSail = noSail(corrida);
  return {
    textos: doSail === null ? textosLaFora(corrida) : [doSail],
    doProjeto: paraLa(corrida) === null,
  };
};

/** Nobody chains this many; reading on would hold the server, which has one thread. */
const MAX_TEXTOS = 40;

/**
 * Everything `ver` finds in what runs on another machine or in a container, through one `ssh` or
 * `docker exec` after another. All of it, so that one finding never hides a worse one. `lidos` is
 * shared by all the programs of a command, so each text is read once. Past the limit, `demais` too.
 */
export const achaLaFora = <A>(
  corrida: Corrida,
  ver: (la: Corrida) => A | null,
  demais: A,
  lidos: Map<string, ReadonlySet<A>>,
): ReadonlySet<A> => {
  const achados = new Set<A>();
  for (const texto of textosLaFora(corrida)) {
    let deste = lidos.get(texto);
    if (deste === undefined) {
      if (lidos.size >= MAX_TEXTOS) return achados.add(demais);
      const novos = new Set<A>();
      lidos.set(texto, novos);
      for (const la of lerLa(texto).corridas) {
        const um = ver(la);
        if (um !== null) novos.add(um);
        for (const outro of achaLaFora(la, ver, demais, lidos)) novos.add(outro);
      }
      deste = novos;
    }
    for (const um of deste) achados.add(um);
  }
  return achados;
};

/** Whether this `ssh`, or `wp @site`, changes something there, or cannot be read. */
export const mudaNoServidor = (corrida: Corrida): boolean => {
  const { programa, args } = corrida;
  if (programa === "wp" && args.some(({ texto }) => /^(?:@\w|--ssh(?:=|$))/u.test(texto))) {
    const la = args.map(({ texto }) => texto).filter((texto) => !/^(?:@|--ssh)/u.test(texto));
    return !args.some(({ texto }) => texto === "--help") && !SE_FOR.get("wp")!.test(la.join(" "));
  }
  const la = paraLa(corrida);
  if (la === null) return false;
  return (
    la.cego ||
    la.textos.some((texto) => {
      const { corridas, opacos } = lerLa(texto);
      return corridas.length === 0 || opacos.length > 0 || !corridas.every(soLeLa);
    })
  );
};
