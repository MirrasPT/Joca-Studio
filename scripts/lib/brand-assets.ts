// O ícone é o olho JOCA sobre #080808 (design system JOCA v1), igual nos três canais.
// Os ficheiros de `joca/marca/icones/` são cópias tal e qual do pacote da marca (ver o LEIA-ME.md em `joca/marca/`).
const ICONES = "joca/marca/icones";

export const BRAND_ASSET_PATHS = {
  developmentDesktopIconPng: `${ICONES}/joca-macos-1024.png`,
  developmentWindowsIconIco: `${ICONES}/joca-app.ico`,
  developmentWebFaviconIco: `${ICONES}/favicon.ico`,
  developmentWebFavicon16Png: `${ICONES}/joca-16.png`,
  developmentWebFavicon32Png: `${ICONES}/joca-32.png`,
  developmentWebAppleTouchIconPng: `${ICONES}/apple-touch-icon.png`,
  developmentWebIcon192Png: `${ICONES}/joca-192.png`,
  developmentWebIcon512Png: `${ICONES}/joca-512.png`,

  productionMacIconPng: `${ICONES}/joca-macos-1024.png`,
  productionLinuxIconPng: `${ICONES}/joca-1024.png`,
  productionWindowsIconIco: `${ICONES}/joca-app.ico`,
  productionWebFaviconIco: `${ICONES}/favicon.ico`,
  productionWebFavicon16Png: `${ICONES}/joca-16.png`,
  productionWebFavicon32Png: `${ICONES}/joca-32.png`,
  productionWebAppleTouchIconPng: `${ICONES}/apple-touch-icon.png`,
  productionWebIcon192Png: `${ICONES}/joca-192.png`,
  productionWebIcon512Png: `${ICONES}/joca-512.png`,

  nightlyMacIconPng: `${ICONES}/joca-macos-1024.png`,
  nightlyLinuxIconPng: `${ICONES}/joca-1024.png`,
  nightlyWindowsIconIco: `${ICONES}/joca-app.ico`,
  nightlyWebFaviconIco: `${ICONES}/favicon.ico`,
  nightlyWebFavicon16Png: `${ICONES}/joca-16.png`,
  nightlyWebFavicon32Png: `${ICONES}/joca-32.png`,
  nightlyWebAppleTouchIconPng: `${ICONES}/apple-touch-icon.png`,
  nightlyWebIcon192Png: `${ICONES}/joca-192.png`,
  nightlyWebIcon512Png: `${ICONES}/joca-512.png`,
} as const;

export type WebAssetBrand = "development" | "nightly" | "production";

export const WEB_ASSET_CHANNELS = ["latest", "nightly"] as const;

export type WebAssetChannel = (typeof WEB_ASSET_CHANNELS)[number];

export function resolveWebAssetBrandForChannel(channel: WebAssetChannel): WebAssetBrand {
  return channel === "nightly" ? "nightly" : "production";
}

export interface IconOverride {
  readonly sourceRelativePath: string;
  readonly targetRelativePath: string;
}

const WEB_ICON_TARGET_FILENAMES = {
  faviconIco: "favicon.ico",
  favicon16Png: "favicon-16x16.png",
  favicon32Png: "favicon-32x32.png",
  appleTouchIconPng: "apple-touch-icon.png",
  icon192Png: "icon-192x192.png",
  icon512Png: "icon-512x512.png",
} as const;

const WEB_ICON_SOURCE_PATHS_BY_BRAND = {
  development: {
    faviconIco: BRAND_ASSET_PATHS.developmentWebFaviconIco,
    favicon16Png: BRAND_ASSET_PATHS.developmentWebFavicon16Png,
    favicon32Png: BRAND_ASSET_PATHS.developmentWebFavicon32Png,
    appleTouchIconPng: BRAND_ASSET_PATHS.developmentWebAppleTouchIconPng,
    icon192Png: BRAND_ASSET_PATHS.developmentWebIcon192Png,
    icon512Png: BRAND_ASSET_PATHS.developmentWebIcon512Png,
  },
  nightly: {
    faviconIco: BRAND_ASSET_PATHS.nightlyWebFaviconIco,
    favicon16Png: BRAND_ASSET_PATHS.nightlyWebFavicon16Png,
    favicon32Png: BRAND_ASSET_PATHS.nightlyWebFavicon32Png,
    appleTouchIconPng: BRAND_ASSET_PATHS.nightlyWebAppleTouchIconPng,
    icon192Png: BRAND_ASSET_PATHS.nightlyWebIcon192Png,
    icon512Png: BRAND_ASSET_PATHS.nightlyWebIcon512Png,
  },
  production: {
    faviconIco: BRAND_ASSET_PATHS.productionWebFaviconIco,
    favicon16Png: BRAND_ASSET_PATHS.productionWebFavicon16Png,
    favicon32Png: BRAND_ASSET_PATHS.productionWebFavicon32Png,
    appleTouchIconPng: BRAND_ASSET_PATHS.productionWebAppleTouchIconPng,
    icon192Png: BRAND_ASSET_PATHS.productionWebIcon192Png,
    icon512Png: BRAND_ASSET_PATHS.productionWebIcon512Png,
  },
} as const satisfies Record<WebAssetBrand, Record<keyof typeof WEB_ICON_TARGET_FILENAMES, string>>;

export function resolveWebIconOverrides(
  brand: WebAssetBrand,
  targetDirectory: string,
): ReadonlyArray<IconOverride> {
  const sourcePaths = WEB_ICON_SOURCE_PATHS_BY_BRAND[brand];
  return [
    {
      sourceRelativePath: sourcePaths.faviconIco,
      targetRelativePath: `${targetDirectory}/${WEB_ICON_TARGET_FILENAMES.faviconIco}`,
    },
    {
      sourceRelativePath: sourcePaths.favicon16Png,
      targetRelativePath: `${targetDirectory}/${WEB_ICON_TARGET_FILENAMES.favicon16Png}`,
    },
    {
      sourceRelativePath: sourcePaths.favicon32Png,
      targetRelativePath: `${targetDirectory}/${WEB_ICON_TARGET_FILENAMES.favicon32Png}`,
    },
    {
      sourceRelativePath: sourcePaths.appleTouchIconPng,
      targetRelativePath: `${targetDirectory}/${WEB_ICON_TARGET_FILENAMES.appleTouchIconPng}`,
    },
    {
      sourceRelativePath: sourcePaths.icon192Png,
      targetRelativePath: `${targetDirectory}/${WEB_ICON_TARGET_FILENAMES.icon192Png}`,
    },
    {
      sourceRelativePath: sourcePaths.icon512Png,
      targetRelativePath: `${targetDirectory}/${WEB_ICON_TARGET_FILENAMES.icon512Png}`,
    },
  ];
}

export const DEVELOPMENT_ICON_OVERRIDES = resolveWebIconOverrides("development", "dist/client");

export const DEVELOPMENT_PUBLIC_ICON_OVERRIDES = resolveWebIconOverrides(
  "development",
  "apps/web/public",
);
