import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vite-plus/test";

type ShouldStartLoad = (request: { url: string; isTopFrame?: boolean }) => boolean;

interface WebViewProps {
  readonly source: { readonly uri: string };
  readonly javaScriptEnabled?: boolean;
  readonly onShouldStartLoadWithRequest: ShouldStartLoad;
}

const webView = vi.hoisted(() => ({ props: null as WebViewProps | null }));
const openURL = vi.hoisted(() => vi.fn(async () => {}));

vi.mock("react-native", () => {
  const Slot = (props: { readonly children?: ReactNode }) => <div>{props.children}</div>;
  return {
    View: Slot,
    Text: Slot,
    Platform: { OS: "android" },
    Linking: { openURL },
  };
});
vi.mock("react-native-webview", () => ({
  WebView: (props: WebViewProps) => {
    webView.props = props;
    return null;
  },
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaView: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
}));
vi.mock("../../components/ui/LoadingStrip", () => ({ LoadingStrip: () => null }));
vi.mock("../../components/ui/ControlPill", () => ({ ControlPill: () => null }));
vi.mock("../../components/PdfPreview", () => ({ PdfPreview: () => null }));
vi.mock("../../components/ui/useBarInset", () => ({ useContentTopInset: () => 0 }));
vi.mock("../../lib/backHandler", () => ({ useHardwareBack: () => {} }));
vi.mock("../../lib/attachmentDownload", () => ({ downloadAttachmentForPreview: vi.fn() }));
vi.mock("./FilePreviewFeedback", () => ({ FilePreviewLoading: () => null }));

import { WorkspaceFileWebPreview } from "./WorkspaceFileWebPreview";

it("shows the page still, without its scripts and without leaving the file", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  onTestFinished(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });
  const documentUri = "http://192.0.2.10:3773/api/assets/abc/report.html?token=t";
  act(() => root.render(<WorkspaceFileWebPreview uri={documentUri} />));
  const {
    onShouldStartLoadWithRequest: shouldStartLoad,
    source,
    javaScriptEnabled,
  } = webView.props!;

  expect(source.uri).toBe(documentUri);
  expect(javaScriptEnabled).toBe(false);
  expect(shouldStartLoad({ url: source.uri, isTopFrame: true })).toBe(true);
  expect(shouldStartLoad({ url: `${source.uri}#bottom`, isTopFrame: true })).toBe(true);

  for (const url of [
    "https://example.com/",
    "https://example.com/report.pdf",
    "mailto:someone@example.com",
    "http://192.0.2.10:3773/api/assets/abc/other.html?token=t",
    "http://192.0.2.10:3773/api/assets/abc/report.html?",
  ]) {
    expect(shouldStartLoad({ url, isTopFrame: true }), url).toBe(false);
  }
  await act(async () => {});
  expect(openURL).not.toHaveBeenCalled();
});
