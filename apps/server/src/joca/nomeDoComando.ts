import * as CliOutput from "effect/cli/CliOutput";

// The word alone: never inside a path (`~/.t3`), a file name or `T3CODE_HOME`.
const WORD = /(?<=^|[\s`'"([|]|\u001b\[[\d;]*m)t3(?=$|[\s`'")\]|.,:;]|\u001b)/gm;

/** Help, version and usage errors, written for the name the person types. */
export function commandFormatter(name: string): CliOutput.Formatter {
  const base = CliOutput.defaultFormatter();
  const named = (text: string) => (name === "t3" ? text : text.replace(WORD, name));
  return {
    formatHelpDoc: (doc) => named(base.formatHelpDoc(doc)),
    formatCliError: (error) => named(base.formatCliError(error)),
    formatError: (error) => named(base.formatError(error)),
    formatErrors: (errors) => named(base.formatErrors(errors)),
    formatVersion: (_, version) => base.formatVersion(name, version),
  };
}
