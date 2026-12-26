import { type Corrida, OPCAO_COM_VALOR } from "./ler.ts";

const EXECUTAM =
  /^(?:run|run-script|exec|dlx|x|add|install|i|remove|rm|uninstall|why|view|info|show|search|help|config|test|link|init|create|pack|ls|list|outdated|update|up|audit|version)$/u;

/** The last of `--x` and `--no-x` wins, and `--x=false` is a no. */
export const temOpcao = (args: ReadonlyArray<string>, nome: string): boolean => {
  let tem = false;
  for (const arg of args) {
    if (arg === `--${nome}`) tem = true;
    else if (arg === `--no-${nome}` || /^(?:false|0|no)$/u.test(arg.split(`--${nome}=`)[1] ?? "")) {
      tem = false;
    } else if (arg.startsWith(`--${nome}=`)) tem = true;
  }
  return tem;
};

/** The words that are not options, nor the value of one that takes it. */
export const soltas = (args: ReadonlyArray<string>) =>
  args.filter(
    (arg, indice) => !arg.startsWith("-") && !OPCAO_COM_VALOR.test(args[indice - 1] ?? ""),
  );

/** `deploy`, `deploy:prod`, `release-it`: a script or a task somebody named for what it does. */
const NOME_QUE_PUBLICA = /(?:^|[:_./-])(?:deploy|release|publish)/iu;
/** The usual names of the `fastlane` lanes that send an app to a store or to testers. */
const LANE_QUE_ENVIA = /^(?:beta|alpha|internal|app_?store|play_?store|production)$/iu;

/** What these programs do without changing anything online; whatever else they do asks. */
const SO_LEEM: ReadonlyMap<string, RegExp> = new Map([
  [
    "vercel",
    /^(?:build|dev|develop|env (?:ls|list|pull|run)|inspect|list|ls|link|login|logout|logs|log|whoami|help|pull|init|(?:domains|dns|alias|certs|project|projects|teams|target|integration|cache|blob) (?:ls|list|inspect|verify)|switch|telemetry|curl|httpstat|open|metrics|usage)\b/u,
  ],
  [
    "wrangler",
    /^(?:dev|tail|types|init|login|logout|whoami|docs|telemetry|check|complete|(?:pages )?(?:dev|download|deployment (?:list|tail)|project list|functions build)|\S+(?: \S+){0,2} (?:list|get|info|view|status)|deployments|versions (?:list|view)|d1 (?:migrations list|time-travel info|insights|export)|kv key (?:get|list))\b/u,
  ],
  [
    "netlify",
    /^(?:build|dev|dev:\S+|init|link|unlink|login|logout|status(?::\S+)?|switch|open(?::\S+)?|watch|recipes(?::\S+)?|help|clone|logs(?::\S+)?|\S+:(?:list|get|build|create|serve|invoke)|(?:sites|functions|env|blobs|api) (?:list|get|build|create|serve|invoke))(?:\s|$)/u,
  ],
  [
    "firebase",
    /^(?:serve|emulators:(?:start|exec|export)|login(?::\S+)?|logout|init|use|open|help|target|\S+:(?:list|get|log|sdkconfig|export|describe)|(?:functions:(?:log|list|shell)|firestore:indexes|database:(?:get|profile)|setup:\S+|apps:sdkconfig|experiments:\S+))(?:\s|$)/u,
  ],
  [
    "shopify",
    /^(?:version|help|search|commands|docs|auth|whoami|config|(?:theme|app|hydrogen) (?:dev|check|init|list|info|language-server|package|pull|share|console|profile|open|metafields|build|generate|env|function|logs|config|validate|preview|link|login|logout|codegen|setup|shortcut|debug|version|versions|init-extension)\b)/u,
  ],
  [
    "gh",
    /^(?:$|help|version|status|search|browse|completion|(?:auth) (?:status|token|login|logout|refresh|setup-git|switch)|repo (?:view|list|clone|set-default|fork|gitignore|license|autolink list|deploy-key list)|(?:issue|pr|release|run|workflow|gist|label|secret|variable|cache|ruleset|project|org|codespace|extension|ssh-key|gpg-key|alias|config|stack|attestation|skill) (?:list|view|status|diff|checks|checkout|download|watch|get|check|search|verify|item-list|field-list|logs|ssh|code|clone)|config set|pr checkout|issue develop|api|agent-task (?:list|view))\b/u,
  ],
]);

/** Another command answers for these: the GitHub rule, or what an assistant sends and deletes. */
const DO_GH_JA_LIDOS =
  /^(?:(?:issue|pr) (?:create|comment|edit|close|reopen|merge|review|ready|lock|unlock|pin|unpin|transfer|delete|update-branch)|(?:repo|release) \S+|gist (?:create|edit|delete)|(?:secret|variable|run|label|cache) delete|stack \S+|workflow run|alias set)\b/u;

/** Forge, Vercel, Netlify, Render, Railway…: an address that puts the site online when it is called. */
const AVISO_DE_DEPLOY =
  /\/deploy(?:ments?|s|-hooks?)?(?:[/?]|$)|api\.vercel\.com\/v1\/integrations\/deploy|api\.netlify\.com\/build_hooks|ploi\.io\/webhooks/iu;
/** Address by address: one expression for all of a long text starts over at each `http`. */
const avisaDeDeploy = (texto: string): boolean =>
  (texto.match(/https?:\/\/[^\s"']*/giu) ?? []).some(
    (endereco) =>
      AVISO_DE_DEPLOY.test(endereco) || (/webhook/iu.test(endereco) && /deploy/iu.test(endereco)),
  );

const SERVIDOR = /^(?:[\w.-]+@)?[\w.-]{2,}:/u;

/** Which project `vercel` puts online: its folder, and whatever the command says to use instead. */
export const projetoDaAntevisao = ({ args: palavras, pastas }: Corrida): string | null => {
  const [pasta] = pastas;
  if (typeof pasta !== "string" || palavras.some(({ dinamica }) => dinamica)) return null;
  const args = palavras.map(({ texto }) => texto);
  const outro = args.flatMap((arg, indice) =>
    /^(?:--cwd|--project|--scope|--team|--local-config|-S|-T|-A)$/u.test(arg)
      ? [args[indice + 1] ?? ""]
      : (/^--(?:cwd|project|scope|team|local-config)=(.*)$/u.exec(arg)?.[1] ?? []),
  );
  return [pasta, ...outro, ...soltas(args).filter((arg) => /[\\/]/u.test(arg))].join(" ");
};

/** The first time each project is put online only to be looked at, an assistant asks; then it does. */
export const eAntevisao = ({ programa, args: palavras }: Corrida): boolean => {
  const args = palavras.map(({ texto }) => texto);
  if (programa !== "vercel" && programa !== "vc") return false;
  if (args.some((arg) => /^--prod(?:uction)?$|^--target(?:=|$)/u.test(arg))) return false;
  if (args.some((arg) => /^(?:--help|-h|--version|-v)$/u.test(arg))) return false;
  const [primeira] = soltas(args);
  return primeira === undefined || primeira === "deploy" || /^\.{0,2}[\\/]|^\.$/u.test(primeira);
};

/**
 * Whether a program publishes. `sempre`: the owner's rule, in every chat. `assistente`: it also puts
 * something online, and only an assistant asks about it.
 */
export const publicacao = (corrida: Corrida): "sempre" | "assistente" | null => {
  const args = corrida.args.map(({ texto }) => texto);
  if (temOpcao(args, "dry-run") || args.includes("--help") || args.includes("-h")) return null;
  const programa =
    corrida.programa === "vc"
      ? "vercel"
      : corrida.programa === "netlify-cli" || corrida.programa === "ntl"
        ? "netlify"
        : corrida.programa;
  const palavras = soltas(args);
  const [primeira = "", segunda = "", terceira] = palavras;
  const desconhecida = () => {
    const leem = SO_LEEM.get(programa);
    return args.length === 0 ||
      args.includes("--version") ||
      leem?.test(palavras.join(" ")) === true
      ? null
      : "assistente";
  };
  switch (programa) {
    case "npm":
    case "pnpm":
    case "yarn":
    case "bun":
    case "lerna":
    case "changeset": {
      if (/^(?:run|run-script)$/u.test(primeira) && NOME_QUE_PUBLICA.test(segunda)) {
        return "assistente";
      }
      if (primeira === "unpublish" || primeira === "deprecate") return "assistente";
      // Who owns the public package, who sees it and which version everyone gets.
      const [verbo = "", quem = ""] = primeira === "npm" ? palavras.slice(1) : palavras;
      if (
        /^(?:dist-tags?|tag|owner|author|access|org|team|token|trust)$/u.test(verbo) &&
        quem !== "" &&
        !/^(?:ls|list|get|info)$/u.test(quem)
      ) {
        return "assistente";
      }
      const onde = palavras.indexOf("publish");
      if (onde !== -1 && !palavras.slice(0, onde).some((palavra) => EXECUTAM.test(palavra))) {
        return "sempre";
      }
      // `yarn deploy` runs the script; `npm deploy` is nothing.
      return programa !== "npm" && NOME_QUE_PUBLICA.test(primeira) ? "assistente" : null;
    }
    case "composer":
      return NOME_QUE_PUBLICA.test(/^run(?:-script)?$/u.test(primeira) ? segunda : primeira)
        ? "assistente"
        : null;
    case "php":
      // `vendor:publish` copies files inside the project.
      return /(?:^|[\\/])(?:artisan|dep(?:\.phar)?)$/u.test(primeira) &&
        NOME_QUE_PUBLICA.test(segunda) &&
        !/:publish$/u.test(segunda)
        ? "assistente"
        : null;
    case "make":
    case "just":
    case "task":
    case "rake":
    case "turbo":
    case "nx":
    case "envoy":
    case "dep":
    case "cap":
    case "gulp":
    case "grunt":
    case "fastlane":
    case "ant":
    case "gradlew":
    case "gradle":
    case "mvn":
      return palavras.some((palavra) => NOME_QUE_PUBLICA.test(palavra)) ||
        (programa === "fastlane" &&
          (/upload|deliver|pilot|supply|testflight/iu.test(args.join(" ")) ||
            palavras.some((palavra) => LANE_QUE_ENVIA.test(palavra))))
        ? "assistente"
        : null;
    case "bash":
    case "sh":
    case "zsh":
    case "powershell":
    case "pwsh":
      return !args.some((arg) => /^-(?:[a-z]*c|command|e\w*)$/iu.test(arg)) &&
        palavras.some((palavra) =>
          /(?:^|[\\/_-])(?:deploy|release|publish)[\w.-]*\.(?:sh|ps1)$/iu.test(palavra),
        )
        ? "assistente"
        : null;
    case "vercel":
      if (
        args.some((arg) => /^--prod(?:uction)?$|^--target=prod/u.test(arg)) ||
        args[args.indexOf("--target") + 1] === "production" ||
        /^(?:promote|rollback)$/u.test(primeira)
      ) {
        return "sempre";
      }
      return eAntevisao(corrida) ? "assistente" : desconhecida();
    case "wrangler":
      if (/^(?:deploy|publish)$/u.test(primeira === "pages" ? segunda : primeira)) return "sempre";
      // With `--local` it only touches the database of this machine.
      if (primeira === "d1" && segunda === "execute") {
        if (temOpcao(args, "local") && !temOpcao(args, "remote")) return null;
      }
      return primeira === "versions" && segunda === "deploy" ? "sempre" : desconhecida();
    case "firebase":
      return /^(?:deploy|hosting:channel:deploy|hosting:clone)$/u.test(primeira)
        ? "sempre"
        : desconhecida();
    case "fly":
    case "flyctl":
      return primeira === "deploy" ? "sempre" : null;
    case "netlify":
      if (primeira === "deploy" && (args.includes("--prod") || args.includes("-p")))
        return "sempre";
      return desconhecida();
    case "gh":
      return DO_GH_JA_LIDOS.test(palavras.join(" ")) ? null : desconhecida();
    case "docker":
    case "podman":
      return primeira === "push" ||
        (/^(?:image|compose|manifest)$/u.test(primeira) &&
          (segunda === "push" || (primeira === "compose" && terceira === "push"))) ||
        (args.includes("--push") && args.includes("build"))
        ? "sempre"
        : null;
    case "docker-compose":
      return primeira === "push" ? "sempre" : null;
    case "git":
      return /^(?:-[cC] \S+ |--\S+ )*ftp (?:.* )?(?:push|init|catchup)\b/u.test(args.join(" "))
        ? "assistente"
        : null;
    case "git-ftp":
      return palavras.some((palavra) => /^(?:push|init|catchup)$/u.test(palavra))
        ? "assistente"
        : null;
    case "altool":
    case "itmstransporter":
      return args.some((arg) => /^--?(?:upload-(?:app|package)|upload|f)$/u.test(arg))
        ? "assistente"
        : null;
    case "flutter":
    case "dart":
      return primeira === "pub" && segunda === "publish" && !args.includes("-n")
        ? "assistente"
        : null;
    case "pod":
      return /^(?:trunk|repo)$/u.test(primeira) && segunda === "push" ? "assistente" : null;
    case "gem":
    case "nuget":
      return /^(?:push|yank|owner|delete)$/u.test(primeira) ? "assistente" : null;
    case "dotnet":
      return primeira === "nuget" && segunda === "push" ? "assistente" : null;
    case "cargo":
      return /^(?:publish|yank|owner)$/u.test(primeira) ? "assistente" : null;
    case "uv":
    case "poetry":
    case "hatch":
    case "vsce":
    case "ovsx":
    case "jsr":
    case "deno":
    case "expo":
      return primeira === "publish" ? "assistente" : null;
    case "twine":
      return primeira === "upload" ? "assistente" : null;
    case "eas":
      return /^(?:submit|update|deploy)$/u.test(primeira) ||
        args.some((arg) => arg.startsWith("--auto-submit"))
        ? "assistente"
        : null;
    case "semantic-release":
    case "release-it":
    case "gh-pages":
    case "standard-version":
      return "assistente";
    case "shopify":
      return /^(?:push|publish|deploy|release)$/u.test(segunda) ? "assistente" : desconhecida();
    case "supabase":
      return (primeira === "db" && segunda === "push") ||
        (primeira === "functions" && segunda === "deploy")
        ? "assistente"
        : null;
    case "convex":
    case "kamal":
    case "sst":
      return primeira === "deploy" ? "assistente" : null;
    case "prisma":
      return primeira === "migrate" && segunda === "deploy" ? "assistente" : null;
    case "kubectl":
      return /^(?:apply|create|replace|patch|set|scale|rollout|edit|run|expose)$/u.test(primeira) &&
        !(primeira === "rollout" && /^(?:status|history)$/u.test(segunda))
        ? "assistente"
        : null;
    case "helm":
      return /^(?:install|upgrade|rollback|push)$/u.test(primeira) ? "assistente" : null;
    case "terraform":
    case "tofu":
      return primeira === "apply" ? "assistente" : null;
    case "pulumi":
      return primeira === "up" || primeira === "update" ? "assistente" : null;
    case "ansible-playbook":
    case "ansible":
      return args.includes("--check") || args.includes("--syntax-check") ? null : "assistente";
    case "gcloud":
    case "az":
    case "sls":
    case "serverless":
    case "cdk":
      return args.slice(0, 5).includes("deploy") ? "assistente" : null;
    case "aws":
      return primeira === "s3" && /^s3:/u.test(args.findLast((arg) => !arg.startsWith("-")) ?? "")
        ? "assistente"
        : null;
    case "rsync":
    case "scp":
    case "pscp":
      // The last place is where it goes; `C:/x` is a disk, not a server.
      return SERVIDOR.test(args.findLast((arg) => !arg.startsWith("-")) ?? "")
        ? "assistente"
        : null;
    case "lftp":
    case "ftp":
    case "sftp":
    case "ncftp":
    case "ncftpput":
    case "wput":
    case "winscp": {
      // What it does is in a script, or typed into it: only a listing or a download is let be.
      const tudo = [...args, ...corrida.entradas].join("\n");
      return /\b(?:ls|cls|nlist|get|mget|mirror(?!\s+(?:-\w*R|.*--reverse)))\b/u.test(tudo) &&
        !/\b(?:put|mput|rm|mrm|rename|rmdir|mkdir|mv|chmod|reput|synchronize)\b|-\w*R\b|--reverse/u.test(
          tudo,
        )
        ? null
        : "assistente";
    }
    case "curl":
    case "wget":
    case "http":
    case "https":
    case "invoke-restmethod":
    case "invoke-webrequest":
    case "irm":
    case "iwr":
      return avisaDeDeploy(corrida.linha) ||
        args.some((arg) => /^(?:-[a-zA-Z]*T|--upload-file)(?:=|$)/u.test(arg)) ||
        (/\bs?ftps?:\/\//iu.test(corrida.linha) &&
          /\s(?:-Q|--quote|-X|--request|--ftp-create-dirs|-InFile)\b/u.test(corrida.linha))
        ? "assistente"
        : null;
    case "railway":
    case "surge":
    case "heroku":
      return /^(?:deploy|up|publish)$/u.test(primeira) ||
        (programa === "railway" && primeira === "redeploy") ||
        (programa === "surge" && primeira !== "list")
        ? "assistente"
        : null;
    default:
      return /^(?:deploy|release|publish)[\w.-]*$/u.test(programa) ? "assistente" : null;
  }
};
