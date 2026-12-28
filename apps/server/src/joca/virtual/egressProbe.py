"""For `egress.test.ts`: asks egress.raw.py for sites the way the browser does (SOCKS5), with names
and a network of its own, and prints as JSON what was answered, said and dialled."""

import importlib.util
import json
import socket
import sys
import threading
import types
from importlib.machinery import SourceFileLoader

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_loader("egress", SourceFileLoader("egress", sys.argv[1]))
egress = importlib.util.module_from_spec(spec)
spec.loader.exec_module(egress)

NAMES = {
    "router.test": ["192.168.1.1"],
    "mixed.test": ["1.1.1.1", "10.0.0.5"],
    "own.test": ["8.8.4.4"],
    "down.test": ["1.1.1.1"],
    "blocked.test": ["9.9.9.9"],
}
dialled = []


def look_up(host, port, **_):
    if host == "nowhere.test":
        raise socket.gaierror(socket.EAI_NONAME, "no such name")
    if host == "lost.test":
        raise socket.gaierror(socket.EAI_AGAIN, "no answer")
    found = NAMES.get(host, [host])
    return [
        (socket.AF_INET6 if ":" in one else socket.AF_INET, socket.SOCK_STREAM, 6, "", (one, port))
        for one in found
    ]


class Dialler:
    def __init__(self, *_):
        pass

    def settimeout(self, _):
        pass

    def close(self):
        pass

    def connect(self, address):
        dialled.append(address[0])
        # A firewall says "permission denied" of a public address too.
        raise PermissionError("firewall") if address[0] == "9.9.9.9" else TimeoutError()


network = types.ModuleType("network")
network.__dict__.update(socket.__dict__)
network.socket = Dialler
network.getaddrinfo = look_up
egress.socket = network

refusals = egress.Refusals()
listener = socket.create_server(("127.0.0.1", 0))
own = egress.host_networks(["8.8.4.4"])
threading.Thread(target=egress.serve, args=(listener, own, (), refusals), daemon=True).start()


def ask(host):
    """The answer's code, as the browser gets it."""
    with socket.create_connection(listener.getsockname(), timeout=20) as browser:
        browser.sendall(b"\x05\x01\x00")
        browser.recv(2)
        browser.sendall(b"\x05\x01\x00\x03" + bytes([len(host)]) + host.encode() + b"\x01\xbb")
        return browser.recv(10)[1]


CODE = "net::ERR_SOCKS_CONNECTION_FAILED"
hosts = [*NAMES, "nowhere.test", "lost.test", "127.0.0.1", "::1", "169.254.169.254", "10.0.0.5"]
said = {}
for host in hosts:
    code = ask(host)
    address = f"https://{f'[{host}]' if ':' in host else host.upper()}/a?b"
    said[host] = [code, refusals.explain(CODE, address)]

before = refusals.count
ask("router.test")
said["after a redirect"] = refusals.explain(CODE, "https://short.test/", before)
ask("down.test")
said["after a redirect, two reasons"] = refusals.explain(CODE, "https://short.test/", before)
said["a site nobody asked for"] = refusals.explain(CODE, "https://other.test/")
said["another error"] = refusals.explain("net::ERR_CERT_DATE_INVALID", "https://router.test/")
print(json.dumps({"said": said, "dialled": dialled}))
