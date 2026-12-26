import "./i18n/initializeI18n";
import { officePreviewKind } from "@t3tools/shared/filePreview";
import { jocaDocumentPreviewRequest, jocaPreviewKind } from "@t3tools/shared/jocaConteudo";
import { T } from "gt-react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "./index.css";
import "./joca/design";
import "./joca/i18n";
import { BinaryFilePreview } from "./components/files/BinaryFilePreview";
import { OfficeFilePreview } from "./components/files/OfficeFilePreview";
import { SharedTooltipProvider } from "./components/ui/shared-tooltip";
import { I18nProvider } from "./i18n/I18nProvider";
import { startI18n, whenLocaleReady } from "./i18n/runtime";
import { refreshTheme } from "./hooks/useTheme";

const request = jocaDocumentPreviewRequest(new URL(location.href));
if (request) document.title = request.name;
const root = document.getElementById("t3-epub-preview");
if (root) {
  refreshTheme();
  startI18n();
  void whenLocaleReady().then(() =>
    createRoot(root).render(
      <I18nProvider>
        <SharedTooltipProvider>
          {request && jocaPreviewKind(request) === "archive" ? (
            <BinaryFilePreview src={request.src} name={request.name} kind="archive" />
          ) : request ? (
            // Links made for e-books name no type.
            <OfficeFilePreview
              src={request.src}
              name={request.name}
              kind={officePreviewKind(request) ?? "epub"}
            />
          ) : (
            <p className="p-4 text-sm">
              <T>The file is unavailable.</T>
            </p>
          )}
        </SharedTooltipProvider>
      </I18nProvider>,
    ),
  );
}
