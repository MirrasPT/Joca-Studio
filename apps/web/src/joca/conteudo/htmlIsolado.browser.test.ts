import { isolatedHtmlPage, JOCA_ISOLATED_HTML_SANDBOX } from "@t3tools/shared/jocaHtmlIsolado";
import { expect, it } from "vite-plus/test";

// The test itself runs in a frame, so the page reports to its grandparent instead of `top`.
const report = (name: string, expression: string) =>
  `try{Promise.resolve(${expression}).then((value)=>parent.parent.postMessage(["${name}",String(value)],"*"),(error)=>parent.parent.postMessage(["${name}","blocked"],"*"))}catch(error){parent.parent.postMessage(["${name}","blocked"],"*")}`;
const nested = `<script>parent.parent.postMessage(["nested","ran"],"*")</script>`;
const escaped = nested.replaceAll('"', "&quot;");
const inScript = JSON.stringify(nested).replaceAll("</", "<\\/");

/** Runs a page the way the chat does, and returns what it managed to say once it says `done`. */
async function run(html: string): Promise<Record<string, string>> {
  const said: Record<string, string> = {};
  using resources = new DisposableStack();
  const frame = resources.adopt(document.createElement("iframe"), (element) => element.remove());
  const listening = resources.adopt(new AbortController(), (controller) => controller.abort());
  frame.setAttribute("sandbox", JOCA_ISOLATED_HTML_SANDBOX);
  const done = new Promise<void>((resolve) => {
    window.addEventListener(
      "message",
      (event) => {
        if (!Array.isArray(event.data)) return;
        said[event.data[0]] = event.data[1];
        if (event.data[0] === "done") resolve();
      },
      { signal: listening.signal },
    );
  });
  // Any frame the page adds would load before the second timer of the page fires.
  frame.srcdoc = isolatedHtmlPage(
    `${html}<script>setTimeout(()=>setTimeout(()=>parent.parent.postMessage(["done",""],"*"),300),0)</script>`,
  );
  document.body.append(frame);
  await done;
  return said;
}

it("runs the page's own scripts but gives them nothing to reach", async () => {
  document.cookie = "session=secret";
  localStorage.setItem("secret", "1");
  const address = JSON.stringify(location.origin);
  const said = await run(`<canvas id="c"></canvas><script>
    ${report("works", `c.getContext("2d") && "yes"`)}
    ${report("cookie", "document.cookie")}
    ${report("storage", "localStorage.length")}
    ${report("app", "top.document.title")}
    ${report("fetch", `fetch(${address}).then(()=>"read")`)}
    ${report("image", `new Promise((ok,no)=>{const i=new Image();i.onload=()=>ok("read");i.onerror=no;i.src=${address}+"/favicon.ico"})`)}
    ${report("webrtc", "new RTCPeerConnection()")}
    ${report("popup", `window.open("about:blank") ?? Promise.reject()`)}
  </script>`);
  expect(said).toEqual({
    works: "yes",
    cookie: "blocked",
    storage: "blocked",
    app: "blocked",
    fetch: "blocked",
    image: "blocked",
    webrtc: "blocked",
    popup: "blocked",
    done: "",
  });
});

it.each([
  ["written in the page", `<iframe srcdoc="${escaped}"></iframe>`],
  [
    "made by a script",
    `<script>const f=document.createElement("iframe");f.srcdoc=${inScript};document.body.append(f)</script>`,
  ],
  [
    "in a closed shadow root",
    `<div id="d"></div><script>const f=document.createElement("iframe");f.srcdoc=${inScript};d.attachShadow({mode:"closed"}).append(f)</script>`,
  ],
  [
    "in a declared shadow root",
    `<div><template shadowrootmode="closed"><iframe srcdoc="${escaped}"></iframe></template></div>`,
  ],
  [
    "after replacing what the guard uses",
    `<script>Element.prototype.remove=Document.prototype.querySelector=()=>null;MutationObserver.prototype.observe=()=>{}</script><iframe srcdoc="${escaped}"></iframe>`,
  ],
])("stops a frame %s, which would bring WebRTC back", async (_, html) => {
  expect(await run(html)).toEqual({ done: "" });
});
