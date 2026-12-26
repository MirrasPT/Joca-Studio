# Marca JOCA no Joca Studio (B3.13)

Cópias tal e qual do pacote da marca (pasta `assets/`, manual de 16 nov 2026). Não se editam aqui:
mudança na marca → copiar de novo.

- `icones/` ← `assets/icones/` (`joca.icns`, `joca-app.ico`, `favicon.ico`, `joca-favicon-pequeno.svg`, `png/*.png`).
- `icones/joca-macos-1024.png` = `icon_512x512@2x.png` tirado de `joca.icns` (`iconutil -c iconset`): é a
  exportação 1024 da grelha macOS (corpo 824, margem 100) que o pacote da marca já faz; não foi re-desenhada.
- Lockups «JOCA STUDIO» e PNG maskable para a web: `apps/web/public/joca/` (← `assets/svg/logotipo/`, `assets/icones/png/`).
- Ícones web do T3 (`apps/web/public/favicon*.ico|png`, `apple-touch-icon.png`, `icon-*.png`) substituídos
  pelos da marca; `apps/web/public/icon.svg` = `joca-favicon-pequeno.svg`.

Onde o build os vai buscar: `scripts/lib/brand-assets.ts`, `apps/desktop/src/app/DesktopAssets.ts`
(→ `apps/desktop/src/joca/marca.ts`, app em desenvolvimento), `apps/desktop/scripts/electron-launcher.mjs`
(Dock da app de desenvolvimento) e `scripts/build-desktop-artifact.ts` (`joca.icns` no `.app`).

A app móvel usa `apps/mobile/assets/joca-*.png`; o ícone do iOS (`joca-ios-icon-1024.png`) e as imagens de arranque
(`splash/welcome-*.png`) são o mesmo olho sobre fundo liso, sem transparência, feitos a partir de `joca-android-olho.png`.
