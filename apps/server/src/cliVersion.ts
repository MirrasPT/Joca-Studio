// A static JSON import: rolldown drops the manifest's named exports from the shared chunk when
// binMain reads `.default` off a dynamic `import("../package.json")`, breaking the whole bundle.
import packageJson from "../package.json" with { type: "json" };

/**
 * The installed app runs the CLI with its own Electron as Node, and links it as `joca-studio`.
 * A server built from source runs on plain Node and is called `t3`.
 */
export const commandName = (versions: Partial<NodeJS.ProcessVersions>) =>
  versions.electron === undefined ? "t3" : "joca-studio";

/** Prints what Effect's `Command.run` prints for `--version`, without loading Effect's CLI. */
export function printCliVersion(): void {
  const { NO_COLOR, FORCE_COLOR, TERM } = process.env;
  const color =
    TERM !== "dumb" &&
    !NO_COLOR &&
    ((!!FORCE_COLOR && FORCE_COLOR !== "0" && FORCE_COLOR.toLowerCase() !== "false") ||
      process.stdout.isTTY === true);
  const { version } = packageJson;
  const name = commandName(process.versions);
  process.stdout.write(
    color
      ? `\x1b[1m${name}\x1b[0m \x1b[2mv\x1b[0m\x1b[1m${version}\x1b[0m\n`
      : `${name} v${version}\n`,
  );
}
