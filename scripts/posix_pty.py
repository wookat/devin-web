#!/usr/bin/env python3
"""POSIX real-PTY bridge for devin-web interactive terminals (/ws/term).

Spawns `<cmd> [args...]` attached to a kernel pseudo-terminal (`pty.fork`),
applies `TIOCSWINSZ` resize frames (`ESC ] 6973;W;<cols>;<rows> BEL`) inline
from stdin without disturbing raw keystrokes, and forwards SIGHUP to the child
session on teardown. Zero third-party dependencies (stdlib only).
"""
import errno
import fcntl
import os
import pty
import re
import select
import signal
import struct
import sys
import termios

RESIZE_RE = re.compile(rb"\x1b\]6973;W;(\d{1,4});(\d{1,4})\x07")


def set_winsize(fd: int, cols: int, rows: int) -> None:
    try:
        cols = max(20, min(500, cols))
        rows = max(5, min(200, rows))
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
    except OSError:
        pass


def main() -> int:
    if len(sys.argv) < 4:
        sys.stderr.write("usage: posix_pty.py <cols> <rows> <cmd> [args...]\n")
        return 2
    cols = int(sys.argv[1] or 80)
    rows = int(sys.argv[2] or 24)
    cmd = sys.argv[3]
    args = [cmd] + sys.argv[4:]

    pid, master_fd = pty.fork()
    if pid == 0:
        os.environ.setdefault("TERM", "xterm-256color")
        os.environ["TERM"] = "xterm-256color"
        os.environ.setdefault("COLORTERM", "truecolor")
        try:
            os.execvp(cmd, args)
        except OSError as exc:
            sys.stderr.write(f"[pty exec] {cmd}: {exc}\r\n")
            os._exit(127)

    set_winsize(master_fd, cols, rows)

    def forward_term(_sig: int, _frame: object) -> None:
        try:
            os.killpg(pid, signal.SIGHUP)
        except OSError:
            try:
                os.kill(pid, signal.SIGHUP)
            except OSError:
                pass

    signal.signal(signal.SIGTERM, forward_term)
    signal.signal(signal.SIGHUP, forward_term)

    stdin_fd = sys.stdin.fileno()
    stdout_fd = sys.stdout.fileno()
    carry = b""
    stdin_open = True

    try:
        while True:
            rlist = [master_fd] + ([stdin_fd] if stdin_open else [])
            try:
                ready, _, _ = select.select(rlist, [], [])
            except InterruptedError:
                continue

            if master_fd in ready:
                try:
                    data = os.read(master_fd, 16384)
                except OSError as exc:
                    if exc.errno == errno.EIO:
                        break
                    raise
                if not data:
                    break
                view = memoryview(data)
                while view:
                    n = os.write(stdout_fd, view)
                    view = view[n:]

            if stdin_fd in ready:
                chunk = os.read(stdin_fd, 16384)
                if not chunk:
                    stdin_open = False
                    forward_term(signal.SIGHUP, None)
                    continue
                buf = carry + chunk
                carry = b""
                while True:
                    m = RESIZE_RE.search(buf)
                    if not m:
                        break
                    set_winsize(master_fd, int(m.group(1)), int(m.group(2)))
                    buf = buf[: m.start()] + buf[m.end() :]
                tail = buf.rfind(b"\x1b]6973;W;")
                if tail >= 0 and b"\x07" not in buf[tail:]:
                    carry = buf[tail:]
                    buf = buf[:tail]
                if buf:
                    try:
                        os.write(master_fd, buf)
                    except OSError:
                        break
    finally:
        try:
            os.close(master_fd)
        except OSError:
            pass

    try:
        _, status = os.waitpid(pid, 0)
        if os.WIFEXITED(status):
            return os.WEXITSTATUS(status)
        if os.WIFSIGNALED(status):
            return 128 + os.WTERMSIG(status)
    except ChildProcessError:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
