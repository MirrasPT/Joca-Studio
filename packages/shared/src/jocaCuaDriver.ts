// Onde está o Cua Driver. O servidor usa-o para agir e a app de computador para o
// parar, mesmo com o servidor bloqueado.

/** Where the official installer puts the binary (install.ps1 / install.sh, v0.73.0). */
export const defaultDriverPath = (
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  home: string,
  join: (...parts: ReadonlyArray<string>) => string = (...parts) =>
    parts.join(platform === "win32" ? "\\" : "/"),
): string => {
  if (env.JOCA_CUA_DRIVER_PATH) return env.JOCA_CUA_DRIVER_PATH;
  if (platform === "win32") {
    const localAppData = env.LOCALAPPDATA ?? join(home, "AppData", "Local");
    return join(localAppData, "Programs", "Cua", "cua-driver", "bin", "cua-driver.exe");
  }
  return join(home, ".local", "bin", "cua-driver");
};
