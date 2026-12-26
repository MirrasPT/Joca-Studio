import { type JocaPreviewResolveInput, JocaPreviewResolveError } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, onTestFinished, vi } from "vite-plus/test";

interface Answer {
  readonly relativeUrl: string;
  readonly revision: string;
  readonly [field: string]: unknown;
}
const app = vi.hoisted(() => ({
  capabilities: { jocaPreview: true } as Record<string, unknown>,
  focused: true,
  answer: null as unknown,
  asked: [] as unknown[],
  opened: [] as string[],
  /** The preview query being read, and what each path answers; unset paths get `answer`. */
  target: null as null | { input: { resourceRef: { path: string } } },
  files: new Map<string, unknown>(),
  questions: [] as Array<{ message?: string; onConfirm: () => void; onCancel?: () => void }>,
  webView: null as null | {
    source: { uri: string };
    onMessage?: (event: { nativeEvent: { data: string } }) => void;
  },
}));

vi.mock("react-native", () => {
  type Touch = (event: { readonly nativeEvent: unknown }) => void;
  const Slot = (props: {
    readonly children?: ReactNode;
    readonly onTouchStart?: Touch;
    readonly onTouchMove?: Touch;
    readonly onTouchEnd?: Touch;
    readonly onTouchCancel?: Touch;
  }) => (
    <div
      onTouchStart={props.onTouchStart}
      onTouchMove={props.onTouchMove}
      onTouchEnd={props.onTouchEnd}
      onTouchCancel={props.onTouchCancel}
    >
      {props.children}
    </div>
  );
  return {
    View: Slot,
    Platform: { OS: "ios" },
    Pressable: (props: {
      readonly children?: ReactNode;
      readonly accessibilityLabel?: string;
      readonly onPress?: () => void;
    }) => (
      <button aria-label={props.accessibilityLabel} onClick={props.onPress}>
        {props.children}
      </button>
    ),
  };
});
vi.mock("react-native-webview", async () => {
  const { useLayoutEffect } = await import("react");
  return {
    WebView: (props: NonNullable<typeof app.webView>) => {
      useLayoutEffect(() => {
        app.webView = props;
        return () => {
          app.webView = null;
        };
      });
      return null;
    },
  };
});
vi.mock("expo-file-system", () => ({ File: vi.fn() }));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => app.focused }));
vi.mock("../../components/PdfPreview", () => ({ PdfPreview: () => null }));
vi.mock("../../components/PierreEntryIcon", () => ({ PierreEntryIcon: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
}));
vi.mock("../../components/ui/Dialog", () => ({
  alert: vi.fn(),
  confirm: async (request: (typeof app.questions)[number]) => {
    app.questions.push(request);
  },
}));
vi.mock("../../features/files/FilePreviewFeedback", () => ({
  FilePreviewLoading: () => null,
  FilePreviewNotice: () => null,
}));
vi.mock("../../features/browser/useOpenLocalPreview", () => ({
  useOpenLocalPreview: () => (_source: unknown, url: string) => app.opened.push(url),
}));
vi.mock("../../features/threads/ThreadMarkdownVideo", async () => {
  const { createContext } = await import("react");
  return { ThreadMediaVisibleContext: createContext(false) };
});
vi.mock("../../features/threads/workspaceMutationIdContext", async () => {
  const { createContext } = await import("react");
  return { WorkspaceMutationIdContext: createContext(null) };
});
vi.mock("../../lib/markdownLinks", () => ({
  resolveMarkdownLinkPresentation: (href: string) => ({ kind: "file", path: href, href }),
}));
vi.mock("../../state/use-thread-selection", () => ({ useThreadSelection: () => ({}) }));
vi.mock("../../i18n/formattingLocale", () => ({ useFormattingLocale: () => "en" }));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenWebLink: vi.fn() }));
vi.mock("../../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../../state/assets", () => ({ useAssetUrlState: () => ({ _tag: "Loading" }) }));
vi.mock("../../state/entities", () => ({
  useEnvironmentServerConfig: () => ({ environment: { capabilities: app.capabilities } }),
}));
vi.mock("../../state/session", () => ({
  useEnvironmentScopeDenied: () => false,
  usePreparedConnection: () => ({ _tag: "Some", value: { httpBaseUrl: "http://192.0.2.10/" } }),
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => async (request: { readonly input: JocaPreviewResolveInput }) => {
    app.asked.push(request.input);
    return AsyncResult.success({
      ...(app.answer as Answer),
      relativeUrl: "/api/assets/full/a.html",
    });
  },
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({
    data: app.answer,
    error: null,
    failure: null,
    refresh: () => {},
    ...(app.files.get(app.target?.input.resourceRef.path ?? "") as object | undefined),
  }),
}));
vi.mock(import("@t3tools/client-runtime/state/runtime"), async (original) => ({
  ...(await original()),
  createEnvironmentRpcQueryAtomFamily: (() => (target: typeof app.target) => {
    app.target = target;
    return Atom.make(null);
  }) as never,
  createEnvironmentRpcCommand: (() => ({})) as never,
}));

import { ThreadMediaVisibleContext } from "../../features/threads/ThreadMarkdownVideo";
import { WorkspaceMutationIdContext } from "../../features/threads/workspaceMutationIdContext";
import { JocaAnswerFiles } from "./FicheirosDaResposta";

const page = (token: string, revision: string): Answer => ({
  relativeUrl: `/api/assets/${token}/a.html`,
  revision,
  kind: "html",
  fileName: "a.html",
  mimeType: "text/html",
  sizeBytes: 10,
  expiresAt: 0,
});

beforeEach(() => {
  Object.assign(app, {
    capabilities: { jocaPreview: true },
    focused: true,
    answer: page("one", "1"),
    asked: [],
    opened: [],
    target: null,
    files: new Map(),
    questions: [],
    webView: null,
  });
});

function show(
  text = "[a](a.html)",
  findFile: (href: string) => Promise<string | null> = async () => null,
) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
  const draw = (visible = true, revision = "1") =>
    act(async () =>
      root.render(
        <WorkspaceMutationIdContext value={revision}>
          <ThreadMediaVisibleContext value={visible}>
            <JocaAnswerFiles
              messageId="m1"
              text={text}
              workspaceRoot="/home/dev/projeto"
              environmentId={"env" as never}
              threadId={"thread" as never}
              onOpen={() => {}}
              findFile={findFile}
            />
          </ThreadMediaVisibleContext>
        </WorkspaceMutationIdContext>,
      ),
    );
  return { container, draw };
}

/** A card starts looking for a lost file a tick later, on a clock this controls. */
function lostFileClock() {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  return () => act(() => vi.advanceTimersByTimeAsync(1));
}

const gone = () => ({
  data: null,
  error: "The file was not found.",
  failure: new JocaPreviewResolveError({ reason: "not-found", detail: "gone" }),
});

it("keeps a page while its address is signed again, and follows the file when it changes", async () => {
  const { draw } = show();
  await draw();
  const shown = app.webView?.source.uri;
  expect(shown).toContain("/one/");
  app.answer = page("two", "1");
  await draw();
  expect(app.webView?.source.uri).toBe(shown);
  app.answer = page("three", "2");
  await draw();
  expect(app.webView?.source.uri).toContain("/three/");
});

it("stops a page that leaves the screen or goes under another one", async () => {
  const { draw } = show();
  await draw();
  await draw(false);
  expect(app.webView).toBeNull();
  await draw();
  expect(app.webView).not.toBeNull();
  app.focused = false;
  await draw();
  expect(app.webView).toBeNull();
});

it("opens the full page only from its button, and a link only after a tap and a yes", async () => {
  const { container, draw } = show();
  await draw();
  const link = { type: "joca-isolated-link", url: "https://fora.exemplo.pt/a" };
  const send = () =>
    act(async () => app.webView?.onMessage?.({ nativeEvent: { data: JSON.stringify(link) } }));
  await send();
  expect(app.questions).toEqual([]);

  const button = [...container.querySelectorAll("button")].find(
    ({ textContent }) => textContent === "Open the page",
  );
  await act(async () => button?.click());
  expect(app.asked).toMatchObject([{ fullPage: true }]);
  expect(app.opened).toEqual(["http://192.0.2.10/api/assets/full/a.html"]);

  const spot = [...container.querySelectorAll("div")].at(-1);
  const touch = (...events: ReadonlyArray<readonly [string, number]>) =>
    act(async () => {
      for (const [type, pageY] of events) {
        spot?.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { pageX: 0, pageY }));
      }
    });
  // A finger that scrolls the conversation across the page.
  await touch(["touchstart", 0], ["touchmove", 40], ["touchcancel", 40]);
  await send();
  await touch(["touchstart", 0], ["touchmove", 40], ["touchend", 40]);
  await send();
  expect(app.questions).toEqual([]);

  await touch(["touchstart", 0], ["touchmove", 3], ["touchend", 3]);
  await send();
  await touch(["touchstart", 0], ["touchend", 0]);
  await send();
  expect(app.questions.map(({ message }) => message)).toEqual([link.url]);
  expect(app.opened).toHaveLength(1);
  await act(async () => app.questions[0]?.onConfirm());
  expect(app.opened.slice(1)).toEqual([link.url]);

  await touch(["touchstart", 0], ["touchend", 0]);
  await send();
  await act(async () => app.questions[1]?.onCancel?.());
  expect(app.opened).toHaveLength(2);
});

it("asks for the written path again once the workspace changes after finding another file", async () => {
  const settle = lostFileClock();
  const { container, draw } = show("[b](b.html)", async () => "/home/dev/outro/b.html");
  app.files.set("b.html", gone());
  app.files.set("/home/dev/outro/b.html", { data: page("outro", "1") });
  await draw();
  await settle();
  expect(app.webView?.source.uri).toContain("/outro/");
  expect(container.textContent).toContain("Found in /home/dev/outro");

  app.files.set("b.html", { data: page("escrito", "1") });
  await draw(true, "2");
  await settle();
  expect(app.webView?.source.uri).toContain("/escrito/");
  expect(container.textContent).not.toContain("Found in");
});

it("never puts another file in place of one it has shown", async () => {
  const settle = lostFileClock();
  const findFile = vi.fn(async () => "/home/dev/outro/c.html");
  const { container, draw } = show("[c](c.html)", findFile);
  app.files.set("c.html", { data: page("escrito", "1") });
  await draw();
  app.files.set("c.html", gone());
  await draw(true, "2");
  await settle();
  expect(findFile).not.toHaveBeenCalled();
  expect(container.textContent).toContain("The file was not found.");
});

it("shows no card on a machine from before previews", async () => {
  app.capabilities = {};
  const { container, draw } = show();
  await draw();
  expect(container.innerHTML).toBe("");
});
