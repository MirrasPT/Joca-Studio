// oxlint-disable effecttsgo/node-builtin-import -- plain local servers stand in for LAN services.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId, ProviderInstanceId, type RuntimeMode, ThreadId } from "@t3tools/contracts";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { symlinksSupported } from "@t3tools/shared/testing/symlinks";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as NodeDgram from "node:dgram";
import * as NodeHttp from "node:http";
import * as NodeURL from "node:url";

import { resolveAttachmentPathById } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as HtmlRender from "./HtmlRender.ts";
import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import * as McpToolAccessTestkit from "../mcp/McpToolAccess.testkit.ts";
import * as HtmlHandlers from "../mcp/toolkits/html/handlers.ts";
import { HtmlRenderToolkit } from "../mcp/toolkits/html/tools.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ThreadViewers from "../orchestration-v2/ThreadViewers.ts";
import * as PreviewBrowser from "../preview/PreviewBrowser.ts";

const TEST_BROWSER_ENV = "T3CODE_TEST_HEADLESS_SHELL";

const layerHtmlRender = (
  executable?: string,
  installed: Effect.Effect<Option.Option<string>> = Effect.succeed(
    Option.fromUndefinedOr(executable),
  ),
) =>
  HtmlRender.layer.pipe(
    Layer.provideMerge(ThreadViewers.layer),
    Layer.provide(
      Layer.succeed(
        PreviewBrowser.PreviewBrowser,
        PreviewBrowser.PreviewBrowser.of({
          executable:
            executable === undefined
              ? Effect.die("This test has no preview browser.")
              : Effect.succeed(executable),
          installed,
        }),
      ),
    ),
    Layer.provideMerge(McpProviderSessions.layer),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-html-render-" })),
    Layer.provideMerge(NodeServices.layer),
  );
const layerTest = layerHtmlRender();

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The page a thread keeps, by the id its reference carries. */
const readStored = Effect.fn(function* (attachmentId: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const { attachmentsDir } = yield* ServerConfig.ServerConfig;
  return yield* fileSystem.readFileString(
    resolveAttachmentPathById({ attachmentsDir, attachmentId }) ?? "",
  );
});

/** `html_render` as an agent of a thread with this access calls it. */
const callHtmlRender = Effect.fn(function* (
  runtimeMode: RuntimeMode,
  source: { readonly html: string } | { readonly path: string },
) {
  const context = yield* Effect.context<Layer.Success<typeof layerTest>>();
  const threadId = ThreadId.make("thread-html-tool");
  const services = Layer.mergeAll(
    Layer.succeedContext(context),
    Layer.succeed(ThreadManagementService.ThreadManagementService, {
      getThreadShell: () =>
        Effect.succeed(McpToolAccessTestkit.liveThreadShell(threadId, { runtimeMode })),
    } as never),
  );
  const toolkit = yield* HtmlRenderToolkit.pipe(
    Effect.provide(
      McpToolAccess.HandlersLayer.layer(HtmlHandlers.layerRender).pipe(Layer.provide(services)),
    ),
  );
  const results = yield* toolkit
    .handle("html_render", { ...source, title: "Page", height: 200 })
    .pipe(
      Stream.unwrap,
      Stream.runCollect,
      Effect.provideService(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("html-render-environment"),
        requestNamespace: "session-1",
        thread: {
          threadId,
          providerSessionId: "session-1",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["preview"] as const),
        issuedAt: 0,
      }),
      Effect.provide(services),
    );
  return Array.from(results).at(-1)!.result;
});

const shownPage = (result: Effect.Success<ReturnType<typeof callHtmlRender>>) => {
  if (!("htmlRender" in result)) throw new Error(`Not shown: ${JSON.stringify(result)}`);
  return result;
};

describe("HtmlRender", () => {
  it.effect("refuses to read an existing local image for a caller without local images", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-html-images-" });
      const png = path.join(directory, "private.png");
      yield* fileSystem.writeFile(png, PNG_BYTES);

      for (const html of [
        `<img src="${png}">`,
        `<p title="<head>">"${png}"</p>`,
        `<math><annotation-xml encoding="application/xml" title='Example encoding="text/html"'><title/></annotation-xml></math><img src="${png}">`,
        `<svg><mi><title/></mi></svg><img src="${png}">`,
      ]) {
        const error = yield* htmlRender.prepare(html, false).pipe(Effect.flip);
        expect(error._tag, html).toBe("HtmlRenderLocalImagesDeniedError");
      }
      yield* htmlRender.prepare(`<div title="Saved to '/t3-missing/a.png'"></div>`, false);
      yield* htmlRender.prepare(`<${"a".repeat(1_000_000)}<p>`, false);
      yield* htmlRender.prepare(
        `<svg><foreignObject><textarea>Example: <style></textarea><p>Saved "${png}"</p></foreignObject></svg>`,
        false,
      );
      yield* htmlRender.prepare(
        `<title>Saved "${png}"</title><textarea>Saved "${png}" and '/t3-missing/a.png'</textarea><plaintext>Saved "${png}"`,
        false,
      );
      yield* htmlRender.prepare(
        `<svg><foreignObject><textarea/>Example: <img src="${png}"></textarea></foreignObject></svg>`,
        false,
      );
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("inlines local images by absolute path and leaves URLs and relative paths alone", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-html-images-" });
      const png = path.join(directory, "shot.png");
      const ampersandPng = path.join(directory, "a&b.png");
      const copyPng = path.join(directory, "a&copy.png");
      const literalEntityPng = path.join(directory, "a&amp;b.png");
      const svg = path.join(directory, "logo.svg");
      const encodedPng = path.join(directory, "sh%6Ft.png");
      const literalPercent = path.join(directory, "100%25.png");
      const ampersandPngBytes = new Uint8Array([...PNG_BYTES, 0x01]);
      const commented = `<!-- 📸\r\n<img src="/t3-missing/shot.png"> -->`;
      const quotedInText = `<p>Saved as "${png}"; delete '/t3-missing/old.png' first.</p>`;
      const quotedInAttr = `<div title="Saved as '${png}' or url(/t3-missing/old.png)" alt="/t3-missing/whole.png">Done</div>`;
      const quotedInTitle = `<title>Shots "${png}" and '/t3-missing/title.png'</title>`;
      const quotedInTextareaBody = `Saved as "${png}" and '/t3-missing/body.png'`;
      yield* fileSystem.writeFile(png, PNG_BYTES);
      yield* fileSystem.writeFile(ampersandPng, ampersandPngBytes);
      yield* fileSystem.writeFile(copyPng, PNG_BYTES);
      yield* fileSystem.writeFile(literalEntityPng, PNG_BYTES);
      yield* fileSystem.writeFile(literalPercent, PNG_BYTES);
      yield* fileSystem.writeFileString(svg, "<svg/>");
      const kept = [
        "https://example.com/a.png",
        "//cdn.example.com/b.png",
        "./c.png",
        "data:image/png;base64,AAAA",
      ];

      const prepared = yield* htmlRender.prepare(
        [
          `<!doctype html><html><head>${quotedInTitle}</head><body>`,
          `${commented}<img src="${path.join(directory, "sh&#111;t.png")}"><img src="${encodedPng}"><img src="${svg}#svgView(viewBox(0,0,64,64))"><div style="background:url(${svg})"></div><div style="background:url(${svg}#mark)"></div>`,
          `<img src="${literalEntityPng}"><div style="background:url(${literalEntityPng})"></div>`,
          `<img alt="literal ampersand" src="${path.join(directory, "a&amp;copy.png")}">`,
          `<style>.shot{background:url(${literalEntityPng})}</style>`,
          `${quotedInText}${quotedInAttr}<style data-base=/assets/>.hero{background:url(${png})}</style>`,
          `<textarea title="Saved to '/t3-missing/attr.png'" style="background:url(${png})">${quotedInTextareaBody}</textarea>`,
          `<svg xmlns="http://www.w3.org/2000/svg"><title/></svg><title>Also '/t3-missing/second-title.png'</title><img alt="after svg" src="${png}">`,
          `<svg><title>Icon</svg><img alt="after unclosed svg title" src="${png}">`,
          `<svg><script/></svg><svg><style data-base=/assets/>.s{background:url(${png})}</style></svg><img alt="after svg script and style" src="${png}">`,
          `<svg><script><![CDATA[const icon = "<svg></svg>"; new Image().src = "${png}";]]></script></svg>`,
          `<!--><img src="${png}"><!-- note --!><img src="${png}">`,
          `<script>const marker = '<!--'; const shots = ['${png}', \`${svg}\`, '${literalPercent}', '${literalEntityPng}'];</script>`,
          ...kept.map((src) => `<img src="${src}">`),
          "</body></html>",
        ].join(""),
        true,
      );

      const pngUri = `data:image/png;base64,${Base64.encode(PNG_BYTES)}`;
      const ampersandPngUri = `data:image/png;base64,${Base64.encode(ampersandPngBytes)}`;
      const svgUri = `data:image/svg+xml;base64,${Base64.encode("<svg/>")}`;
      expect(prepared).toContain(`${commented}<img src="${pngUri}"><img src="${pngUri}">`);
      expect(prepared).toContain(`<img src="${ampersandPngUri}">`);
      expect(prepared).toContain(`<img alt="literal ampersand" src="${pngUri}">`);
      expect(prepared).toContain(`<img src="${svgUri}#svgView(viewBox(0,0,64,64))">`);
      expect(prepared).toContain(`<!--><img src="${pngUri}"><!-- note --!><img src="${pngUri}">`);
      expect(prepared).toContain(`url(${svgUri})`);
      expect(prepared).toContain(`url(${svgUri}#mark)`);
      expect(prepared).toContain(`<div style="background:url(${ampersandPngUri})"></div>`);
      expect(prepared).toContain(`<style>.shot{background:url(${pngUri})}</style>`);
      expect(prepared).toContain(
        `${quotedInText}${quotedInAttr}<style data-base=/assets/>.hero{background:url(${pngUri})}</style>`,
      );
      expect(prepared).toContain(`['${pngUri}', \`${svgUri}\`, '${pngUri}', '${pngUri}']`);
      expect(prepared).toContain(
        `<textarea title="Saved to '/t3-missing/attr.png'" style="background:url(${pngUri})">${quotedInTextareaBody}</textarea>`,
      );
      expect(prepared).toContain(quotedInTitle);
      expect(prepared).toContain(`<img alt="after svg" src="${pngUri}">`);
      expect(prepared).toContain(`<img alt="after unclosed svg title" src="${pngUri}">`);
      expect(prepared).toContain(
        `<svg><script/></svg><svg><style data-base=/assets/>.s{background:url(${pngUri})}</style></svg><img alt="after svg script and style" src="${pngUri}">`,
      );
      expect(prepared).toContain(`new Image().src = "${pngUri}";]]>`);
      expect(
        prepared
          .replace(quotedInText, "")
          .replace(quotedInAttr, "")
          .replace(quotedInTitle, "")
          .replace(quotedInTextareaBody, ""),
      ).not.toContain(directory);
      for (const src of kept) expect(prepared).toContain(`<img src="${src}">`);
      expect(prepared.indexOf("<head>")).toBeLessThan(prepared.indexOf('<style id="t3-theme">'));
      expect(prepared.indexOf('<style id="t3-theme">')).toBeLessThan(prepared.indexOf("<title>"));
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("rejects viewport height units, which make the fitted frame grow without end", () =>
    Effect.gen(function* () {
      const htmlRender = yield* HtmlRender.HtmlRender;
      for (const page of [
        "<style>main{min-height:100vh}</style>",
        "<style media=screen>main{height: calc(100dvh - 2rem)}",
        '<style media="(width > 400px)">main{height:100vh}</style>',
        "<div style='top:.5svh'></div>",
        "<div style=height:100vh></div>",
        "<style>main{min-height:100vmax}</style>",
        "<div style='height:calc(100dvmax - 1rem)'></div>",
        "<style>main{block-size:100vb}</style>",
        "<div style='margin-top:-50vh'></div>",
        "<style-guide style='height:100vh'><p>hi</p></style-guide>",
        "<script>box.innerHTML = \"<div style='height:100vh'></div>\";</script>",
        '<script type="text/plain" style="display:block;height:100vh">example</script>',
        `<div title=it's style="height:100vh">hi</div>`,
        '<div data-x=foo="bar style="height:100vh">hi</div>',
        "<main style='min-height:+100vh'></main>",
        "<main style='min-height:1e2vh'></main>",
        "<style>main{min-height:1e+2vh}</style>",
        '<style>p::after{content:"\\\\"}main{height:100vh}</style>',
        "<style>/* don't */main{height:100vh}/* it's */</style>",
        "<style>main{height:/* full */100vh}</style>",
        "<style>p{font:14px/3vh sans-serif}</style>",
        `<main style="height:/* full */100vh">x</main>`,
        "<style>main{background:url(https://example.com/*);height:100vh}</style>",
        "<style>.x\\'y{height:100vh;--label:'ok'}</style>",
        `<main style="--a:&quot;'&quot;;height:100vh;--b:&quot;'&quot;">x</main>`,
        `<script>document.write("<style>" + 'main{height:100vh}' + "</style>");</script>`,
      ]) {
        const error = yield* htmlRender.prepare(page, true).pipe(Effect.flip);
        expect(error).toBeInstanceOf(HtmlRender.HtmlRenderViewportHeightError);
      }
      yield* htmlRender.prepare(
        '<style>main{width:100vw;height:320px}</style><img src="data:image/png;base64,AB1vh+2vh/3vhC"><div style="background:url(&quot;data:image/png;base64,AB1vh+2vh/3vhC&quot;)"></div>',
        true,
      );
      yield* htmlRender.prepare(
        '<style>.h-100vmax,.min-h-100vb,.h\\+100vh,.h\\/100vh{height:200px}</style><main class="h-100vmax">hi</main>',
        true,
      );
      yield* htmlRender.prepare(
        "<p>Avoid 100vh here.</p><!-- <div style=\"height:100vh\"></div> --><script>const unit = '100vh';</script>",
        true,
      );
      yield* htmlRender.prepare(
        "<!doctype html><html><body><style-guide><p>Avoid 100vh here.</p></style-guide></body></html>",
        true,
      );
      yield* htmlRender.prepare(
        "<style-guide title=\"Example style='height:100vh'\">ok</style-guide>",
        true,
      );
      yield* htmlRender.prepare(
        "<script>const markup = '<!-- <div style=\"height:100vh\"></div> -->';</script>",
        true,
      );
      yield* htmlRender.prepare(`<style>${"1".repeat(200_000)}vx</style>`, true);
      yield* htmlRender.prepare(
        `<style>p::after{content:"\\"100vh\\""}</style><p>Unit: </p>`,
        true,
      );
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("lists every local image it cannot read", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-html-images-" });
      const folder = path.join(directory, "folder.png");
      yield* fileSystem.makeDirectory(folder);
      const missing = path.join(directory, "missing.jpg");
      const missingSvg = path.join(directory, "missing.svg");
      const secret = path.join(directory, "secret.png");
      yield* fileSystem.writeFileString(secret, "API_KEY=abc123");
      const report = path.join(directory, "report.svg");
      yield* fileSystem.writeFileString(report, "<!doctype html><body><svg></svg>API_KEY=abc123");
      const config = path.join(directory, "config.svg");
      yield* fileSystem.writeFileString(
        config,
        '<!DOCTYPE config [<!ENTITY a "a"><!ENTITY b "]><svg/>">]><config>API_KEY=abc123</config>',
      );
      const stalling = path.join(directory, "stalling.svg");
      yield* fileSystem.writeFileString(stalling, `${"<?p?>".repeat(40)}<config><svg/></config>`);
      const unclosed = path.join(directory, "unclosed.svg");
      yield* fileSystem.writeFileString(unclosed, '<!DOCTYPE svg [<!ENTITY a "x><svg/>');
      const upper = path.join(directory, "upper.svg");
      yield* fileSystem.writeFileString(upper, "<SVG/>API_KEY=abc123");
      const longer = path.join(directory, "longer.svg");
      yield* fileSystem.writeFileString(longer, "<svg\u00e9/>API_KEY=abc123");

      const error = yield* htmlRender
        .prepare(
          `<img title="<!--" src="${missing}"><img src="${missingSvg}#svgView(viewBox(0,0,64,64))"><img src='${folder}'><img src="C:\\nope\\shot.webp"><img src="${secret}"><img src="${report}"><img src="${config}"><img src="${stalling}"><img src="${unclosed}"><img src="${upper}"><img src="${longer}"><img src="/%2Fattacker/share/shot.png">`,
          true,
        )
        .pipe(Effect.flip);

      expect(error).toBeInstanceOf(HtmlRender.HtmlRenderImagesNotFoundError);
      expect(error._tag === "HtmlRenderImagesNotFoundError" && error.paths).toEqual([
        missing,
        missingSvg,
        folder,
        "C:\\nope\\shot.webp",
        secret,
        report,
        config,
        stalling,
        unclosed,
        upper,
        longer,
        "/%2Fattacker/share/shot.png",
      ]);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("publishes the prepared page as an html thread attachment", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const config = yield* ServerConfig.ServerConfig;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
      const threadId = ThreadId.make("thread-html-render");
      const session = {
        environmentId: EnvironmentId.make("html-render-environment"),
        threadId,
        providerSessionId: "first-credential",
        providerInstanceId: ProviderInstanceId.make("claude"),
        endpoint: "http://localhost:8311/mcp",
        authorizationHeader: "Bearer first-token",
        browserToolsAvailable: false,
      };
      yield* mcpSessions.set(session);

      const { reference } = yield* htmlRender.publish({
        localImages: true,
        threadId,
        html: `<p>Quarterly revenue</p>${" ".repeat(8_000)}`,
        title: "  Revenue  ",
        height: 9_000,
      });

      expect(reference).toEqual({
        attachmentId: expect.any(String),
        title: "Revenue",
        height: 2_000,
      });
      const stored = resolveAttachmentPathById({
        attachmentsDir: config.attachmentsDir,
        attachmentId: reference.attachmentId,
      });
      expect(stored?.endsWith(".html")).toBe(true);
      const html = yield* fileSystem.readFileString(stored ?? "");
      expect(html).toContain('<style id="t3-theme">');
      expect(html).toContain("<p>Quarterly revenue</p>");
      // Antigravity reports the call without its result, so the thread's
      // provider session keeps the page for one call with these arguments.
      const page = {
        html: `<p>Quarterly revenue</p>${" ".repeat(8_000)}`,
        title: "  Revenue  ",
        height: 9_000,
      };
      expect(
        yield* mcpSessions.takeHtmlRender(threadId, {
          ...page,
          html: page.html.replace("revenue", "expense"),
        }),
      ).toBe(undefined);
      expect(yield* mcpSessions.takeHtmlRender(threadId, page)).toEqual(reference);
      expect(yield* mcpSessions.takeHtmlRender(threadId, page)).toBe(undefined);
      const { reference: reused } = yield* htmlRender.publish({
        localImages: true,
        threadId,
        ...page,
      });
      yield* mcpSessions.set({ ...session, browserToolsAvailable: true });
      expect(yield* mcpSessions.takeHtmlRender(threadId, page)).toEqual(reused);
      const { reference: first } = yield* htmlRender.publish({
        localImages: true,
        threadId,
        ...page,
      });
      const { reference: second } = yield* htmlRender.publish({
        localImages: true,
        threadId,
        ...page,
      });
      expect(yield* mcpSessions.takeHtmlRender(threadId, page)).toEqual(first);
      expect(yield* mcpSessions.takeHtmlRender(threadId, page)).toEqual(second);
      expect(yield* mcpSessions.takeHtmlRender(threadId, page)).toBe(undefined);

      yield* htmlRender.publish({ localImages: true, threadId, ...page });
      yield* mcpSessions.set({
        ...session,
        providerSessionId: "replacement-credential",
        providerInstanceId: ProviderInstanceId.make("antigravity"),
        authorizationHeader: "Bearer replacement-token",
      });
      const { reference: replacement } = yield* htmlRender.publish({
        localImages: true,
        threadId,
        ...page,
      });
      expect(yield* mcpSessions.takeHtmlRender(threadId, page)).toEqual(replacement);
      expect(yield* mcpSessions.takeHtmlRender(threadId, page)).toBe(undefined);
      // Clearing the thread's MCP session drops the pages it kept.
      yield* htmlRender.publish({ localImages: true, threadId, ...page });
      yield* mcpSessions.clear(threadId);
      expect(yield* mcpSessions.takeHtmlRender(threadId, page)).toBe(undefined);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("publishes a page from an .html file as a snapshot that path calls recover", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const mcpSessions = yield* McpProviderSessions.McpProviderSessions;
      const threadId = ThreadId.make("thread-html-path");
      const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-html-page-" });
      const file = path.join(directory, "report.html");
      yield* fileSystem.writeFileString(file, "<!doctype html><p>First draft</p>");
      const page = { path: file, title: "Report", height: 300 };

      const { reference: first } = yield* htmlRender.publish({
        localImages: true,
        threadId,
        ...page,
      });
      yield* fileSystem.writeFileString(file, "<!doctype html><p>Second draft</p>");
      const { reference: second } = yield* htmlRender.publish({
        localImages: true,
        threadId,
        ...page,
      });
      const inline = { html: "<!doctype html><p>First draft</p>", title: "Report", height: 300 };
      const { reference: inlineReference } = yield* htmlRender.publish({
        localImages: true,
        threadId,
        ...inline,
      });

      const stored = yield* fileSystem.readFileString(
        resolveAttachmentPathById({
          attachmentsDir: config.attachmentsDir,
          attachmentId: first.attachmentId,
        }) ?? "",
      );
      expect(stored).toContain("<p>First draft</p>");
      expect(yield* mcpSessions.takeHtmlRender(threadId, { ...page, path: `${file}x` })).toBe(
        undefined,
      );
      for (const html of [inline.html, false]) {
        expect(yield* mcpSessions.takeHtmlRender(threadId, { ...page, html })).toBe(undefined);
      }
      expect(yield* mcpSessions.takeHtmlRender(threadId, { ...inline, path: null })).toEqual(
        inlineReference,
      );
      expect(yield* mcpSessions.takeHtmlRender(threadId, { ...page, html: null })).toEqual(first);
      expect(yield* mcpSessions.takeHtmlRender(threadId, page)).toEqual(second);
      expect(yield* mcpSessions.takeHtmlRender(threadId, page)).toBe(undefined);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("refuses anything but a regular, singly linked .html file of at most 25 MiB", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const threadId = ThreadId.make("thread-html-path-guard");
      const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-html-page-" });
      const secret = path.join(directory, "id_rsa");
      yield* fileSystem.writeFileString(secret, "PRIVATE KEY");
      const page = path.join(directory, "page.html");
      yield* fileSystem.writeFileString(page, "<!doctype html><p>linked</p>");
      const hardLinked = path.join(directory, "linked.html");
      yield* fileSystem.link(page, hardLinked);
      // `mv .env renamed.html` keeps one link and an .html name; only its bytes give it away.
      const renamed = path.join(directory, "renamed.html");
      yield* fileSystem.writeFileString(renamed, "API_KEY=abc123\n");
      const folder = path.join(directory, "folder.html");
      yield* fileSystem.makeDirectory(folder);
      const internal = path.join(config.secretsDir, "page.html");
      yield* fileSystem.makeDirectory(config.secretsDir, { recursive: true });
      yield* fileSystem.writeFileString(internal, "<!doctype html><p>internal</p>");

      for (const file of [
        "page.html",
        "//attacker/share/page.html",
        secret,
        hardLinked,
        renamed,
        folder,
        internal,
      ]) {
        const error = yield* htmlRender
          .publish({ localImages: true, threadId, path: file, title: "X", height: 200 })
          .pipe(Effect.flip);
        expect(error, file).toBeInstanceOf(HtmlRender.HtmlRenderFileError);
      }
      const huge = path.join(directory, "huge.html");
      yield* fileSystem.writeFileString(huge, "");
      yield* fileSystem.truncate(huge, 25 * 1024 * 1024 + 1);
      const tooLarge = yield* htmlRender
        .publish({ localImages: true, threadId, path: huge, title: "X", height: 200 })
        .pipe(Effect.flip);
      expect(tooLarge).toBeInstanceOf(HtmlRender.HtmlRenderFileTooLargeError);
      expect(tooLarge.message).toBe(`${huge} is 25.1 MiB; a page must be at most 25.0 MiB.`);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("tells a missing page apart from a page that is not a full document", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const threadId = ThreadId.make("thread-html-path-missing");
      const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-html-page-" });
      const missing = path.join(directory, "missing.html");
      const fragment = path.join(directory, "fragment.html");
      yield* fileSystem.writeFileString(fragment, "<p>hi</p>");

      const publish = (file: string) =>
        htmlRender
          .publish({ localImages: true, threadId, path: file, title: "X", height: 200 })
          .pipe(Effect.flip);
      const missingError = yield* publish(missing);
      const fragmentError = yield* publish(fragment);

      expect(missingError.message).toMatch(/does not exist|not found/i);
      expect(fragmentError.message).not.toMatch(/does not exist|not found/i);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect.skipIf(!symlinksSupported)("refuses an .html symlink to another file", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-html-page-" });
      const secret = path.join(directory, "id_rsa");
      yield* fileSystem.writeFileString(secret, "PRIVATE KEY");
      const symlinked = path.join(directory, "symlinked.html");
      yield* fileSystem.symlink(secret, symlinked);

      const error = yield* htmlRender
        .publish({
          localImages: true,
          threadId: ThreadId.make("thread-html-path-link"),
          path: symlinked,
          title: "X",
          height: 200,
        })
        .pipe(Effect.flip);

      expect(error).toBeInstanceOf(HtmlRender.HtmlRenderFileError);
    }).pipe(Effect.provide(layerTest)),
  );

  it.live("keeps every local file but the page itself out of the browser", (ctx) =>
    Effect.gen(function* () {
      const executable = (yield* HostProcess.Environment)[TEST_BROWSER_ENV];
      if (!executable) return ctx.skip(`Set ${TEST_BROWSER_ENV} to run this test.`);
      yield* Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const htmlRender = yield* HtmlRender.HtmlRender;
        const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-html-files-" });
        const secret = path.join(directory, "secret.js");
        yield* fileSystem.writeFileString(secret, 'window.secret = "abc123";');
        const secretUrl = NodeURL.pathToFileURL(secret).href;

        const preview = yield* htmlRender.preview({
          localImages: true,
          html: [
            `<script src="${secretUrl}"></script>`,
            `<iframe src="${secretUrl}" onload="console.log('frame loaded')"></iframe>`,
            '<script>addEventListener("load", () => console.log("secret:", window.secret ?? "none"));</script>',
          ].join(""),
        });

        const texts = preview.consoleMessages.map((message) => message.text);
        expect(texts).toContain("secret: none");
        expect(texts.join(" ")).not.toContain("abc123");
      }).pipe(Effect.scoped, Effect.provide(layerHtmlRender(executable)));
    }),
  );

  it.live("fills console format strings as Chrome's console does", (ctx) =>
    Effect.gen(function* () {
      const executable = (yield* HostProcess.Environment)[TEST_BROWSER_ENV];
      if (!executable) return ctx.skip(`Set ${TEST_BROWSER_ENV} to run this test.`);
      yield* Effect.gen(function* () {
        const htmlRender = yield* HtmlRender.HtmlRender;
        const preview = yield* htmlRender.preview({
          localImages: true,
          html: `<script>
            console.log("%c Loaded", "color: green; font-weight: bold");
            console.error("Invalid DOM property '%s'. Did you mean '%s'?%s", "class", "className", " at ul");
            console.log("%d of %i rows, %f%%", 3, 7.9, 42.5, "extra");
            console.log("100% done %s");
            console.log("%s: %d", "%s", "item", 42);
            console.dir("literal %c", { depth: null });
          </script>`,
        });

        expect(preview.consoleMessages.map(({ text }) => text)).toEqual([
          " Loaded",
          "Invalid DOM property 'class'. Did you mean 'className'? at ul",
          "3 of 7 rows, 42.5% extra",
          "100% done %s",
          "item: 42",
          "literal %c Object",
        ]);
      }).pipe(Effect.provide(layerHtmlRender(executable)));
    }),
  );

  it.live("keeps the page off this machine's local network", (ctx) =>
    Effect.gen(function* () {
      const executable = (yield* HostProcess.Environment)[TEST_BROWSER_ENV];
      if (!executable) return ctx.skip(`Set ${TEST_BROWSER_ENV} to run this test.`);
      const requests: Array<string> = [];
      const server = yield* Effect.acquireRelease(
        Effect.callback<NodeHttp.Server>((resume) => {
          const listening = NodeHttp.createServer((request, response) => {
            requests.push(`${request.url} ${request.headers["sec-purpose"] ?? ""}`);
            response.end("<p>LOCAL</p>");
          });
          listening.listen(0, "127.0.0.1", () => resume(Effect.succeed(listening)));
        }),
        (listening) =>
          Effect.callback<void>((resume) => {
            listening.close(() => resume(Effect.void));
          }),
      );
      const datagrams: Array<string> = [];
      const udp = yield* Effect.acquireRelease(
        Effect.callback<NodeDgram.Socket>((resume) => {
          const socket = NodeDgram.createSocket("udp4");
          socket.on("message", (message) => datagrams.push(message.toString("hex")));
          socket.bind(0, "127.0.0.1", () => resume(Effect.succeed(socket)));
        }),
        (socket) =>
          Effect.callback<void>((resume) => {
            socket.close(() => resume(Effect.void));
          }),
      );
      const address = server.address();
      const origin = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`;
      const stun = `stun:127.0.0.1:${udp.address().port}`;
      yield* Effect.gen(function* () {
        const htmlRender = yield* HtmlRender.HtmlRender;
        yield* htmlRender.preview({
          localImages: true,
          html: [
            `<img src="${origin}/x.png"><iframe src="${origin}/"></iframe>`,
            `<script type="speculationrules">{"prefetch":[{"source":"list","urls":["${origin}/prefetch"]}]}</script>`,
            `<script>fetch("${origin}/").catch(() => {}); new WebSocket("ws${origin.slice(4)}/socket");`,
            `try { const peer = new RTCPeerConnection({ iceServers: [{ urls: "${stun}" }] });`,
            `peer.createDataChannel("x"); peer.createOffer().then((offer) => peer.setLocalDescription(offer));`,
            `} catch {}`,
            `window.open("${origin}/popup"); location.href = "${origin}/navigate";</script>`,
          ].join(""),
        });
      }).pipe(Effect.provide(layerHtmlRender(executable)));
      expect(requests).toEqual([]);
      expect(datagrams).toEqual([]);
    }),
  );

  it.effect("reads HTML files and inlines images from paths with spaces and file:/// URIs", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = yield* ServerConfig.ServerConfig;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const threadId = ThreadId.make("thread-html-spaces");
      const root = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-html-spaces-" });
      const spacedDir = path.join(root, "John Doe");
      yield* fileSystem.makeDirectory(spacedDir, { recursive: true });
      const png = path.join(spacedDir, "my chart.png");
      const page = path.join(spacedDir, "my report.html");
      yield* fileSystem.writeFile(png, PNG_BYTES);
      const pngFileUrl = NodeURL.pathToFileURL(png).href;
      const pageFileUrl = NodeURL.pathToFileURL(page).href;
      const html = `<!doctype html><html><head><style>.a{background:url(${png})}</style></head><body><img src="${pngFileUrl}"></body></html>`;
      yield* fileSystem.writeFileString(page, html);

      const expectedDataUri = `data:image/png;base64,${Base64.encode(PNG_BYTES)}`;
      const longUnicodePage = path.join(spacedDir, `${"中".repeat(40)}.html`);
      yield* fileSystem.writeFileString(longUnicodePage, html);
      for (const pageRef of [page, pageFileUrl, NodeURL.pathToFileURL(longUnicodePage).href]) {
        const { reference: published } = yield* htmlRender.publish({
          localImages: true,
          threadId,
          path: pageRef,
          title: "Spaced Report",
          height: 300,
        });
        const storedPath = resolveAttachmentPathById({
          attachmentsDir: config.attachmentsDir,
          attachmentId: published.attachmentId,
        });
        expect(storedPath).not.toBeNull();
        const storedHtml = yield* fileSystem.readFileString(storedPath!);
        expect(storedHtml).toContain(`background:url(${expectedDataUri})`);
        expect(storedHtml).toContain(`<img src="${expectedDataUri}">`);
      }

      const uncHtml = `<img src="file:///\\server/share/a.png">`;
      expect(yield* htmlRender.prepare(uncHtml, true)).toContain(uncHtml);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("decodes a file:/// image URL before trying its literal path", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const htmlRender = yield* HtmlRender.HtmlRender;
      const directory = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-html-images-" });
      const spaced = path.join(directory, "a b.png");
      const GIF_BYTES = new TextEncoder().encode("GIF89a");
      yield* fileSystem.writeFile(spaced, PNG_BYTES);
      yield* fileSystem.writeFile(path.join(directory, "a%20b.png"), GIF_BYTES);

      const prepared = yield* htmlRender.prepare(
        `<img src="${NodeURL.pathToFileURL(spaced).href}">`,
        true,
      );
      expect(prepared).toContain(`<img src="data:image/png;base64,${Base64.encode(PNG_BYTES)}">`);
    }).pipe(Effect.provide(layerTest)),
  );

  it.effect("brings the files a page names from its own folder, and says what is missing", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const folder = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-html-page-" });
      yield* fileSystem.makeDirectory(path.join(folder, "css"));
      yield* fileSystem.writeFile(path.join(folder, "foto.png"), PNG_BYTES);
      yield* fileSystem.writeFileString(path.join(folder, "css", "letra.woff2"), "FONT");
      const sheet = path.join(folder, "css", "site.css");
      yield* fileSystem.writeFileString(
        sheet,
        "@font-face{font-family:L;src:url(letra.woff2)}p{background:url(../foto.png)}",
      );
      const file = path.join(folder, "page.html");
      const online = `<link rel="stylesheet" href="https://cdn.exemplo.pt/a.css"><img srcset="//cdn.exemplo.pt/a.png 2x"><script type="module">import a from "react"</script>`;
      const body = `<link rel="stylesheet" href="css/site.css"><img src="foto.png">${online}`;
      const whole = `<!doctype html>${body}`;
      yield* fileSystem.writeFileString(file, whole);
      const photo = `data:image/png;base64,${Base64.encode(PNG_BYTES)}`;

      const shown = shownPage(yield* callHtmlRender("full-access", { path: file }));
      const stored = yield* readStored(shown.htmlRender.attachmentId);
      expect(stored).toContain(`<img src="${photo}">`);
      expect(stored).toContain(
        `<style>@font-face{font-family:L;src:url("data:font/woff2;base64,${Base64.encode("FONT")}")}p{background:url("${photo}")}</style>`,
      );
      expect(stored).toContain(online);
      expect(shown.htmlRender.missingParts).toBeUndefined();
      expect(shown.message).not.toContain("Missing");

      yield* fileSystem.writeFileString(
        file,
        `${whole}<img src="falta.png"><script src="a.js"></script>`,
      );
      const lacking = shownPage(yield* callHtmlRender("full-access", { path: file }));
      expect(lacking.htmlRender.missingParts).toBe(true);
      expect(lacking.message).toContain(`Missing from the page: "falta.png", "a.js".`);
      expect(yield* readStored(lacking.htmlRender.attachmentId)).toContain(photo);

      // Written in the call, the same page has no folder to look in.
      const inline = shownPage(yield* callHtmlRender("full-access", { html: whole }));
      expect(inline.htmlRender.missingParts).toBe(true);
      expect(inline.message).toContain(`"css/site.css", "foto.png"`);
      expect(inline.message).toContain("pass path instead");
      expect(yield* readStored(inline.htmlRender.attachmentId)).toContain(body);
      const supervised = shownPage(yield* callHtmlRender("approval-required", { html: whole }));
      expect(supervised.message).toContain("embed them as data: URIs");

      // On a page that says where its addresses start, they are on the internet.
      const based = `<base href="https://cdn.exemplo.pt/">${body}`;
      const remote = shownPage(yield* callHtmlRender("full-access", { html: based }));
      expect(remote.htmlRender.missingParts).toBeUndefined();

      // A sheet that would make the frame grow without end is refused, as one in the page is.
      yield* fileSystem.writeFileString(sheet, "p{height:100vh}");
      expect(yield* callHtmlRender("full-access", { path: file })).toMatchObject({
        code: "invalid_request",
        message: expect.stringContaining("100vh"),
      });
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );

  it.effect("reads images by absolute path in full-access threads only", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const folder = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-html-page-" });
      const elsewhere = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-html-images-" });
      const png = path.join(elsewhere, "shot.png");
      yield* fileSystem.writeFile(png, PNG_BYTES);
      const file = path.join(folder, "page.html");
      const html = `<!doctype html><img src="${png}">`;
      yield* fileSystem.writeFileString(file, html);

      for (const source of [{ html }, { path: file }]) {
        const shown = shownPage(yield* callHtmlRender("full-access", source));
        expect(shown.htmlRender.missingParts).toBeUndefined();
        expect(yield* readStored(shown.htmlRender.attachmentId)).toContain(
          `<img src="data:image/png;base64,${Base64.encode(PNG_BYTES)}">`,
        );
        for (const mode of ["approval-required", "auto-accept-edits"] as const) {
          expect(yield* callHtmlRender(mode, source)).toMatchObject({ code: "capability_denied" });
        }
      }
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );

  it.effect("brings nothing from outside the page's folder, and still shows the page", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const base = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-html-page-" });
      const site = path.join(base, "site");
      const outside = path.join(base, "outside");
      const secret = new Uint8Array([...PNG_BYTES, ...new TextEncoder().encode("SECRET-CONTENT")]);
      for (const folder of [base, outside, path.join(site, ".git"), path.join(site, "real")]) {
        yield* fileSystem.makeDirectory(folder, { recursive: true });
        yield* fileSystem.writeFile(path.join(folder, "x.png"), secret);
        yield* fileSystem.writeFileString(path.join(folder, "x.css"), "/*SECRET-CONTENT*/");
      }
      for (const name of [".x.png", "a~1.png", "dados.json", "chave.pem", ".env"]) {
        yield* fileSystem.writeFile(path.join(site, name), secret);
      }
      const slashed = (name: string) => path.join(outside, name).replaceAll("\\", "/");
      const sheet = slashed("x.css");
      // An absolute path in a sheet that came in is not one the page itself names.
      yield* fileSystem.writeFileString(
        path.join(site, "leva.css"),
        `@import "${sheet}";p{background:url("${slashed("x.png")}")}`,
      );
      // Junctions need no Windows privilege, unlike file links.
      yield* Effect.promise(async () => {
        const { symlink } = await import("node:fs/promises");
        await symlink(outside, path.join(site, "fora"), "junction");
        await symlink(path.join(site, "real"), path.join(site, "dentro"), "junction");
      });
      const file = path.join(site, "page.html");
      const encoded = Base64.encode(secret).slice(0, 24);

      for (const address of [
        "../x.png",
        "..\\x.png",
        "real/../../x.png",
        "%2e%2e/x.png",
        "..%5Cx.png",
        "../x.css",
        "../outside/x.css",
        "fora/x.png",
        "fora/x.css",
        "dentro/x.png",
        ".git/x.png",
        ".x.png",
        "a~1.png",
        ".env",
        "chave.pem",
        "dados.json",
        "dados.json:x.png",
        "nao-existe.png",
        "leva.css",
        sheet,
        NodeURL.pathToFileURL(sheet).href,
      ]) {
        const inCss = address.replaceAll("\\", "\\\\");
        for (const named of [
          `<img src="${address}">`,
          `<link rel="stylesheet" href="${address}">`,
          `<style>@import "${inCss}";</style>`,
          `<style>p{background:url("${inCss}")}</style>`,
          `<style>@font-face{font-family:F;src:url("${inCss}")}</style>`,
        ]) {
          yield* fileSystem.writeFileString(file, `<!doctype html>${named}<h1>Still here</h1>`);
          const shown = shownPage(yield* callHtmlRender("full-access", { path: file }));
          expect([named, shown.message.includes("Missing from the page")]).toEqual([named, true]);
          const stored = yield* readStored(shown.htmlRender.attachmentId);
          expect(stored).toContain("Still here");
          expect([named, stored.includes("SECRET-CONTENT"), stored.includes(encoded)]).toEqual([
            named,
            false,
            false,
          ]);
        }
      }
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );
});
