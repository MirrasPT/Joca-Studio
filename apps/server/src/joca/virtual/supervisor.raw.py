"""Runs in the virtual computer and owns its screens. JSON lines on stdin/stdout; EOF closes it all."""

import fcntl
import json
import os
import queue
import re
import shutil
import signal
import socket
import struct
import subprocess
import sys
import threading

import egress

DATA = "/var/lib/joca"
RUN = "/run/joca"
CGROUP = "/sys/fs/cgroup"
# Per screen, and for all of them: what the computer may take from the machine.
SCREEN_MEMORY = 1536 * 1024 * 1024
ALL_MEMORY = 3072 * 1024 * 1024
ASSISTANT = re.compile(r"[A-Za-z0-9_-]{1,100}")
SHARE = re.compile(r"[^/\\\x00]{1,100}")

output = sys.stdout
sys.stdout = sys.stderr
output_lock = threading.Lock()
state_lock = threading.Lock()
screens = {}
opening = {}
config = {"shares": [], "own": ()}


def say(message):
    with output_lock:
        try:
            output.write(json.dumps(message) + "\n")
            output.flush()
        except (OSError, ValueError):
            pass  # the server is gone: the screens are still closed properly


def write(path, text):
    with open(path, "w") as file:
        file.write(text)


def can_switch_users():
    """False inside an unprivileged user namespace, where there is only the one user."""
    with open("/proc/self/uid_map") as file:
        return int(file.readline().split()[2]) > 1


def mounted(kind_option):
    with open("/proc/mounts") as file:
        return [line.split()[1].replace("\\040", " ") for line in file if kind_option in line.split()[3]]


def no_windows_disk():
    """Refuses to start with any Windows folder mounted that was not shared."""
    loose = [path for path in mounted("aname=drvfs") if not path.startswith(f"{DATA}/shared/")]
    if loose:
        raise RuntimeError("a Windows disk is mounted: " + ", ".join(loose))


def mount_shares(shares):
    base = f"{DATA}/shared"
    os.makedirs(base, mode=0o755, exist_ok=True)
    for path in mounted("aname=drvfs"):
        if path.startswith(base + "/"):
            subprocess.run(("umount", "-l", path), check=True)
    for share in shares:
        name = share["name"]
        if not SHARE.fullmatch(name) or name in (".", ".."):
            raise ValueError("bad share name")
        target = f"{base}/{name}"
        os.makedirs(target, exist_ok=True)
        # Only Windows paths are mounted here; a Linux host binds its folders from outside.
        if share.get("source"):
            subprocess.run(("mount", "-t", "drvfs", share["source"], target), check=True)
            # `-o ro` is ignored by drvfs; the mount point itself is what refuses.
            if not share["writable"]:
                subprocess.run(("mount", "-o", "remount,bind,ro", target), check=True)


def user_of(assistant):
    """Each assistant keeps its own user number, so only it can read its saved logins."""
    path = f"{DATA}/users.json"
    with state_lock:
        try:
            with open(path) as file:
                users = json.load(file)
        except FileNotFoundError:
            users = {}
        if assistant not in users:
            users[assistant] = max(users.values(), default=1999) + 1
            write(path + ".new", json.dumps(users))
            os.replace(path + ".new", path)
        return users[assistant]


def seccomp_filter():
    """Refuses the socket that would reach Windows directly (AF_VSOCK), and io_uring, which can open one."""
    machine = os.uname().machine
    arch, socket_call = {"x86_64": (0xC000003E, 41), "aarch64": (0xC00000B7, 198)}[machine]
    load, equal, at_least, give = 0x20, 0x15, 0x35, 0x06
    program = (
        (load, 0, 0, 4),
        (equal, 0, 7, arch),
        (load, 0, 0, 0),
        (at_least, 5, 0, 0x40000000),
        (equal, 4, 0, 425),
        (equal, 0, 2, socket_call),
        (load, 0, 0, 16),
        (equal, 1, 0, socket.AF_VSOCK),
        (give, 0, 0, 0x7FFF0000),
        (give, 0, 0, 0x00050000 | 1),
    )
    return b"".join(struct.pack("HBBI", *instruction) for instruction in program)


def limit(name):
    """A memory ceiling for the screen. Returns its group, or None where the kernel gives none."""
    try:
        write(f"{CGROUP}/cgroup.subtree_control", "+memory +pids")
        os.makedirs(f"{CGROUP}/joca", exist_ok=True)
        write(f"{CGROUP}/joca/cgroup.subtree_control", "+memory +pids")
        write(f"{CGROUP}/joca/memory.max", str(ALL_MEMORY))
        group = f"{CGROUP}/joca/{name}"
        os.makedirs(group, exist_ok=True)
        write(f"{group}/memory.max", str(SCREEN_MEMORY))
        write(f"{group}/pids.max", "512")
        return group
    except OSError:
        return None


def sandbox(home, sockets, uid, filter_fd):
    args = ["bwrap", "--die-with-parent", "--new-session"]
    args += ["--unshare-net", "--unshare-pid", "--unshare-ipc", "--unshare-uts", "--hostname", "joca"]
    # bwrap makes missing parents for itself alone: the assistant's user has to get through them.
    args += ["--perms", "0755", "--dir", "/opt", "--perms", "0755", "--dir", "/home"]
    for folder in ("/usr", "/bin", "/sbin", "/lib", "/etc"):
        args += ["--ro-bind", folder, folder]
    # WSL mounts Windows driver files under here.
    if os.path.isdir("/usr/lib/wsl"):
        args += ["--tmpfs", "/usr/lib/wsl"]
    args += ["--proc", "/proc", "--dev", "/dev", "--perms", "1777", "--tmpfs", "/dev/shm"]
    args += ["--perms", "1777", "--tmpfs", "/tmp", "--perms", "0755", "--tmpfs", "/run"]
    args += ["--ro-bind", "/opt/joca", "/opt/joca", "--ro-bind", sockets, "/run/joca"]
    args += ["--bind", home, "/home/assistant"]
    for share in config["shares"]:
        kind = "--bind" if share["writable"] else "--ro-bind"
        args += [kind, f"{DATA}/shared/{share['name']}", f"/home/assistant/Shared/{share['name']}"]
    args += ["--clearenv", "--chdir", "/", "--seccomp", str(filter_fd)]
    environment = {
        "HOME": "/home/assistant",
        "PATH": "/usr/bin:/bin",
        "LANG": "C.UTF-8",
        "XDG_RUNTIME_DIR": "/tmp/run",
        "XDG_SESSION_TYPE": "x11",
        "TZ": os.environ.get("TZ", "UTC"),
    }
    for name, value in environment.items():
        args += ["--setenv", name, value]
    if uid is None:
        # The browser refuses to run as root, even a pretend one.
        args += ["--unshare-user", "--uid", "1000", "--gid", "1000", "--"]
    else:
        args += ["--cap-drop", "ALL", "--cap-add", "CAP_SETUID", "--cap-add", "CAP_SETGID", "--"]
        args += ["setpriv", "--reuid", str(uid), "--regid", str(uid), "--clear-groups", "--inh-caps=-all", "--"]
    return args + ["python3", "-u", "/opt/joca/session.py"]


class Screen:
    def __init__(self, assistant, opened):
        self.assistant = assistant
        self.lock = threading.Lock()
        self.answers = queue.Queue()
        self.sent = 0
        self.refusals = egress.Refusals()
        self.process = None
        uid = user_of(assistant) if can_switch_users() else None
        home = f"{DATA}/assistants/{assistant}"
        self.sockets = f"{RUN}/screens/{assistant}"
        shutil.rmtree(self.sockets, ignore_errors=True)
        os.makedirs(self.sockets, mode=0o700)
        os.makedirs(home, mode=0o700, exist_ok=True)
        # Where the shared folders show up, made here so that the assistant can enter and not remove them.
        for folder in ["Shared", *(f"Shared/{share['name']}" for share in config["shares"])]:
            os.makedirs(f"{home}/{folder}", exist_ok=True)
            os.chmod(f"{home}/{folder}", 0o755)
        os.chmod(f"{DATA}/assistants", 0o711)
        path = f"{self.sockets}/proxy.sock"
        self.listener = socket.socket(socket.AF_UNIX)
        self.listener.bind(path)
        self.listener.listen(128)
        if uid is not None:
            for owned in (home, self.sockets, path):
                os.chown(owned, uid, uid)
        threading.Thread(
            target=egress.serve,
            args=(self.listener, config["own"], opened, self.refusals),
            daemon=True,
        ).start()
        filter_fd = os.memfd_create("seccomp", 0)
        os.write(filter_fd, seccomp_filter())
        os.lseek(filter_fd, 0, os.SEEK_SET)
        command = sandbox(home, self.sockets, uid, filter_fd)
        group = limit(assistant)
        self.limited = group is not None
        if group:
            command = ["/bin/sh", "-c", 'echo $$ > "$0/cgroup.procs" && exec "$@"', group, *command]
        threading.Thread(target=self.run, args=(command, filter_fd), daemon=True).start()
        first = self.answer(150)
        if not first.get("ready"):
            self.close()
            raise RuntimeError("the screen did not start")

    def run(self, command, filter_fd):
        """Starts the sandbox and reads it. --die-with-parent follows the thread that started it, so this one."""
        try:
            # Its own session: what ends this supervisor must not reach the sandbox before it is asked to close.
            self.process = subprocess.Popen(
                command,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                pass_fds=(filter_fd,),
                start_new_session=True,
                text=True,
            )
        except OSError:
            self.answers.put({"closed": True})
            raise
        finally:
            os.close(filter_fd)
        for line in self.process.stdout:
            try:
                self.answers.put(json.loads(line))
            except ValueError:
                continue
        self.answers.put({"closed": True})
        # A screen that ends by itself is forgotten, and said.
        if screens.get(self.assistant) is self and screens.pop(self.assistant, None):
            self.release()
            say({"event": "closed", "assistant": self.assistant})

    def answer(self, seconds):
        try:
            return self.answers.get(timeout=seconds)
        except queue.Empty:
            return {"ok": False, "error": "the screen did not answer"}

    def send(self, message):
        with self.lock:
            self.sent += 1
            before = self.refusals.count
            self.process.stdin.write(json.dumps({**message, "id": self.sent}) + "\n")
            self.process.stdin.flush()
            while True:
                reply = self.answer(60)
                if reply.get("closed"):
                    raise RuntimeError("the screen closed")
                # A late reply to a command that had already timed out is dropped.
                if reply.get("id", self.sent) == self.sent:
                    break
        if not reply.get("ok"):
            error = reply.get("error", "the screen failed")
            raise RuntimeError(self.refusals.explain(error, message.get("url", ""), before))
        result = reply["result"]
        # The browser's own error page, after a link or a button.
        if "text" in result:
            result["text"] = self.refusals.explain(result["text"], result.get("url", ""))
        return result

    def release(self):
        self.listener.close()
        shutil.rmtree(self.sockets, ignore_errors=True)

    def close(self):
        if self.process and self.process.poll() is None:
            try:
                self.process.stdin.write('{"op":"quit"}\n')
                self.process.stdin.close()
                self.process.wait(25)
            except (OSError, ValueError, subprocess.TimeoutExpired):
                self.process.kill()
                self.process.wait(5)
        self.release()


def open_screen(assistant, opened):
    if not ASSISTANT.fullmatch(assistant):
        raise ValueError("bad assistant id")
    with state_lock:
        lock = opening.setdefault(assistant, threading.Lock())
    with lock:
        if assistant not in screens:
            screens[assistant] = Screen(assistant, opened)
        return {"limited": screens[assistant].limited}


def close_screen(assistant):
    with state_lock:
        lock = opening.setdefault(assistant, threading.Lock())
    with lock:
        screen = screens.pop(assistant, None)
        if screen:
            screen.close()
    return {}


def usage():
    """Memory this program and everything it started take now, shared pages counted once."""
    parents = {}
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        try:
            with open(f"/proc/{entry}/stat") as file:
                parents[int(entry)] = int(file.read().rsplit(") ", 1)[1].split()[1])
        except (OSError, IndexError, ValueError):
            continue
    ours = {os.getpid()}
    while more := {child for child, parent in parents.items() if parent in ours} - ours:
        ours |= more
    total = 0
    for process in ours:
        try:
            with open(f"/proc/{process}/smaps_rollup") as file:
                total += next(int(line.split()[1]) for line in file if line.startswith("Pss:")) * 1024
        except (OSError, StopIteration, ValueError):
            continue  # gone meanwhile
    return {"memoryBytes": total}


def handle(message):
    op = message["op"]
    if op == "configure":
        for assistant in list(screens):
            close_screen(assistant)
        no_windows_disk()
        config["own"] = egress.host_networks(message.get("hostAddresses", ()))
        mount_shares(message["shares"])
        config["shares"] = message["shares"]
        return {}
    if op == "open":
        # `allow` opens a named local service to this screen. Nothing sends it yet: tests do.
        allow = tuple((host.lower(), int(port)) for host, port in message.get("allow", ()))
        return open_screen(message["assistant"], allow)
    if op == "close":
        return close_screen(message["assistant"])
    if op == "screen":
        screen = screens.get(message["assistant"])
        if not screen:
            raise KeyError("no screen")
        return screen.send(message["command"])
    if op == "usage":
        return usage()
    if op == "list":
        return {"screens": sorted(screens)}
    raise ValueError("unknown command")


def serve(message):
    try:
        say({"id": message["id"], "ok": True, "result": handle(message)})
    except KeyError:
        say({"id": message["id"], "ok": False, "reason": "noScreen", "error": "no screen"})
    except Exception as error:
        say({"id": message["id"], "ok": False, "error": f"{type(error).__name__}: {error}"[:300]})


def only_one():
    """A supervisor left by a server that died is told to close before this one starts."""
    os.makedirs(RUN, mode=0o755, exist_ok=True)
    lock = open(f"{RUN}/supervisor.lock", "a+")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        lock.seek(0)
        try:
            os.kill(int(lock.read()), signal.SIGTERM)
        except (ValueError, ProcessLookupError):
            pass
        fcntl.flock(lock, fcntl.LOCK_EX)
    lock.seek(0)
    lock.truncate()
    lock.write(str(os.getpid()))
    lock.flush()
    return lock


def main():
    held = only_one()
    os.makedirs(f"{DATA}/assistants", mode=0o711, exist_ok=True)

    def leave(*_):
        raise SystemExit(0)

    # SIGHUP and SIGINT: what WSL sends when the server's side of it dies.
    for name in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
        signal.signal(name, leave)
    try:
        say({"event": "ready"})
        for line in sys.stdin:
            threading.Thread(target=serve, args=(json.loads(line),), daemon=True).start()
    finally:
        for name in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
            signal.signal(name, signal.SIG_IGN)
        closing = [threading.Thread(target=close_screen, args=(name,)) for name in list(screens)]
        for thread in closing:
            thread.start()
        for thread in closing:
            thread.join()
        held.close()


if __name__ == "__main__":
    main()
