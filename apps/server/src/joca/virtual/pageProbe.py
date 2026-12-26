"""For `page.test.ts`: runs page.raw.py against a real headless Chrome over a real debugging pipe,
on pages of its own, and prints as JSON what was read and what the page then got."""

import http.server
import importlib.util
import json
import os
import shutil
import sys
import tempfile
import threading
import time
from importlib.machinery import SourceFileLoader

SOURCE, CHROME = sys.argv[1], sys.argv[2]
# The vault's way of finding a password on a page, as the server sends it.
SEARCH = sys.stdin.read()
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_loader("page", SourceFileLoader("page", SOURCE))
page = importlib.util.module_from_spec(spec)
spec.loader.exec_module(page)

PAGES = {}


class Handler(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = PAGES.get(self.path, "<p>ok").replace("{port}", str(PORT)).encode()
        self.send_response(200)
        self.send_header("content-type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


# What any frame clicks or is sent reaches the top page, which keeps it.
LOG = """<script>
addEventListener('message', e => { if (e.data && e.data.c) (window.log = window.log || []).push(e.data.c); else if (e.data === 'ready') window.ready = (window.ready || 0) + 1 })
addEventListener('click', e => top.postMessage({c: (e.target.id || e.target.textContent).trim()}, '*'), true)
addEventListener('keydown', e => top.postMessage({c: e.key}, '*'), true)
</script>"""


def document(body, scroll=0, height=3000):
    ready = f"<script>addEventListener('load', () => {{ scrollTo(0, {scroll}); top.postMessage('ready', '*') }})</script>"
    return f'<body style="margin:0;height:{height}px">{LOG}{body}{ready}</body>'


def buttons(*names, scroll=300, top=20):
    """One button every 300 px, so that only the scroll says which one is at a point."""
    body = "".join(
        f'<button id="{name}" style="position:absolute;left:40px;top:{top + i * 300}px;width:200px;height:40px">{name}</button>'
        for i, name in enumerate(names)
    )
    return document(body, scroll)


def frame(host, path, top, style="", height=300):
    return f'<iframe src="http://{host}:{{port}}{path}" style="position:absolute;left:0;top:{top}px;width:600px;height:{height}px;border:0;{style}"></iframe>'


# Descriptors 3 and 4 are where the browser looks for the pipe: keep our own ends above them.
spare = []
while not spare or spare[-1] < 4:
    spare.append(os.open(os.devnull, os.O_RDONLY))
commands, send = os.pipe()
receive, answers = os.pipe()
os.dup2(commands, 3)
os.dup2(answers, 4)
profile = tempfile.mkdtemp()
flags = [
    CHROME,
    "--headless=new",
    "--remote-debugging-pipe",
    f"--user-data-dir={profile}",
    "--no-first-run",
    "--no-default-browser-check",
    # A Mac would otherwise wait for someone to open its keychain.
    "--use-mock-keychain",
    "--password-store=basic",
    # The made-up hosts are this machine: a proxy would not know them.
    "--no-proxy-server",
    "--no-sandbox",  # only these local pages are opened, and a CI runner may have no sandbox
    "--disable-gpu",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-sync",
    "--window-size=1280,800",
    "--host-resolver-rules=MAP *.test 127.0.0.1",
    "about:blank",
]
if os.name == "nt":
    # Windows gets one command line, not a list.
    flags = [f'"{one}"' if " " in one else one for one in flags]
browser = os.spawnv(os.P_NOWAIT, CHROME, flags)
# The browser has its copies. Closing ours makes it leave when this program does.
for end in {3, 4, commands, answers, *spare}:
    try:
        os.close(end)
    except OSError:
        pass

# Only now: on Linux and Mac an earlier socket would sit on descriptor 3 and be lost to the pipe.
server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
PORT = server.server_port
threading.Thread(target=server.serve_forever, daemon=True).start()

p = page.Page(send, receive)
page.MARKER = os.path.join(profile, "filled")


def js(expression):
    return p.value(p.tab()[0], expression)


def until(expression):
    for _ in range(100):
        if found := js(expression):
            return found
        time.sleep(0.05)
    return js(expression)


def go(path, html, frames=1):
    """Opens a page and waits until it and its frames are scrolled into place."""
    # Says where it was, should it fail.
    print(f"step {path}", file=sys.stderr, flush=True)
    PAGES[path] = html
    p.goto({"url": f"http://a.test:{PORT}{path}"})
    until(f"window.ready === {frames}")
    # The browser routes input to another site's frame only once it has drawn it.
    time.sleep(0.3)


def got():
    """What the page got since the last time it was asked."""
    found = until("(window.log || []).join(',')")
    js("window.log = []")
    return found


def press(target):
    """What was read at the target, and what the click then reached."""
    try:
        aimed = p.aim(target)
        p.press(aimed)
    except (ValueError, RuntimeError) as error:
        return f"refused: {error}"
    return f"{aimed['label']} -> {got()}"


def at(x, y):
    return press({"x": x, "y": y})


def ref(name):
    found = {line.split('"')[1]: int(line[1 : line.index("]")]) for line in p.look()["text"].splitlines() if line.startswith("[")}
    return press({"ref": found[name]})


def element(name):
    session = p.tab()[0]
    made = p.call("Runtime.evaluate", {"expression": f"document.getElementById('{name}')"}, session)
    return p.describe(session, objectId=made["result"]["objectId"])["backendNodeId"]


def refused(function):
    try:
        function()
    except (ValueError, RuntimeError) as error:
        return str(error)
    return ""


def run():
    seen = {}
    go("/one", buttons("a300", "a600", "a900", top=300))
    seen["scrolled page, point"] = at(100, 320)
    seen["scrolled page, ref"] = ref("a900")

    p.wheel({"down": 3})
    time.sleep(0.5)
    p.call("DOM.focus", {"backendNodeId": element("a900")}, p.tab()[0])
    js("window.log = []")
    aimed = p.aim({"focused": True})
    p.keys({"keys": "Return", "seen": aimed["seen"]})
    seen["scrolled page, Enter"] = f"{aimed['label']} -> {got()}"

    PAGES["/in"] = buttons("s0", "s300", "s600")
    go("/two", document(frame("a.test", "/in", 500), 400), 2)
    seen["scrolled frame"] = at(100, 140)

    go("/three", document(frame("b.test", "/in", 500), 400), 2)
    seen["other site's frame"] = at(100, 140)

    PAGES["/mid"] = document(frame("c.test", "/in", 300), 200)
    go("/four", document(frame("b.test", "/mid", 500, height=500), 400), 3)
    seen["frame in a frame"] = at(100, 240)

    PAGES["/still"] = buttons("h20", scroll=0)
    go("/five", document(frame("b.test", "/still", 100, "zoom:1.5;", height=400)), 2)
    seen["zoomed frame"] = at(150, 210)

    button = '<button id="Continuar" style="position:absolute;left:40px;top:40px;width:200px;height:40px">Continuar</button>'
    swap = "<script>addEventListener('mousemove', () => { const b = document.querySelector('button'); b.id = b.textContent = %s })</script>"
    go("/six", document(button + swap % "'Pagar'"))
    seen["swapped under the pointer"] = at(100, 60)

    go("/seven", document(button + swap % "b.textContent === 'Pagar' ? 'Continuar' : 'Pagar'"))
    answer = at(100, 60)
    time.sleep(0.2)
    seen["changing under the pointer"] = f"{answer.startswith('refused: the page changed')} -> {js('(window.log || []).join()')}"

    go("/eight", "<!doctype html>" + document('<label style="position:absolute;left:0;top:40px;width:300px;height:40px"><input type="checkbox"> Aceito os termos</label>'))
    seen["a label's words"] = p.aim({"x": 100, "y": 50})["label"]

    go("/nine", document('<a href="#" style="position:absolute;left:0;top:40px;width:40px;height:40px;display:block"></a>'))
    seen["a link to nowhere"] = p.aim({"x": 20, "y": 60})["to"]

    go("/ten", document('<div id="item" tabindex="0">uma mensagem</div>'))
    p.call("DOM.focus", {"backendNodeId": element("item")}, p.tab()[0])
    js("window.log = []")
    seen["Delete nobody was asked about"] = refused(lambda: p.keys({"keys": "Delete"}))
    aimed = p.aim({"focused": True})
    p.keys({"keys": "Delete", "seen": aimed["seen"]})
    seen["Delete"] = got()

    seen["a backslash in a file address"] = refused(lambda: page.address("file:///home/assistant/Shared/..\\chromium/Default/"))

    icon = '<svg width="20" height="20"><rect width="20" height="20"/></svg>'

    def at_row(row, html):
        return f'<div style="position:absolute;left:0;top:{row * 60}px">{html}</div>'

    box = '<input style="width:200px;height:40px" {}>'
    button = f'<button style="width:40px;height:40px">{icon}</button>'
    link = '<a href="{}" style="display:block;width:40px;height:40px">{}</a>'
    go("/twelve", "<!doctype html>" + document(
        at_row(0, f'<form action="/faturas/3" method="post"><input type="hidden" name="_method" value="DELETE">{button}</form>')
        + at_row(1, link.format("#!", icon))
        + at_row(2, f'<form method="post">{box.format("id=caixa")}{button}</form>')
        + at_row(3, f'<form action="/pesquisa">{button}</form>')
        + at_row(4, link.format("/outra", '<img src="/x.png" width="40" height="40">'))
        + at_row(5, box.format(""))
        + at_row(6, link.format("/faturas/3", icon).replace("<a ", '<a data-method="delete" '))
        + at_row(7, link.format("/faturas/3", icon).replace("<a ", '<a hx-delete="/faturas/3" ')),
        height=600,
    ))
    presses = {}

    def note(name, aimed, **press):
        presses[name] = {**aimed, "press": press or {"action": "click"}}

    for row, name in enumerate(["a Laravel delete", "a link to #!"]):
        note(name, p.aim({"x": 20, "y": row * 60 + 20}))
    for row, name in [(3, "a search's magnifier"), (4, "a link with only a picture"), (5, "a box"), (6, "a Rails link that deletes"), (7, "an htmx link that deletes")]:
        note(name, p.aim({"x": 20, "y": row * 60 + 20}))
    p.call("DOM.focus", {"backendNodeId": element("caixa")}, p.tab()[0])
    note("Enter by a button with only an icon", p.aim({"focused": True}), action="press_key", key="Enter")

    tick = '<input type="checkbox" id="marca" style="width:40px;height:40px">'
    go("/busca", "<!doctype html>" + document(
        at_row(0, f'<form role="search" action="/busca">{button}</form>')
        + at_row(1, f'<form action="/busca"><input type="search" style="width:200px;height:40px">{button}</form>')
        + at_row(2, f'<form action="/faturas/3" method="post"><input type="hidden" name="_method" value="DELETE">{tick}<button>Apagar</button></form>')
        + at_row(3, f'<form action="/busca"><input type="search" style="width:200px;height:40px">{button.replace("<button", '<button name="delete" value="3"', 1)}</form>'),
        height=600,
    ))
    note("a search's magnifier to its own page", p.aim({"x": 20, "y": 20}))
    note("a magnifier beside a search field", p.aim({"x": 220, "y": 80}))
    note("an icon with a name of its own beside a search field", p.aim({"x": 220, "y": 200}))
    p.call("DOM.focus", {"backendNodeId": element("marca")}, p.tab()[0])
    note("space on a checkbox", p.aim({"focused": True}), action="press_key", key="space")
    note("Enter on a checkbox", p.aim({"focused": True}), action="press_key", key="Enter")
    seen["presses"] = presses

    PAGES["/x/base"] = '<base href="/">' + document(at_row(0, link.format("#!", icon)))
    go("/x/base", PAGES["/x/base"])
    note("a link to #! under a base", p.aim({"x": 20, "y": 20}))

    PAGES["/pagar"] = buttons("Pagar", scroll=0)
    go("/muda", document(frame("b.test", "/pagar", 0)), 2)
    aimed = p.aim({"x": 100, "y": 40})
    js(f"window.ready = 0; document.querySelector('iframe').src = 'http://c.test:{PORT}/pagar'")
    until("window.ready === 1")
    time.sleep(0.3)
    why = refused(lambda: p.press(aimed))
    seen["a frame that moved to another site"] = f"{aimed['label']} -> {'refused' if why.startswith('the page changed') else why}"

    go("/eleven", document("<p>A tua palavra-passe: Hunter2-only-a-test</p>"))
    seen["before reseal"] = p.sealed()
    p.handle({"op": "reseal", "search": SEARCH, "filled": [{"password": "Hunter2-only-a-test", "origin": "https://a.test"}]})
    seen["after reseal"] = p.sealed()
    return seen


try:
    print(json.dumps(run()))
finally:
    try:
        p.call("Browser.close", seconds=5)
        os.waitpid(browser, 0)
    except Exception:
        pass
    shutil.rmtree(profile, ignore_errors=True)
