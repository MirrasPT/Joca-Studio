"""The only way out of a screen. Its browser has no network of its own: it asks here (SOCKS5)."""

import ipaddress
import socket
import threading

# Global on paper, but they carry an IPv4 address inside, which may be a private one, or are
# site-local addresses, which home networks still use.
_ALSO_PRIVATE = tuple(
    ipaddress.ip_network(net)
    for net in ("64:ff9b::/96", "64:ff9b:1::/48", "2002::/16", "fec0::/10")
)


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
    """A socket to host:port, or PermissionError. What was checked is what gets dialled."""
    if (host.lower(), port) in opened:
        return socket.create_connection((host, port), timeout=20)
    found = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    if not found or not all(reachable(entry[4][0], own) for entry in found):
        raise PermissionError(host)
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


def _serve_one(connection, own, opened):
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
    except PermissionError:
        return reply(2)
    except (OSError, UnicodeError):
        return reply(4)
    with out:
        reply(0)
        connection.settimeout(None)
        back = threading.Thread(target=pipe, args=(out, connection), daemon=True)
        back.start()
        pipe(connection, out)
        back.join()


def serve(listener, own=(), opened=()):
    """Answers until the listener is closed."""

    def one(connection):
        with connection:
            try:
                _serve_one(connection, own, opened)
            except (OSError, ValueError):
                pass

    while True:
        try:
            connection, _ = listener.accept()
        except OSError:
            return
        threading.Thread(target=one, args=(connection,), daemon=True).start()
