// Effect-free so the standalone service launcher can use it.

/** Windows system tools are run by absolute path, independent of PATH and the working directory. */
export const windowsSystem32Path = (env: NodeJS.ProcessEnv, executable: string) =>
  `${env.SystemRoot || env.SYSTEMROOT || env.windir || String.raw`C:\Windows`}\\System32\\${executable}`;

export const windowsPowerShellPath = (env: NodeJS.ProcessEnv) =>
  windowsSystem32Path(env, String.raw`WindowsPowerShell\v1.0\powershell.exe`);

const SEM_A_PASTA_ATUAL = "NoDefaultCurrentDirectoryInExePath";
const POSTA_PELA_APP = "joca-studio";
/**
 * Windows looks for `git`, `gh` or `node` in the current folder before `PATH`, and that folder is
 * often a project: a `git.exe` in it would run. Node asks its own process about this, so it is said
 * once, before the first program is started, and those pass it on.
 */
export const runProgramsOnlyFromPath = (env: NodeJS.ProcessEnv, platform: NodeJS.Platform) => {
  if (platform === "win32") env[SEM_A_PASTA_ATUAL] ??= POSTA_PELA_APP;
};
/** In the person's own terminal `build.bat` goes on working by its name. */
export const isRunOnlyFromPathOfApp = (name: string, value: string) =>
  value === POSTA_PELA_APP && name.toLowerCase() === SEM_A_PASTA_ATUAL.toLowerCase();
