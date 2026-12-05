#!/usr/bin/env python3
"""X11 XTest input injector for devin-web Linux host desktop control."""
import base64
import ctypes
import ctypes.util
import os
import sys


def load_lib(names):
    for name in names:
        try:
            return ctypes.CDLL(name)
        except OSError:
            pass
        found = ctypes.util.find_library(name.split(".")[0].replace("lib", ""))
        if found:
            try:
                return ctypes.CDLL(found)
            except OSError:
                pass
    raise RuntimeError(f"Could not load any of {names}")


x11 = load_lib(["libX11.so.6", "libX11.so"])
xtst = load_lib(["libXtst.so.6", "libXtst.so"])

x11.XOpenDisplay.argtypes = [ctypes.c_char_p]
x11.XOpenDisplay.restype = ctypes.c_void_p
x11.XCloseDisplay.argtypes = [ctypes.c_void_p]
x11.XFlush.argtypes = [ctypes.c_void_p]
x11.XDefaultScreen.argtypes = [ctypes.c_void_p]
x11.XDisplayWidth.argtypes = [ctypes.c_void_p, ctypes.c_int]
x11.XDisplayHeight.argtypes = [ctypes.c_void_p, ctypes.c_int]
x11.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
x11.XKeysymToKeycode.restype = ctypes.c_ubyte
x11.XStringToKeysym.argtypes = [ctypes.c_char_p]
x11.XStringToKeysym.restype = ctypes.c_ulong
x11.XkbKeycodeToKeysym.argtypes = [ctypes.c_void_p, ctypes.c_ubyte, ctypes.c_int, ctypes.c_int]
x11.XkbKeycodeToKeysym.restype = ctypes.c_ulong

xtst.XTestFakeMotionEvent.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_ulong]
xtst.XTestFakeButtonEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]
xtst.XTestFakeKeyEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]

VK_TO_KEYSYM = {
    8: b"BackSpace",
    9: b"Tab",
    13: b"Return",
    16: b"Shift_L",
    17: b"Control_L",
    18: b"Alt_L",
    19: b"Pause",
    20: b"Caps_Lock",
    27: b"Escape",
    32: b"space",
    33: b"Prior",
    34: b"Next",
    35: b"End",
    36: b"Home",
    37: b"Left",
    38: b"Up",
    39: b"Right",
    40: b"Down",
    44: b"Print",
    45: b"Insert",
    46: b"Delete",
    91: b"Super_L",
    92: b"Super_R",
    93: b"Menu",
    186: b"semicolon",
    187: b"equal",
    188: b"comma",
    189: b"minus",
    190: b"period",
    191: b"slash",
    192: b"grave",
    219: b"bracketleft",
    220: b"backslash",
    221: b"bracketright",
    222: b"apostrophe",
}
for i in range(10):
    VK_TO_KEYSYM[48 + i] = str(i).encode()
for i in range(26):
    VK_TO_KEYSYM[65 + i] = chr(ord("a") + i).encode()
for i in range(1, 13):
    VK_TO_KEYSYM[111 + i] = f"F{i}".encode()

CHAR_TO_KEYSYM = {
    " ": (b"space", False),
    "\n": (b"Return", False),
    "\r": (b"Return", False),
    "\t": (b"Tab", False),
    "!": (b"exclam", True),
    "@": (b"at", True),
    "#": (b"numbersign", True),
    "$": (b"dollar", True),
    "%": (b"percent", True),
    "^": (b"asciicircum", True),
    "&": (b"ampersand", True),
    "*": (b"asterisk", True),
    "(": (b"parenleft", True),
    ")": (b"parenright", True),
    "_": (b"underscore", True),
    "+": (b"plus", True),
    "-": (b"minus", False),
    "=": (b"equal", False),
    "{": (b"braceleft", True),
    "}": (b"braceright", True),
    "[": (b"bracketleft", False),
    "]": (b"bracketright", False),
    "|": (b"bar", True),
    "\\": (b"backslash", False),
    ":": (b"colon", True),
    ";": (b"semicolon", False),
    '"': (b"quotedbl", True),
    "'": (b"apostrophe", False),
    "<": (b"less", True),
    ">": (b"greater", True),
    ",": (b"comma", False),
    ".": (b"period", False),
    "?": (b"question", True),
    "/": (b"slash", False),
    "~": (b"asciitilde", True),
    "`": (b"grave", False),
}


def main():
    disp_env = os.environ.get("DISPLAY", ":0").encode()
    dpy = x11.XOpenDisplay(disp_env)
    if not dpy:
        sys.stderr.write("Failed to open X display\n")
        sys.exit(1)

    scr = x11.XDefaultScreen(dpy)
    ox = int(sys.argv[1]) if len(sys.argv) > 4 else 0
    oy = int(sys.argv[2]) if len(sys.argv) > 4 else 0
    w = int(sys.argv[3]) if len(sys.argv) > 4 else x11.XDisplayWidth(dpy, scr)
    h = int(sys.argv[4]) if len(sys.argv) > 4 else x11.XDisplayHeight(dpy, scr)
    if w <= 0:
        w = 1920
    if h <= 0:
        h = 1080

    shift_kc = x11.XKeysymToKeycode(dpy, x11.XStringToKeysym(b"Shift_L"))

    def send_key(kc, down):
        if kc:
            xtst.XTestFakeKeyEvent(dpy, kc, 1 if down else 0, 0)

    def send_char(ch):
        if "a" <= ch <= "z":
            ks_name, need_shift = ch.encode(), False
        elif "A" <= ch <= "Z":
            ks_name, need_shift = ch.encode(), True
        elif "0" <= ch <= "9":
            ks_name, need_shift = ch.encode(), False
        elif ch in CHAR_TO_KEYSYM:
            ks_name, need_shift = CHAR_TO_KEYSYM[ch]
        else:
            return
        ks = x11.XStringToKeysym(ks_name)
        if not ks:
            return
        kc = x11.XKeysymToKeycode(dpy, ks)
        if not kc:
            return
        # Check if base level already matches ks; if level 1 matches ks, use Shift
        base_ks = x11.XkbKeycodeToKeysym(dpy, kc, 0, 0)
        shift_ks = x11.XkbKeycodeToKeysym(dpy, kc, 0, 1)
        if base_ks == ks:
            use_shift = False
        elif shift_ks == ks:
            use_shift = True
        else:
            use_shift = need_shift

        if use_shift and shift_kc:
            send_key(shift_kc, True)
        send_key(kc, True)
        send_key(kc, False)
        if use_shift and shift_kc:
            send_key(shift_kc, False)

    try:
        for raw in sys.stdin:
            line = raw.strip()
            if not line:
                continue
            parts = line.split()
            op = parts[0]
            if op == "m" and len(parts) >= 3:
                u = max(0.0, min(1.0, float(parts[1])))
                v = max(0.0, min(1.0, float(parts[2])))
                px = int(round(ox + u * max(1, w - 1)))
                py = int(round(oy + v * max(1, h - 1)))
                xtst.XTestFakeMotionEvent(dpy, -1, px, py, 0)
                x11.XFlush(dpy)
            elif op in ("d", "u") and len(parts) >= 2:
                btn = 1 if parts[1] == "l" else 3 if parts[1] == "r" else 2
                xtst.XTestFakeButtonEvent(dpy, btn, 1 if op == "d" else 0, 0)
                x11.XFlush(dpy)
            elif op == "w" and len(parts) >= 2:
                dy = int(float(parts[1]))
                if dy != 0:
                    btn = 4 if dy < 0 else 5
                    clicks = max(1, min(6, (abs(dy) + 59) // 60))
                    for _ in range(clicks):
                        xtst.XTestFakeButtonEvent(dpy, btn, 1, 0)
                        xtst.XTestFakeButtonEvent(dpy, btn, 0, 0)
                    x11.XFlush(dpy)
            elif op == "k" and len(parts) >= 3:
                vk = int(parts[1])
                down = parts[2] == "down"
                name = VK_TO_KEYSYM.get(vk)
                if name:
                    ks = x11.XStringToKeysym(name)
                    if ks:
                        kc = x11.XKeysymToKeycode(dpy, ks)
                        if kc:
                            send_key(kc, down)
                            x11.XFlush(dpy)
            elif op == "t" and len(parts) >= 2:
                text = base64.b64decode(parts[1]).decode("utf-8", errors="ignore")
                for ch in text:
                    send_char(ch)
                x11.XFlush(dpy)
    finally:
        x11.XCloseDisplay(dpy)


if __name__ == "__main__":
    main()
