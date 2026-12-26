// oxlint-disable effecttsgo/node-builtin-import -- runs as a plain script, so only Node built-ins.
// The provider SDKs whose licenses do not let us ship them. The app downloads exactly what
// pnpm-lock.yaml pins, so this turns those lines into the list it carries.
//
// After changing one of these versions, run `node scripts/lib/provider-sdk-pins.ts`.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const REPO_ROOT = NodePath.join(import.meta.dirname, "../..");
export const PROVIDER_SDK_PINS_PATH = NodePath.join(
  REPO_ROOT,
  "packages/provider-core/src/server/providerSdkPins.json",
);

/** The app's name for each SDK, and its npm package. */
export const PROVIDER_SDK_PACKAGES = {
  claude: "@anthropic-ai/claude-agent-sdk",
  cursor: "@cursor/sdk",
} as const;

interface PinnedPackage {
  readonly name: string;
  readonly url: string;
  readonly integrity: string;
}

/** Whether `id` is one of those SDKs, a file inside it or one of its platform packages. */
export function isProviderSdkPackage(id: string): boolean {
  return Object.values(PROVIDER_SDK_PACKAGES).some(
    (name) => id === name || id.startsWith(`${name}/`) || id.startsWith(`${name}-`),
  );
}

export function providerSdkPins(lockfile: string) {
  const locked = [
    ...lockfile
      .replaceAll("\r\n", "\n")
      .matchAll(/^ {2}'(@[^'@]+)@([^'()]+)':\n {4}resolution: \{integrity: (sha512-[\w+/=]+)\}$/gm),
  ].map(([, name = "", version = "", integrity = ""]) => ({ name, version, integrity }));
  const pin = ({ name, version, integrity }: (typeof locked)[number]): PinnedPackage => ({
    name,
    url: `https://registry.npmjs.org/${name}/-/${name.split("/")[1]}-${version}.tgz`,
    integrity,
  });
  return Object.fromEntries(
    Object.entries(PROVIDER_SDK_PACKAGES).map(([sdk, name]) => {
      const [main, ...others] = locked.filter((entry) => entry.name === name);
      if (main === undefined || others.length > 0) {
        throw new Error(`pnpm-lock.yaml must pin exactly one ${name} with a sha512.`);
      }
      const platforms = locked.filter((entry) => entry.name.startsWith(`${name}-`));
      if (platforms.some((entry) => entry.version !== main.version)) {
        throw new Error(`pnpm-lock.yaml pins ${name} platform packages at another version.`);
      }
      return [
        sdk,
        {
          version: main.version,
          package: pin(main),
          platforms: Object.fromEntries(
            platforms.map((entry) => [entry.name.slice(name.length + 1), pin(entry)]),
          ),
        },
      ];
    }),
  );
}

export const renderProviderSdkPins = () =>
  `${JSON.stringify(
    providerSdkPins(NodeFS.readFileSync(NodePath.join(REPO_ROOT, "pnpm-lock.yaml"), "utf8")),
    null,
    2,
  )}\n`;

if (import.meta.main) NodeFS.writeFileSync(PROVIDER_SDK_PINS_PATH, renderProviderSdkPins());
