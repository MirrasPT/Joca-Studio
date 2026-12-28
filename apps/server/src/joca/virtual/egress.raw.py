"""The only way out of a screen. Its browser has no network of its own: it asks here (SOCKS5)."""

import collections
import ipaddress
import re
import socket
import threading
from urllib.parse import urlsplit

# Global on paper, but they carry an IPv4 address inside, which may be a private one, or are
# site-local addresses, which home networks still use.
_ALSO_PRIVATE = tuple(
    ipaddress.ip_network(net)
    for net in ("64:ff9b::/96", "64:ff9b:1::/48", "2002::/16", "fec0::/10")
)

# The browser says only this, whatever the reason was.
FAILED = re.compile(r"(?:net::)?ERR_SOCKS_CONNECTION_FAILED")
# The answers that mean "there is no such name", and not "nobody answered".
NO_SUCH_NAME = tuple(
    getattr(socket, name) for name in ("EAI_NONAME", "EAI_NODATA") if hasattr(socket, name)
)
# What the assistant reads. Never an address, nor what answered there.
REASONS = {
    "name": "this site's name was not found. Check the spelling; this network may also not know it",
    "private": (
        "this address is private (this computer or the local network) and stays closed: your "
        "screen only opens the public internet. Do not try another way in"
    ),
    "silent": "the site did not answer. It may be down: try again later",
}


class Private(PermissionError):
    """The name or address leads somewhere that is not the public internet."""


def reason_of(error):
    if isinstance(error, Private):
        return "private"
    if isinstance(error, UnicodeError):
        return "name"
    if isinstance(error, socket.gaierror) and error.errno in NO_SUCH_NAME:
        return "name"
    return "silent"


class Refusals:
    """Why the latest connections of one screen failed: the browser does not pass it on."""

    def __init__(self):
        self.lock = threading.Lock()
        self.latest = collections.deque(maxlen=200)
        self.count = 0

    def add(self, host, reason):
        with self.lock:
            self.count += 1
            self.latest.append((self.count, host.lower(), reason))

    def explain(self, text, url, since=None):
        """`text` with the browser's code changed into the reason `url` failed. After a redirect
        the host is another: then what failed after `since` counts, if it all failed alike."""
        if not FAILED.search(text):
            return text
        host = _host_of(url)
        with self.lock:
            latest = list(self.latest)
        found = [reason for _, name, reason in latest if name == host][-1:]
        if not found and since is not None:
            found = list({reason for number, _, reason in latest if number > since})
        return FAILED.sub(REASONS[found[0]], text, count=1) if len(found) == 1 else text


def _host_of(url):
    """The host of an address, written as the browser asks for it."""
    try:
        host = urlsplit(url).hostname or ""
        return host if ":" in host else host.encode("idna").decode()
    except (UnicodeError, ValueError):
        return ""


def host_networks(addresses):
    """The host's own addresses. In IPv6 the whole /64: its neighbours are as local as it is."""
    networks = []
    for text in addresses:
        try:
            ip = ipaddress.ip_address(text.split("%")[0])
        except ValueError:
            continue
        networks.append(ipaddress.ip_network(f"{ip}/{32 if ip.version == 4 else 64}", strict=False))
    return tuple(networks)


def reachable(address, own=()):
    """True only for an address out on the internet that is not the host's."""
    ip = ipaddress.ip_address(address.split("%")[0])
    if ip.version == 6 and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    if not ip.is_global or ip.is_multicast:
        return False
    return not any(ip in net for net in _ALSO_PRIVATE + tuple(own) if net.version == ip.version)


def connect(host, port, own=(), opened=()):
    """A socket to host:port, or an error. What was checked is what gets dialled."""
    if (host.lower(), port) in opened:
        return socket.create_connection((host, port), timeout=20)
    found = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    if not found or not all(reachable(entry[4][0], own) for entry in found):
        raise Private(host)
    failure = OSError(host)
    for family, kind, protocol, _, address in found:
        out = socket.socket(family, kind, protocol)
        try:
            out.settimeout(20)
            out.connect(address)
            out.settimeout(None)
            return out
        except OSError as error:
            out.close()
            failure = error
    raise failure


def pipe(source, target):
    try:
        while data := source.recv(65536):
            target.sendall(data)
    except OSError:
        pass
    finally:
        for end in (source, target):
            try:
                end.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass


def _read(connection, size):
    data = b""
    while len(data) < size:
        chunk = connection.recv(size - len(data))
        if not chunk:
            raise ConnectionError
        data += chunk
    return data


def _serve_one(connection, own, opened, refusals):
    def reply(code):
        connection.sendall(bytes((5, code, 0, 1)) + bytes(6))

    connection.settimeout(20)
    version, methods = _read(connection, 2)
    _read(connection, methods)
    if version != 5:
        return
    connection.sendall(b"\x05\x00")
    _, command, _, kind = _read(connection, 4)
    if kind == 1:
        host = socket.inet_ntop(socket.AF_INET, _read(connection, 4))
    elif kind == 4:
        host = socket.inet_ntop(socket.AF_INET6, _read(connection, 16))
    elif kind == 3:
        host = _read(connection, _read(connection, 1)[0]).decode("ascii")
    else:
        return reply(8)
    port = int.from_bytes(_read(connection, 2), "big")
    if command != 1:
        return reply(7)
    try:
        out = connect(host, port, own, opened)
    except (OSError, UnicodeError) as error:
        refusals.add(host, reason_of(error))
        return reply(2 if isinstance(error, PermissionError) else 4)
    with out:
        reply(0)
        connection.settimeout(None)
        back = threading.Thread(target=pipe, args=(out, connection), daemon=True)
        back.start()
        pipe(connection, out)
        back.join()


def serve(listener, own=(), opened=(), refusals=None):
    """Answers until the listener is closed."""
    refusals = refusals or Refusals()

    def one(connection):
        with connection:
            try:
                _serve_one(connection, own, opened, refusals)
            except (OSError, ValueError):
                pass

    while True:
        try:
            connection, _ = listener.accept()
        except OSError:
            return
        threading.Thread(target=one, args=(connection,), daemon=True).start()
