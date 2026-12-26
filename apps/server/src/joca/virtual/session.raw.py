"""One assistant's screen. Runs inside its own sandbox, as its own user; JSON lines on stdin/stdout."""

import base64
import fcntl
import io
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import threading
import time

from PIL import ImageGrab

from egress import pipe
from page import Page, filled_sites

WIDTH, HEIGHT = 1280, 800
DISPLAY = ":0"
PROFILE = "/home/assistant/chromium"
PROXY_SOCKET = "/run/joca/proxy.sock"
CHROMIUM = (
    "chromium",
    f"--user-data-dir={PROFILE}",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-sync",
    "--disable-background-networking",
    "--disable-component-update",
    # No keyring in here: without this, saved logins do not survive a restart.
    "--password-store=basic",
    "--disable-dev-shm-usage",
    "--disable-gpu",
    # A separate GPU process crashes under its sandbox on this kernel.
    "--in-process-gpu",
    "--disable-quic",
    # The control channel the assistant works through: a pipe this process alone holds.
    "--remote-debugging-pipe",
    # That channel would otherwise announce the browser as a robot to every site.
    "--disable-blink-features=AutomationControlled",
    "--proxy-server=socks5://127.0.0.1:1080",
    "--proxy-bypass-list=<-loopback>",
    "--window-position=0,0",
    f"--window-size={WIDTH},{HEIGHT}",
    # Also keeps the cookies of sites that only log in "until the browser closes".
    "--restore-last-session",
    "--hide-crash-restore-bubble",
)


def forward():
    """The sandbox has no network: the browser's proxy is a socket the supervisor listens on."""
    listener = socket.create_server(("127.0.0.1", 1080))

    def accept():
        while True:
            browser, _ = listener.accept()
            out = socket.socket(socket.AF_UNIX)
            try:
                out.connect(PROXY_SOCKET)
            except OSError:
                browser.close()
                out.close()
                continue
            for ends in ((browser, out), (out, browser)):
                threading.Thread(target=pipe, args=ends, daemon=True).start()

    threading.Thread(target=accept, daemon=True).start()


def channel():
    """The browser reads commands on its descriptor 3 and answers on 4. Returns this end of both."""
    commands, send = os.pipe()
    receive, answers = os.pipe()
    # Out of the way first: the new pipes may already sit on 3 or 4.
    ours = [fcntl.fcntl(end, fcntl.F_DUPFD_CLOEXEC, 100) for end in (send, receive)]
    theirs = [fcntl.fcntl(end, fcntl.F_DUPFD_CLOEXEC, 100) for end in (commands, answers)]
    for end in (commands, send, receive, answers):
        os.close(end)
    for end, number in zip(theirs, (3, 4)):
        os.dup2(end, number)
        os.close(end)
    return ours


def xdotool(*args, check=True):
    done = subprocess.run(
        ("xdotool", *map(str, args)), check=check, timeout=20, capture_output=True, text=True
    )
    return done.stdout.strip()


def until(probe, what, seconds):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if found := probe():
            return found
        time.sleep(0.1)
    raise RuntimeError(f"{what} did not start")


def windows():
    return xdotool("search", "--onlyvisible", "--class", "chromium", check=False).split()


def title():
    found = windows()
    if not found:
        return ""
    return xdotool("getwindowname", found[-1], check=False).removesuffix(" - Chromium")


def point(message):
    x, y = int(message["x"]), int(message["y"])
    if not (0 <= x < WIDTH and 0 <= y < HEIGHT):
        raise ValueError("outside the screen")
    return x, y


def handle(message):
    op = message["op"]
    if op == "screenshot":
        picture = io.BytesIO()
        ImageGrab.grab(xdisplay=DISPLAY).convert("RGB").save(picture, "JPEG", quality=70)
        return {
            "jpeg": base64.b64encode(picture.getvalue()).decode("ascii"),
            "width": WIDTH,
            "height": HEIGHT,
            "title": title(),
        }
    if op == "move":
        xdotool("mousemove", *point(message))
    elif op == "click":
        button = {"left": 1, "middle": 2, "right": 3}[message.get("button", "left")]
        count = 2 if message.get("count") == 2 else 1
        xdotool("mousemove", *point(message), "click", "--repeat", count, button)
    elif op == "scroll":
        steps = max(-50, min(50, int(message["down"])))
        if steps:
            xdotool("mousemove", *point(message), "click", "--repeat", abs(steps), 5 if steps > 0 else 4)
    elif op == "type":
        xdotool("type", "--delay", 5, "--", message["text"])
    elif op == "key":
        if not re.fullmatch(r"[A-Za-z0-9_]+(\+[A-Za-z0-9_]+)*", message["keys"]):
            raise ValueError("not a key")
        xdotool("key", "--", message["keys"])
    elif op == "navigate":
        url = message["url"]
        if not re.fullmatch(r"(https?|file)://\S+", url):
            raise ValueError("not an address")
        xdotool("key", "ctrl+l")
        xdotool("type", "--delay", 5, "--", url)
        # Delete drops whatever the address bar suggested after what was typed.
        xdotool("key", "Delete", "Return")
    else:
        raise ValueError("unknown command")
    return {}


# What the person does goes to the whole screen; everything else is the assistant's, on the page.
PERSON = ("screenshot", "move", "click", "scroll", "type", "key", "navigate")


def say(message):
    print(json.dumps(message), flush=True)


def stop(process, seconds):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(seconds)
        except subprocess.TimeoutExpired:
            process.kill()


def main():
    # First of all: descriptors 3 and 4 are still free.
    send, receive = channel()
    os.environ["DISPLAY"] = DISPLAY
    # Done here and not by bwrap: by then root may no longer enter the assistant's folder.
    os.chdir("/home/assistant")
    for folder in ("/tmp/run", "/home/assistant/Downloads", PROFILE):
        os.makedirs(folder, mode=0o700, exist_ok=True)
    # Left by a browser that was not closed: one screen per assistant, so it is nobody's.
    for name in ("SingletonLock", "SingletonSocket", "SingletonCookie"):
        try:
            os.unlink(f"{PROFILE}/{name}")
        except FileNotFoundError:
            pass
    # Left after a password was typed and the server restarted: the tabs are not brought back.
    left = filled_sites()
    if left:
        shutil.rmtree(f"{PROFILE}/Default/Sessions", ignore_errors=True)
    log = open("/tmp/browser.log", "ab")
    forward()
    screen = subprocess.Popen(
        ("Xvfb", DISPLAY, "-screen", "0", f"{WIDTH}x{HEIGHT}x24", "-nolisten", "tcp", "-noreset"),
        stdout=log,
        stderr=log,
    )
    browser = None
    try:
        until(lambda: xdotool("getdisplaygeometry", check=False), "the screen", 30)
        browser = subprocess.Popen(
            CHROMIUM, stdin=subprocess.DEVNULL, stdout=log, stderr=log, pass_fds=(3, 4)
        )
        os.close(3)
        os.close(4)
        page = Page(send, receive)

        def ready():
            if browser.poll() is not None:
                raise RuntimeError("the browser closed while starting")
            return windows()

        until(ready, "the browser", 90)
        if left:
            page.forget(left)
        say({"ready": True})
        for line in sys.stdin:
            message = json.loads(line)
            if message.get("op") == "quit":
                break
            try:
                if browser.poll() is not None:
                    raise RuntimeError("the browser closed")
                person = message["op"] in PERSON
                say({"id": message["id"], "ok": True, "result": (handle if person else page.handle)(message)})
            except Exception as error:  # answered, never fatal: the screen stays up
                # Only our own messages: what a tool failed with repeats its command, typed text included.
                ours = str(error)[:200] if isinstance(error, (ValueError, RuntimeError)) else ""
                say({"id": message["id"], "ok": False, "error": f"{type(error).__name__} {ours}".strip()})
    finally:
        # A browser asked to close writes its cookies down; a killed one may not.
        if browser:
            stop(browser, 15)
        stop(screen, 5)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    main()
