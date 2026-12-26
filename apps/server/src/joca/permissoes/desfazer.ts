/**
 * What a program deletes or undoes for good, besides the files `caminhos.ts` follows: work not
 * saved in Git, databases, containers, services, sites. Pure.
 */
import { type Corrida, depoisDasOpcoes } from "../comandos/ler.ts";
import { soltas } from "../comandos/publicar.ts";

const GIT_COM_VALOR = /^(?:-C|-c|--git-dir|--work-tree|--namespace|--config-env|--exec-path)$/u;

const doGit = (args: ReadonlyArray<string>): "files" | "github" | null => {
  const onde = args.findIndex(
    (arg, indice) => !arg.startsWith("-") && !GIT_COM_VALOR.test(args[indice - 1] ?? ""),
  );
  if (onde === -1) return null;
  const resto = args.slice(onde + 1);
  const soltos = resto.filter((arg) => !arg.startsWith("-"));
  const tem = (...opcoes: ReadonlyArray<string>) =>
    resto.some(
      (arg) =>
        opcoes.includes(arg) ||
        (/^-[a-zA-Z]{2,}$/u.test(arg) &&
          opcoes.some((opcao) => opcao.length === 2 && arg.includes(opcao[1]!))),
    );
  const sim = (desfaz: boolean) => (desfaz ? ("files" as const) : null);
  switch (args[onde]) {
    case "checkout": {
      if (tem("-f", "--force")) return "files";
      const caminhos = resto.indexOf("--");
      if (caminhos !== -1) return sim(caminhos < resto.length - 1);
      if (tem("-b", "-B", "--orphan", "-t", "--track", "-p", "--patch")) return null;
      // A second word is a path, and so is one that ends like a file.
      return sim(
        soltos.length > 1 ||
          resto.some((arg) => arg.startsWith("--pathspec-from-file")) ||
          /^\.{1,2}(?:[\\/]|$)|^:|\.[a-z][a-z\d]{0,4}$/iu.test(soltos[0] ?? ""),
      );
    }
    case "switch":
      return sim(tem("-f", "--force", "--discard-changes"));
    case "restore":
      return sim(!tem("-S", "--staged") || tem("-W", "--worktree"));
    case "reset":
      return sim(tem("--hard", "--merge"));
    case "stash":
      return sim(/^(?:drop|clear)$/u.test(soltos[0] ?? ""));
    case "worktree":
      return sim(soltos[0] === "remove" && tem("-f", "--force"));
    case "reflog":
      return sim(/^(?:expire|delete)$/u.test(soltos[0] ?? ""));
    case "update-ref":
      return sim(tem("-d", "--delete", "--stdin"));
    case "filter-branch":
    case "filter-repo":
      return "files";
    case "gc":
      return sim(resto.some((arg) => /^--prune=(?:now|all)$/u.test(arg)));
    case "rm":
      return sim(tem("-f", "--force") && !tem("--cached"));
    case "push":
      return tem("-f", "--force") || resto.some((arg) => arg === "--force" || /^\+\S/u.test(arg))
        ? "github"
        : null;
    default:
      return null;
  }
};

const APAGA_NA_NUVEM =
  /(?:^|[\s:-])(?:delete|destroy|remove|rm|rb|purge|drop|reset|uninstall|terminate|unset|flush)(?:$|[\s:-])/u;
const NUVEM =
  /^(?:vercel|vc|netlify|netlify-cli|ntl|wrangler|firebase|shopify|supabase|terraform|tofu|pulumi|kubectl|helm|aws|gcloud|gsutil|az|heroku|fly|flyctl|railway|sls|serverless|cdk|doctl|hcloud|eas|convex|ploi|forge)$/u;
const DE_BASE_DE_DADOS =
  /^(?:mysql|mariadb|psql|sqlite3|sqlcmd|mongo|mongosh|redis-cli|usql|clickhouse-client)$/u;
const SQL_QUE_APAGA =
  /\b(?:DROP\s+\w+|TRUNCATE\b|DELETE\s+FROM\b)|\bdropDatabase\s*\(|\.drop\s*\(|\bdelete(?:Many|One)\s*\(|\bflush(?:all|db)\b/iu;

const TAREFA_QUE_APAGA =
  /^(?:db:(?:wipe|drop|reset|rollback|purge|truncate\S*|schema:load|migrate:(?:reset|down|redo))|migrate:(?:fresh|reset|rollback|refresh)|model:prune|queue:(?:clear|flush)|telescope:clear)$/u;

/** AppleScript that empties the Trash, or deletes through an app. */
const APAGA_NO_MAC = /\bempty\b[\s\S]{0,30}\btrash\b|\bemptyTrash\b|\bdelete\b|\berase\b/iu;

/** `files`: work or data here. `github`: what others already have there. */
export const desfaz = ({ programa, args: palavras, ficheiros, entradas }: Corrida) => {
  const args = palavras.map(({ texto }) => texto);
  if (args.includes("--help") || args.includes("--dry-run")) return null;
  if (programa === "git") return doGit(args);
  // `wp @site post delete 1`: which site it is does not change what it does.
  const soltos = soltas(args).filter((arg) => programa !== "wp" || !arg.startsWith("@"));
  const texto = soltos.join(" ");
  const tudo = args.join(" ");
  const sim = (apaga: boolean) => (apaga ? ("files" as const) : null);
  if (NUVEM.test(programa)) {
    return sim(
      APAGA_NA_NUVEM.test(soltos.slice(0, 5).join(" ")) ||
        (programa === "aws" && /\s(?:delete|terminate|deregister|purge)-/u.test(` ${texto}`)),
    );
  }
  if (DE_BASE_DE_DADOS.test(programa)) {
    // A file of SQL can do anything to what is there.
    return sim(
      SQL_QUE_APAGA.test([tudo, ...entradas].join("\n")) ||
        ficheiros.some(({ escreve }) => !escreve) ||
        args.some((arg) => /^(?:-f|--file)/u.test(arg)),
    );
  }
  switch (programa) {
    case "apt":
    case "apt-get": {
      const verbo =
        args[depoisDasOpcoes(palavras, 0, "oct", /^--(?:option|config-file|target-release)$/u)];
      // With `-s` it only says what it would do. In `-tstable` that `s` is part of a value.
      return sim(
        /^(?:remove|purge|autoremove|autopurge)$/u.test(verbo ?? "") &&
          !args.some((arg) =>
            /^(?:-(?:(?![toc])[a-zA-Z])*s[a-zA-Z]*|--simulate|--just-print|--recon|--no-act)$/u.test(
              arg,
            ),
          ),
      );
    }
    // It takes away what others already install.
    case "npm":
    case "pnpm":
    case "yarn":
      return sim(soltos[0] === "unpublish");
    case "php":
      return sim(
        /(?:^|[\\/])artisan$/u.test(soltos[0] ?? "") && TAREFA_QUE_APAGA.test(soltos[1] ?? ""),
      );
    case "artisan":
    case "sail":
    case "rails":
    case "rake":
      return sim(soltos.some((palavra) => TAREFA_QUE_APAGA.test(palavra)));
    case "prisma":
      return sim(
        /^migrate reset/u.test(texto) ||
          args.some((arg) => /^--(?:force-reset|accept-data-loss)$/u.test(arg)),
      );
    case "drizzle-kit":
      return sim(soltos[0] === "drop" || args.includes("--force"));
    case "typeorm":
    case "sequelize":
    case "sequelize-cli":
    case "knex":
      return sim(/\b(?:drop|revert|rollback|undo)/u.test(texto));
    case "dropdb":
    case "mongorestore":
      return sim(programa === "dropdb" || args.includes("--drop"));
    case "pg_restore":
      return sim(args.some((arg) => /^(?:-c|--clean)$/u.test(arg)));
    case "mysqladmin":
      return sim(/\bdrop\b/u.test(texto));
    case "wp":
      return sim(
        /^(?:db (?:drop|reset|import|clean)|site (?:empty|delete)|(?:plugin|theme|user|post|comment|term|option|media|menu|widget) (?:delete|uninstall|reset)|search-replace|import)\b/u.test(
          texto,
        ) ||
          (/^db (?:query|cli)/u.test(texto) &&
            (SQL_QUE_APAGA.test([tudo, ...entradas].join("\n")) ||
              ficheiros.some(({ escreve }) => !escreve))),
      );
    case "docker":
    case "podman":
    case "docker-compose":
      return sim(
        (/\bdown\b/u.test(texto) && args.some((arg) => /^(?:-v|--volumes)$/u.test(arg))) ||
          /\bvolume (?:rm|remove|prune)\b|\bsystem prune\b/u.test(texto) ||
          (/^(?:compose )?rm\b/u.test(texto) &&
            args.some((arg) => /^-\w*v|^--volumes$/u.test(arg))),
      );
    case "robocopy":
      return sim(args.some((arg) => /^\/{1,2}(?:mir|purge|mov|move)$/iu.test(arg)));
    case "rsync":
      return sim(args.some((arg) => /^--del/u.test(arg)));
    case "rclone":
      return sim(/^(?:sync|delete|deletefile|purge|rmdirs?|move|moveto)\b/u.test(texto));
    case "reg":
      return sim(/^delete\b/iu.test(texto));
    case "crontab":
      return sim(args.includes("-r"));
    case "schtasks":
      return sim(args.some((arg) => /^\/{1,2}delete$/iu.test(arg)));
    case "sc":
      return sim(/^delete\b/iu.test(texto));
    // By name they also end what this agent did not start.
    case "taskkill":
      return sim(args.some((arg) => /^\/{1,2}(?:im|fi)$/iu.test(arg)));
    case "diskutil":
      return sim(
        /^(?:erase|reformat|partitiondisk|zerodisk|randomdisk|secureerase|splitpartition|mergepartitions|(?:apfs|ap|cs|corestorage|appleraid|ar) (?:delete|erase))/iu.test(
          texto,
        ),
      );
    case "simctl":
      return sim(
        soltos[0] === "erase" || (soltos[0] === "delete" && !/^delete unavailable$/u.test(texto)),
      );
    case "osascript":
      return sim(APAGA_NO_MAC.test([tudo, ...entradas].join("\n")));
    case "killall":
    case "pkill":
    case "diskpart":
    case "mkfs":
    case "wipefs":
    case "truncate":
    case "clear-recyclebin":
    case "format-volume":
    case "clear-disk":
    case "remove-itemproperty":
    case "unregister-scheduledtask":
    case "remove-service":
      return "files" as const;
    case "stop-process":
    case "spps":
      return sim(args.some((arg) => /^-(?:n|name|processname)$/iu.test(arg)));
    case "dd":
      return sim(args.some((arg) => /^of=\/dev\//u.test(arg)));
    default:
      return sim(/^mkfs\./u.test(programa));
  }
};

/** The same, inside text this does not read. */
export const DESFAZ_ESCONDIDO =
  /\bdropDatabase\s*\(|\bTRUNCATE\s+TABLE\b|\bDELETE\s+FROM\s|\bgit\s+(?:checkout\s+(?:-f|--)|restore\s|stash\s+(?:drop|clear))|\bshutil\.rmtree\b|\brmSync\s*\(|\brimraf\b|\bfs\.(?:rm|unlink|rmdir)\w*\s*\(|\bos\.(?:remove|unlink|rmdir)\s*\(/iu;
