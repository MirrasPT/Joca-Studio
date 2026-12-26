"""What the assistant does with its screen, through the browser's control channel: a pipe only
this process holds. Input goes to the page alone, so the browser's own menus and developer tools are
out of its reach. The person uses the whole screen instead (session.py)."""

import hashlib
import json
import math
import os
import posixpath
import queue
import re
import threading
import time
from urllib.parse import unquote, urlsplit

HOME = "/home/assistant"
# Sites the vault typed a password on that have not been seen clean since (names, never a value).
MARKER = f"{HOME}/.joca-filled"
# What `open` accepts: the web, and the folders meant to be opened.
FILES = (f"{HOME}/Shared", f"{HOME}/Downloads")
# Saved files that are only shown. A page saved there could send things in the user's name.
SHOWN = tuple(
    ".pdf .png .jpg .jpeg .gif .webp .bmp .txt .csv .md .json .log .mp4 .webm .mp3 .wav .ogg".split()
)
MAX_TEXT = 12_000
CONTROLS = frozenset(
    "button link textbox searchbox combobox checkbox radio switch menuitem menuitemcheckbox "
    "menuitemradio tab option slider spinbutton treeitem".split()
)
WORDS = frozenset(("StaticText", "heading"))
# Where one writes: clicking one of these presses nothing.
FIELDS = frozenset(("textbox", "searchbox", "combobox", "spinbutton"))
# Keys that act on the page. No modifier that reaches the browser itself.
KEYS = {
    "Return": ("Enter", 13, "\r"),
    "Enter": ("Enter", 13, "\r"),
    "Tab": ("Tab", 9, ""),
    "Escape": ("Escape", 27, ""),
    "Backspace": ("Backspace", 8, ""),
    "Delete": ("Delete", 46, ""),
    "Up": ("ArrowUp", 38, ""),
    "Down": ("ArrowDown", 40, ""),
    "Left": ("ArrowLeft", 37, ""),
    "Right": ("ArrowRight", 39, ""),
    "PageUp": ("PageUp", 33, ""),
    "PageDown": ("PageDown", 34, ""),
    "Home": ("Home", 36, ""),
    "End": ("End", 35, ""),
    "space": (" ", 32, " "),
}
MODIFIERS = {"shift": 8, "ctrl": 2}
# Where pressing something leads: the link's address, or where its form is sent. Enter in a field
# presses the form's own button, so that one is what the person is asked about. Of a form, also how
# it is sent: a Laravel or Rails app takes `_method` for the method, and whether it is a search.
# `box`: the keyboard is on a checkbox, which the space bar only ticks.
PRESSED = """function (entering) {
  const at = this.nodeType === 1 ? this : this.parentElement;
  if (!at) return {};
  const frame = String(at.ownerDocument.location.href);
  const full = (address) => { try { return new URL(address, at.ownerDocument.baseURI).href; } catch { return address; } };
  const link = at.closest("a[href], area[href]");
  if (link) {
    const href = link.getAttribute("href");
    // "#" and nothing lead nowhere one can read.
    if (/^\\s*#?\\s*$/.test(href)) return { frame };
    // "#!" is the page itself, also where a <base> would send it elsewhere.
    const to = /^\\s*#/.test(href) ? new URL(href, frame).href : full(href);
    // Rails and htmx send a link as a form, with the method in an attribute.
    const deletes = link.hasAttribute("hx-delete") || link.hasAttribute("data-hx-delete");
    const sent = deletes ? "delete" : link.getAttribute("data-turbo-method") || link.getAttribute("data-method");
    return sent ? { frame, to, submits: true, method: sent.trim().toLowerCase(), ownAction: true } : { frame, to };
  }
  let button = at.closest("button, input[type=submit], input[type=image]");
  let label = "";
  let form = button && /^(submit|image)$/.test(button.type) ? button.form : null;
  if (!button && entering && at.tagName === "INPUT" && !/^(button|reset|file)$/.test(at.type)) {
    form = at.form;
    button = form && [...at.getRootNode().querySelectorAll("button, input")]
      .find((one) => one.form === form && /^(submit|image)$/.test(one.type));
    if (button) label = button.getAttribute("aria-label") || button.innerText || button.value || "";
  }
  if (!form) return { frame };
  // Read as attributes: a field named "action" would stand in for the property.
  const action = (button && button.getAttribute("formaction")) || form.getAttribute("action") || "";
  const sent = (button && button.getAttribute("formmethod")) || form.getAttribute("method") || "get";
  const deletes = [...(button || at).getRootNode().querySelectorAll('[name="_method" i]')].some(
    (one) => one.form === form && (one === button || !/^(submit|image|button|reset)$/.test(one.type)) &&
      /^\\s*delete\\s*$/i.test(one.value),
  );
  // A button with a name or a script of its own does more than search.
  const search = !(button && (button.getAttribute("name") || button.hasAttribute("onclick"))) &&
    (!!Element.prototype.closest.call(form, '[role="search" i]') ||
      [...form.getRootNode().querySelectorAll("input")].some((one) => one.form === form && one.type === "search"));
  return {
    frame,
    label,
    search,
    box: !!entering && at.tagName === "INPUT" && at.type === "checkbox",
    to: action ? full(action) : frame,
    submits: true,
    method: deletes ? "delete" : sent.trim().toLowerCase(),
    ownAction: action.trim() !== "",
  };
}"""
ACTIVE = "function () { return this.activeElement; }"
# Whether the browser's own pointer is on the node and on nothing inside it: what was read is what a
# click would reach. Not a bare ":hover": on a page without a doctype that one matches links only.
HOVERED = """function () {
  const at = this.nodeType === 1 ? this : this.parentElement || this.getRootNode().host;
  if (!at || !at.matches(":is(*):hover")) return false;
  const deeper = at.querySelector(":is(*):hover");
  // A label under the pointer lights up its control too.
  return !deeper || deeper === at.closest("label")?.control;
}"""
# What is written on something the browser gives no name to: a label, a plain box. Never a whole page.
WRITTEN = """function () {
  const text = String((this.nodeType === 3 ? this.data : this.innerText) || "").trim();
  const page = this === this.ownerDocument.body || this === this.ownerDocument.documentElement;
  return page || text.length > 80 ? "" : text;
}"""
MISSED = (
    "the page changed, or what is there cannot be read: look again, or ask the user to take "
    "control of your screen"
)
# Keys that press, or delete, whatever has the keyboard: they go only to what `aim` read.
PRESSING = ("Return", "Enter", "space", "Delete", "Backspace")
FRAMES = ("IFRAME", "FRAME", "OBJECT", "EMBED")
UNREADABLE = (
    "what is there cannot be read (a frame or a plug-in), so it is not pressed: "
    "ask the user to take control of your screen"
)


# The vault's fill, as the app's browser writes it (`cofre/navegador/preencherLogin.ts`): the main
# frame only, and the origin checked in the same step that writes.
WRITE = """function (origin, username, password) {
  if (location.origin !== origin) return "origin";
  const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  const visible = (input) => !input.disabled && input.getClientRects().length > 0;
  const passwords = (root) =>
    Array.from(root.querySelectorAll('input[type="password"]')).filter(visible);
  const write = (input, value) => {
    input.focus();
    native.set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const at = document.activeElement;
  const focused = at instanceof HTMLInputElement ? at : null;
  const near = focused && focused.form ? passwords(focused.form) : [];
  const found = near.length > 0 ? near : passwords(document);
  const field =
    (focused && focused.type === "password" && found.includes(focused) ? focused : undefined) ||
    found.find((input) => input.autocomplete !== "new-password") || found[0];
  if (!field) return "field";
  // Where it could be sent: never in clear.
  const form = field.form;
  const targets = form
    ? [form.getAttribute("action") || "", ...Array.from(document.querySelectorAll("[formaction]"))
        .filter((button) => button.form === form)
        .map((button) => button.getAttribute("formaction"))]
    : [];
  for (const target of targets) {
    const protocol = new URL(target, document.baseURI).protocol;
    if (protocol !== "https:" && protocol !== "javascript:") return "clear";
  }
  const before = Array.from((form || document).querySelectorAll("input")).filter((input) =>
    ["text", "email", "tel"].includes(input.type) && visible(input) &&
    Boolean(input.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING));
  const user =
    before.findLast((input) => /\\busername\\b|\\bemail\\b/.test(input.autocomplete)) || before.at(-1);
  if (user && username !== "") write(user, username);
  // The browser then never puts it back when the page returns.
  field.autocomplete = "off";
  write(field, password);
  return "filled";
}"""
SEALED = (
    "the vault typed a password on this screen: text and pictures stay off while that page is "
    "open or shows it. Send the form (Enter, or click its button); if no new page loads, open "
    "the page you need"
)


def filled_sites():
    try:
        with open(MARKER) as file:
            return [str(one) for one in json.load(file)]
    except (OSError, ValueError, TypeError):
        return []


def keep_sites(sites):
    if not sites:
        try:
            os.unlink(MARKER)
        except FileNotFoundError:
            pass
        return
    with open(MARKER, "w") as file:
        json.dump(sorted(set(sites)), file)


def mark(*read):
    """What `aim` read, in short: a press carries it and is refused once it no longer holds."""
    return hashlib.sha256(json.dumps(read).encode()).hexdigest()[:24]


def opens_file(url):
    """Whether a file: address is one of the shared or downloaded folders, or a file only shown."""
    parts = urlsplit(url)
    # The browser reads a backslash as a slash: "Shared/..\\x" would leave Shared.
    if parts.netloc or "\\" in unquote(url) or not re.fullmatch(r"\S+", url):
        return False
    path = posixpath.normpath(unquote(parts.path))
    if not any(path == folder or path.startswith(folder + "/") for folder in FILES):
        return False
    return parts.path.endswith("/") or path in FILES or path.lower().endswith(SHOWN)


def framed(model, x, y):
    """A point of the window in a frame's own pixels: the frame may be zoomed, scaled or turned."""
    box, edge = model["content"], model["border"]
    across = (box[2] - box[0], box[3] - box[1])
    down = (box[6] - box[0], box[7] - box[1])
    area = across[0] * down[1] - across[1] * down[0]
    if not area:
        raise ValueError(UNREADABLE)
    dx, dy = x - box[0], y - box[1]
    width = model["width"] * math.hypot(*across) / math.dist(edge[0:2], edge[2:4])
    height = model["height"] * math.hypot(*down) / math.dist(edge[0:2], edge[6:8])
    right = (dx * down[1] - dy * down[0]) / area
    low = (across[0] * dy - across[1] * dx) / area
    return right * width, low * height


def said(node, field="name"):
    return str(node.get(field, {}).get("value", "")).strip()


def writable(node):
    """Whether one writes in an accessibility node, as the browser itself has it."""
    found = {one["name"]: one.get("value", {}).get("value") for one in node.get("properties", [])}
    return bool(found.get("editable")) and not found.get("readonly")


def address(url):
    """The address as it may be opened, or an error that says what may."""
    if url == "about:blank" or re.fullmatch(r"https?://\S+", url):
        return url
    if urlsplit(url).scheme == "file" and opens_file(url):
        return url
    raise ValueError(
        "only web addresses, and documents or pictures in Shared or Downloads, can be opened"
    )


class Page:
    def __init__(self, send, receive):
        self.send = send
        self.sent = 0
        self.replies = queue.Queue()
        self.attached = {}
        self.refs = {}
        # (session, message) of a dialog the page is showing: nothing else answers meanwhile.
        self.dialog = None
        # What the vault typed in this browser, and into which document. In memory only.
        self.filled = []
        # How a page is searched for one of those passwords, as the server sent it.
        self.search = ""
        threading.Thread(target=self.read, args=(receive,), daemon=True).start()

    def read(self, receive):
        pending = b""
        while chunk := os.read(receive, 65536):
            pending += chunk
            *messages, pending = pending.split(b"\0")
            for raw in messages:
                message = json.loads(raw)
                if "id" in message:
                    self.replies.put(message)
                elif message.get("method") == "Page.javascriptDialogOpening":
                    self.dialog = (message.get("sessionId"), str(message["params"].get("message", "")))
                elif message.get("method") == "Page.javascriptDialogClosed":
                    self.dialog = None

    def call(self, method, params=None, session=None, seconds=20):
        self.sent += 1
        message = {"id": self.sent, "method": method, "params": params or {}}
        if session:
            message["sessionId"] = session
        data = json.dumps(message).encode() + b"\0"
        while data:
            data = data[os.write(self.send, data) :]
        end = time.monotonic() + seconds
        while True:
            try:
                reply = self.replies.get(timeout=max(0.1, end - time.monotonic()))
            except queue.Empty:
                raise RuntimeError("the page did not answer") from None
            # A late reply to a call that had already timed out is dropped.
            if reply["id"] == self.sent:
                break
        if "error" in reply:
            raise RuntimeError(str(reply["error"].get("message", "the browser refused"))[:200])
        return reply["result"]

    def value(self, session, expression):
        found = self.call("Runtime.evaluate", {"expression": expression, "returnByValue": True}, session)
        return found["result"].get("value")

    def attach(self, target):
        session = self.attached.get(target)
        if session is None:
            session = self.call(
                "Target.attachToTarget", {"targetId": target, "flatten": True}
            )["sessionId"]
            self.call("Page.enable", session=session)
            self.attached[target] = session
        return session

    def main_frame(self, session):
        return self.call("Page.getFrameTree", session=session)["frameTree"]["frame"]

    def world(self, session, function, *arguments, seconds=10):
        """Runs `function` in a world of its own on the main frame: the page's scripts, and
        anything they replaced, are out of it."""
        context = self.call(
            "Page.createIsolatedWorld",
            {"frameId": self.main_frame(session)["id"], "worldName": "joca-vault"},
            session,
        )["executionContextId"]
        done = self.call(
            "Runtime.callFunctionOn",
            {
                "functionDeclaration": function,
                "executionContextId": context,
                "arguments": [{"value": one} for one in arguments],
                "awaitPromise": True,
                "returnByValue": True,
            },
            session,
            seconds,
        )
        if "exceptionDetails" in done:
            raise RuntimeError("the page did not say")
        return done["result"].get("value")

    def sealed(self):
        """Whether the page may not be read or pictured: what the vault typed may be showing.
        Anything it cannot find out counts as showing."""
        if not self.filled:
            return False
        if self.dialog:
            return True
        try:
            targets = self.call("Target.getTargets")["targetInfos"]
            open_now = {
                self.main_frame(self.attach(one["targetId"]))["loaderId"]
                for one in targets
                if one["type"] == "page"
            }
            if any(one["document"] in open_now for one in self.filled):
                return True
            session = self.tab()[0]
            here = self.main_frame(session).get("securityOrigin")
            for one in self.filled:
                if self.world(session, self.search, one["password"], seconds=5) != "limpo":
                    # A restart must not bring back a page that shows it.
                    keep_sites([*filled_sites(), here])
                    return True
            # Seen clean on its own site: a restart has nothing to clear there.
            keep_sites([site for site in filled_sites() if site != here])
        except RuntimeError:
            return True
        return False

    def tab(self):
        """The tab the window shows: (session, address, title)."""
        targets = [t for t in self.call("Target.getTargets")["targetInfos"] if t["type"] == "page"]
        if not targets:
            made = self.call("Target.createTarget", {"url": "about:blank"})
            targets = [{"targetId": made["targetId"], "url": "about:blank", "title": ""}]
        shown = None
        for target in targets:
            session = self.attach(target["targetId"])
            found = (session, target["url"], target["title"])
            if self.dialog:
                if self.dialog[0] == session:
                    return found
            elif self.value(session, "document.visibilityState") == "visible":
                shown = found
        return shown or found

    def settle(self, session, seconds):
        """Waits for what an action started to finish loading."""
        end = time.monotonic() + seconds
        time.sleep(0.3)
        while time.monotonic() < end and not self.dialog:
            try:
                if self.value(session, "document.readyState") == "complete":
                    return
            except RuntimeError:
                pass  # between two pages
            time.sleep(0.2)

    def where(self):
        _, url, title = self.tab()
        return {"url": url, "title": title}

    def look(self):
        session, url, title = self.tab()
        if self.dialog:
            # After the vault typed here, what a page puts in a dialog is not repeated.
            about = "" if self.filled else f': "{self.dialog[1][:500]}"'
            text = f"A dialog is open{about}. Press Escape to dismiss it, or Return to accept it."
            return {"url": url, "title": title, "text": text}
        frames = []

        def walk(tree):
            frames.append(tree["frame"]["id"])
            for child in tree.get("childFrames", []):
                walk(child)

        walk(self.call("Page.getFrameTree", session=session)["frameTree"])
        sealed = self.sealed()
        self.refs = {}
        lines = []
        size = 0
        previous = ""
        for frame in frames:
            try:
                nodes = self.call("Accessibility.getFullAXTree", {"frameId": frame}, session)["nodes"]
            except RuntimeError:
                continue  # a frame from another site runs apart: the picture still shows it
            for node in nodes:
                role = said(node, "role")
                name = said(node)
                if node.get("ignored") or "backendDOMNodeId" not in node:
                    continue
                if role in CONTROLS:
                    ref = len(self.refs) + 1
                    self.refs[ref] = node["backendDOMNodeId"]
                    line = f'[{ref}] {role} "{name[:120]}"'
                    # A password field comes masked from the browser itself.
                    if not sealed and (written := said(node, "value")):
                        line += f' = "{written[:120]}"'
                elif not sealed and role in WORDS and name and name != previous:
                    line = name[:300]
                else:
                    continue
                previous = name
                lines.append(line)
                size += len(line) + 1
                if size > MAX_TEXT:
                    lines.append("(the page goes on: scroll, or use the picture)")
                    break
            if size > MAX_TEXT:
                break
        if not sealed and self.sealed():
            raise RuntimeError("the page changed while it was read: look again")
        if sealed:
            lines.insert(0, f"({SEALED}.)")
        return {"url": url, "title": title, "text": "\n".join(lines)}

    def picture(self):
        session, url, title = self.tab()
        if self.dialog:
            raise RuntimeError("a dialog is open: use look to read it")
        if self.sealed():
            raise ValueError(SEALED)
        view = self.call("Page.getLayoutMetrics", session=session)["cssVisualViewport"]
        shot = self.call("Page.captureScreenshot", {"format": "jpeg", "quality": 70}, session)
        if self.sealed():
            raise ValueError(SEALED)
        return {
            "jpeg": shot["data"],
            "width": int(view["clientWidth"]),
            "height": int(view["clientHeight"]),
            "url": url,
            "title": title,
        }

    def describe(self, session, **which):
        return self.call("DOM.describeNode", {**which, "depth": 1, "pierce": True}, session)["node"]

    def on(self, session, node, function, *arguments, value=True):
        """Runs `function` with the node as `this`."""
        holder = self.call("DOM.resolveNode", {"backendNodeId": node}, session)["object"]["objectId"]
        found = self.call(
            "Runtime.callFunctionOn",
            {
                "objectId": holder,
                "functionDeclaration": function,
                "arguments": [{"value": one} for one in arguments],
                "returnByValue": value,
            },
            session,
        )["result"]
        return found.get("value" if value else "objectId")

    def frame(self, frame, opened):
        """A frame of another site runs apart, with its own channel; `opened` is closed after."""
        try:
            session = self.call("Target.attachToTarget", {"targetId": frame, "flatten": True})
        except RuntimeError:
            raise ValueError(UNREADABLE) from None
        opened.append(session["sessionId"])
        return session["sessionId"]

    def under(self, session, x, y, opened):
        """(frame, session, node) at a point of the window, into the frames of other sites."""
        frame = ""
        for _ in range(5):
            # The browser looks from the top of the document, a click from the top of the window.
            view = self.call("Page.getLayoutMetrics", session=session)["cssLayoutViewport"]
            place = {"x": int(x + view["pageX"]), "y": int(y + view["pageY"])}
            found = self.call("DOM.getNodeForLocation", place, session)
            node = found["backendNodeId"]
            seen = self.describe(session, backendNodeId=node)
            if seen["nodeName"] not in FRAMES or "contentDocument" in seen:
                return frame, session, node
            frame = seen.get("frameId", "")
            box = self.call("DOM.getBoxModel", {"backendNodeId": node}, session)["model"]
            x, y = framed(box, x, y)
            session = self.frame(frame, opened)
        raise ValueError(UNREADABLE)

    def keyboard(self, session, opened):
        """(frame, session, node) of what has the keyboard, through shadow trees and frames."""

        def document(session):
            found = self.call("Runtime.evaluate", {"expression": "document.activeElement"}, session)
            return found["result"].get("objectId")

        frame = ""
        holder = document(session)
        for _ in range(20):
            if not holder:
                return None
            seen = self.describe(session, objectId=holder)
            inner = None
            for root in seen.get("shadowRoots", []):
                if root.get("shadowRootType") != "user-agent":
                    inner = self.on(session, root["backendNodeId"], ACTIVE, value=False)
            if not inner and seen["nodeName"] in FRAMES:
                if "contentDocument" in seen:
                    inside = seen["contentDocument"]["backendNodeId"]
                    inner = self.on(session, inside, ACTIVE, value=False)
                else:
                    frame = seen.get("frameId", "")
                    session = self.frame(frame, opened)
                    holder = document(session)
                    continue
            if not inner:
                return frame, session, seen["backendNodeId"]
            holder = inner
        raise ValueError(UNREADABLE)

    def pressing(self, url, place=None):
        """What pressing the point `place` would do, or what has the keyboard when there is none."""
        session = self.tab()[0]
        opened = []
        try:
            if place:
                # The pointer goes there first, as for a click: what a page puts under it then is
                # what gets read.
                event = {"type": "mouseMoved", "x": place[0], "y": place[1]}
                self.call("Input.dispatchMouseEvent", event, session)
                found = self.under(session, *place, opened)
                if not self.on(found[1], found[2], HOVERED):
                    raise ValueError(MISSED)
            else:
                found = self.keyboard(session, opened)
            if not found:
                return {"label": "", "field": False, "seen": mark(url)}
            frame, inside, node = found
            control = self.control(inside, node)
            leads = self.on(inside, node, PRESSED, place is None) or {}
            label = str(leads.get("label") or "").strip()
            # A box keeps its name under a button that only has a symbol.
            if not any(one.isalnum() for one in label):
                label = f"{control['label']} {label}".strip()
            label = label[:200]
            box = {"box": control["label"][:200]} if leads.get("box") is True else {}
            search = leads.get("search") is True
            to = str(leads.get("to") or "")[:2_000]
            where = str(leads.get("frame") or "")
            method = str(leads.get("method") or "")[:20]
            if to.startswith("file:") and not opens_file(to):
                raise ValueError("a page saved on the computer is not opened from here")
            return {
                "label": label,
                "field": control["field"],
                "editable": control["editable"],
                "to": to,
                "submits": leads.get("submits") is True,
                "method": method,
                "ownAction": leads.get("ownAction") is True,
                "search": search,
                **box,
                "frame": where[:2_000],
                "seen": mark(url, frame, where, node, label, to, method, control["editable"], search, box),
            }
        finally:
            for one in opened:
                try:
                    self.call("Target.detachFromTarget", {"sessionId": one})
                except RuntimeError:
                    pass  # the frame is already gone

    def control(self, session, node):
        """What the control under a click says, whether it is one to write in (`field`), and whether
        keys there only edit text (`editable`): the nearest control that holds the node."""
        nodes = self.call(
            "Accessibility.getPartialAXTree", {"backendNodeId": node, "fetchRelatives": True}, session
        )["nodes"]
        by_id = {one["nodeId"]: one for one in nodes}
        current = next((one for one in nodes if one.get("backendDOMNodeId") == node), None)
        first = said(current) if current else ""
        writes = bool(current) and writable(current)
        seen = 0
        while current and seen < 8:
            if (role := said(current, "role")) in CONTROLS:
                field = role in FIELDS
                return {"label": said(current)[:200], "field": field, "editable": writes and field}
            current = by_id.get(current.get("parentId"))
            seen += 1
        # A box made to write in, with no role of its own, is a field like any other. What is already
        # written in one is not its name.
        if not first and not writes:
            first = str(self.on(session, node, WRITTEN) or "")
        return {"label": first[:200], "field": writes, "editable": writes}

    def centre(self, session, node):
        try:
            self.call("DOM.scrollIntoViewIfNeeded", {"backendNodeId": node}, session)
            quad = self.call("DOM.getContentQuads", {"backendNodeId": node}, session)["quads"][0]
        except (RuntimeError, IndexError):
            raise ValueError("that control is gone or hidden: look again") from None
        return int(sum(quad[0::2]) / 4), int(sum(quad[1::2]) / 4)

    def aim(self, message):
        """Says what an action would press, before anything is pressed."""
        session, url, title = self.tab()
        where = {"url": url, "title": title}
        if self.dialog:
            said_there = self.dialog[1][:200]
            return {**where, "label": said_there, "dialog": True, "seen": mark("dialog", said_there)}
        if message.get("focused"):
            return {**where, **self.pressing(url)}
        if message.get("ref") is not None:
            node = self.refs.get(int(message["ref"]))
            if node is None:
                raise ValueError("no such control: look again")
            x, y = self.centre(session, node)
        else:
            x, y = int(message["x"]), int(message["y"])
        return {**where, **self.pressing(url, (x, y)), "x": x, "y": y}

    def focus(self, message):
        """Puts the keyboard on a control without clicking it."""
        session = self.tab()[0]
        node = self.refs.get(int(message["ref"]))
        if node is None:
            raise ValueError("no such control: look again")
        self.call("DOM.focus", {"backendNodeId": node}, session)
        return self.where()

    def press(self, message):
        """Clicks what `aim` described, and refuses when something else is there by now."""
        session, url, _ = self.tab()
        if self.dialog:
            # Only the dialog `aim` read, never one that opened since.
            if message["label"] != self.dialog[1][:200]:
                raise ValueError("a dialog opened: look again")
            self.call("Page.handleJavaScriptDialog", {"accept": True}, self.dialog[0])
            return self.where()
        x, y = int(message["x"]), int(message["y"])
        for count in range(1, 3 if message.get("count") == 2 else 2):
            # Read again before each click: the first of two may put something else there.
            there = self.pressing(url, (x, y))
            if there["seen"] != message.get("seen"):
                if count > 1:
                    break
                name = there["label"][:80]
                raise ValueError(f'the page changed, or something covers it ("{name}"): look again')
            # The pointer is there already: `pressing` moved it before reading.
            for kind in ("mousePressed", "mouseReleased"):
                event = {"type": kind, "x": x, "y": y, "button": "left", "clickCount": count}
                self.call("Input.dispatchMouseEvent", event, session)
        self.settle(session, 5)
        return self.where()

    def insert(self, message):
        session = self.tab()[0]
        self.call("Input.insertText", {"text": str(message["text"])}, session)
        return self.where()

    def keys(self, message):
        *held, name = str(message["keys"]).split("+")
        if self.dialog:
            if name not in ("Escape", "Return", "Enter"):
                raise ValueError("a dialog is open: Escape dismisses it, Return accepts it")
            if name != "Escape" and message.get("seen") != mark("dialog", self.dialog[1][:200]):
                raise ValueError("a dialog opened: look again")
            self.call("Page.handleJavaScriptDialog", {"accept": name != "Escape"}, self.dialog[0])
            return self.where()
        session, url, _ = self.tab()
        select_all = held == ["ctrl"] and name == "a"
        # shift+Delete is "cut": nothing here copies what a field holds, shown password included.
        cuts = held and name == "Delete"
        if not select_all and (cuts or name not in KEYS or any(one != "shift" for one in held)):
            raise ValueError("that key is not available: " + ", ".join(KEYS) + ", shift+Tab, ctrl+a")
        # The person was asked about what `aim` read, and about nothing else.
        if name in PRESSING and self.pressing(url)["seen"] != message.get("seen"):
            raise ValueError("what has the keyboard changed: look again")
        key, code, text = ("a", 65, "") if select_all else KEYS[name]
        event = {
            "key": key,
            "windowsVirtualKeyCode": code,
            "modifiers": sum(MODIFIERS[one] for one in held),
        }
        down = {**event, "type": "keyDown" if text else "rawKeyDown", "text": text}
        if select_all:
            down["commands"] = ["selectAll"]
        self.call("Input.dispatchKeyEvent", down, session)
        self.call("Input.dispatchKeyEvent", {**event, "type": "keyUp"}, session)
        self.settle(session, 5)
        return self.where()

    def wheel(self, message):
        session = self.tab()[0]
        view = self.call("Page.getLayoutMetrics", session=session)["cssVisualViewport"]
        steps = max(-50, min(50, int(message["down"])))
        event = {
            "type": "mouseWheel",
            "x": int(view["clientWidth"] / 2),
            "y": int(view["clientHeight"] / 2),
            "deltaX": 0,
            "deltaY": steps * 100,
        }
        self.call("Input.dispatchMouseEvent", event, session)
        time.sleep(0.3)
        return self.where()

    def goto(self, message):
        url = address(str(message["url"]))
        session = self.tab()[0]
        answer = self.call("Page.navigate", {"url": url}, session, seconds=40)
        if answer.get("errorText"):
            raise RuntimeError("could not open the page: " + str(answer["errorText"])[:120])
        self.settle(session, 15)
        return self.where()

    def back(self, _message):
        session = self.tab()[0]
        history = self.call("Page.getNavigationHistory", session=session)
        if history["currentIndex"] > 0:
            entry = history["entries"][history["currentIndex"] - 1]
            self.call("Page.navigateToHistoryEntry", {"entryId": entry["id"]}, session)
            self.settle(session, 10)
        return self.where()

    def signin_page(self, _message):
        """Where the vault would type: the site and the document, as the browser has them."""
        session, url, title = self.tab()
        frame = self.main_frame(session)
        return {
            "url": url,
            "title": title,
            "origin": frame.get("securityOrigin", ""),
            "document": frame["loaderId"],
        }

    def signin(self, message):
        """Types a vault login into the page `signin_page` saw, and only into that one."""
        session = self.tab()[0]
        if self.dialog:
            raise ValueError("a dialog is open: look first")
        frame = self.main_frame(session)
        origin = str(message["origin"])
        if frame["loaderId"] != message["document"] or frame.get("securityOrigin") != origin:
            raise ValueError("the page changed: look again")
        password = str(message["password"])
        self.search = str(message["search"])
        # Before it is written: what fails halfway may still have written it.
        before = filled_sites()
        keep_sites([*before, origin])
        written = {"password": password, "origin": origin, "document": frame["loaderId"]}
        self.filled.append(written)
        try:
            done = self.world(session, WRITE, origin, str(message["username"]), password)
        except Exception:
            # Nothing of it in the message: an error may repeat what it was given.
            raise RuntimeError("the page did not confirm the login was typed") from None
        if done != "filled":
            self.filled.remove(written)
            keep_sites(before)
        return {**self.where(), "done": done}

    def reseal(self, message):
        """What the vault had typed in this screen before it restarted: a page that shows it stays
        covered."""
        self.search = str(message["search"])
        for one in message["filled"]:
            typed = {"password": str(one["password"]), "origin": str(one["origin"])}
            self.filled.append({**typed, "document": None})
        return {}

    def forget(self, sites):
        """After a restart nothing knows the password any more: what such a site kept to show is
        cleared. Its cookies stay, so it stays signed in."""
        session = self.tab()[0]
        # A page that showed it may be in the cache too.
        self.call("Network.clearBrowserCache", session=session)
        for site in sites:
            self.call(
                "Storage.clearDataForOrigin",
                {
                    "origin": site,
                    "storageTypes": "local_storage,indexeddb,websql,file_systems,cache_storage,"
                    "service_workers",
                },
                session,
            )
        keep_sites([])

    def handle(self, message):
        op = message["op"]
        if op == "look":
            return self.look()
        if op == "picture":
            return self.picture()
        actions = {
            "aim": self.aim,
            "press": self.press,
            "focus": self.focus,
            "insert": self.insert,
            "keys": self.keys,
            "wheel": self.wheel,
            "goto": self.goto,
            "back": self.back,
            # Only this computer's server sends these three: they are not in the public commands.
            "signin-page": self.signin_page,
            "signin": self.signin,
            "reseal": self.reseal,
        }
        if op not in actions:
            raise ValueError("unknown command")
        return actions[op](message)
