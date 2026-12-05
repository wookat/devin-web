/**
 * screen — live view of the real host desktop for the admin UI.
 *
 * Windows: scripts/screencap.cs is compiled once per machine via .NET Framework
 * csc.exe; input injection rides scripts/inputinject.cs.
 * Linux:   ffmpeg x11grab streams MJPEG frames over stdout; input injection rides
 * scripts/linux_inputinject.py (libX11 + libXtst).
 *
 * The capture child is killed when the last client leaves so an idle server
 * burns no CPU. Coordinates are normalized 0..1 over the captured screen area.
 */
import { spawn, execFile, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import type { ServerResponse } from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const execFileP = promisify(execFile);
const SCRIPTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "scripts");
const SRC = path.join(SCRIPTS_DIR, "screencap.cs");
const LINUX_INJECT_SRC = path.join(SCRIPTS_DIR, "linux_inputinject.py");

let dataDir = "";
export function initScreen(dir: string): void {
  dataDir = dir;
  // screencap children outlive their backend on Windows (no auto-reap) — a
  // leftover from a previous backend lifetime keeps streaming stale frames
  // and blocks arg-keyed respawn. The exe name is ours alone, so sweep it.
  if (process.platform === "win32") {
    execFile("taskkill", ["/f", "/im", "screencap.exe"], () => {});
  }
}

const exePath = () => path.join(dataDir, "screencap", "screencap.exe");

function findCsc(): string | null {
  const windir = process.env.WINDIR || "C:\\Windows";
  for (const p of [
    path.join(windir, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
    path.join(windir, "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe"),
  ]) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

let exeReady: Promise<string> | null = null;
function ensureExe(): Promise<string> {
  if (!exeReady) exeReady = build();
  return exeReady;
}

async function build(): Promise<string> {
  const exe = exePath();
  const sha = crypto.createHash("sha1").update(fs.readFileSync(SRC)).digest("hex").slice(0, 12);
  try {
    if (fs.existsSync(exe) && fs.readFileSync(exe + ".sha", "utf8").trim() === sha) return exe;
  } catch { /* fall through to rebuild */ }
  const csc = findCsc();
  if (!csc) throw new Error("csc.exe not found (.NET Framework 4.x required)");
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  await execFileP(csc, [
    "/nologo", "/target:exe", "/platform:anycpu",
    `/out:${exe}`, "/r:System.Drawing.dll", "/r:System.Windows.Forms.dll", SRC,
  ], { timeout: 30_000 });
  fs.writeFileSync(exe + ".sha", sha);
  return exe;
}

// ---- Linux X11 helpers -------------------------------------------------------

type LinuxGeom = { x: number; y: number; w: number; h: number };
let geomCache: { key: string; at: number; geom: LinuxGeom } | null = null;

function linuxX11Env(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    DISPLAY: process.env.DISPLAY || ":0",
    XAUTHORITY: process.env.XAUTHORITY || path.join(os.homedir(), ".Xauthority"),
  };
}

async function detectLinuxGeometry(monitor: "primary" | "virtual"): Promise<LinuxGeom> {
  const now = Date.now();
  if (geomCache && geomCache.key === monitor && now - geomCache.at < 10_000) {
    return geomCache.geom;
  }
  const fallback: LinuxGeom = { x: 0, y: 0, w: 1920, h: 1080 };
  let geom = fallback;
  try {
    const { stdout } = await execFileP("xrandr", ["--current"], { env: linuxX11Env(), timeout: 3000 });
    if (monitor === "virtual") {
      const m = stdout.match(/current\s+(\d+)\s*x\s*(\d+)/i);
      if (m) geom = { x: 0, y: 0, w: Number(m[1]), h: Number(m[2]) };
    } else {
      const pm = stdout.match(/\bconnected\s+primary\s+(\d+)x(\d+)\+(\d+)\+(\d+)/)
        || stdout.match(/\bconnected\s+(?:\S+\s+)?(\d+)x(\d+)\+(\d+)\+(\d+)/);
      if (pm) geom = { w: Number(pm[1]), h: Number(pm[2]), x: Number(pm[3]), y: Number(pm[4]) };
    }
  } catch { /* fallback 1920x1080 */ }
  // x11grab requires even dimensions when scaling/capturing
  geom = {
    x: geom.x,
    y: geom.y,
    w: Math.max(2, geom.w - (geom.w % 2)),
    h: Math.max(2, geom.h - (geom.h % 2)),
  };
  geomCache = { key: monitor, at: now, geom };
  return geom;
}

// ---- capture loop + MJPEG fan-out --------------------------------------------

let child: ChildProcess | null = null;
let childArgs = "";
let captureMon: "primary" | "virtual" = "primary";
const spawned = new Set<ChildProcess>();
let latest: Buffer | null = null;
let buf = Buffer.alloc(0);
const watchers = new Set<() => void>();

/** quality → screencap.exe args: maxWidth, jpegQuality, frameIntervalMs. */
const QUALITY: Record<string, string[]> = {
  sharp: ["1920", "75", "150"],
  auto: ["1600", "55", "250"],
  saver: ["1280", "35", "400"],
};

/** quality → Linux ffmpeg x11grab presets: maxWidth, mjpeg qscale, fps. */
const LINUX_QUALITY: Record<string, { maxW: number; q: number; fps: number }> = {
  sharp: { maxW: 1920, q: 4, fps: 8 },
  auto: { maxW: 1440, q: 6, fps: 5 },
  saver: { maxW: 1024, q: 10, fps: 3 },
};

async function ensureCaptureWindows(quality: string, monitor: "primary" | "virtual") {
  const args = [...(QUALITY[quality] ?? QUALITY.auto), monitor];
  const key = `win:${args.join(",")}`;
  if (child && childArgs === key) return;
  stopCapture();
  const exe = await ensureExe();
  if (child) return; // another request spawned it while compiling
  buf = Buffer.alloc(0);
  latest = null; // never flush a stale frame from the previous arg set
  childArgs = key;
  captureMon = monitor;
  const c = spawn(exe, [...args], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  child = c;
  spawned.add(c);
  c.stdout!.on("data", (d: Buffer) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      if (buf.length < 4) return;
      const len = buf.readUInt32LE(0);
      if (buf.length < 4 + len) return;
      latest = buf.subarray(4, 4 + len);
      buf = buf.subarray(4 + len);
      for (const fn of watchers) fn();
    }
  });
  const drop = () => { spawned.delete(c); if (child === c) child = null; };
  c.on("exit", drop);
  c.on("error", drop);
}

async function ensureCaptureLinux(quality: string, monitor: "primary" | "virtual") {
  const preset = LINUX_QUALITY[quality] ?? LINUX_QUALITY.auto;
  const geom = await detectLinuxGeometry(monitor);
  const key = `linux:${preset.maxW},${preset.q},${preset.fps},${geom.x},${geom.y},${geom.w},${geom.h}`;
  if (child && childArgs === key) return;
  stopCapture();
  buf = Buffer.alloc(0);
  latest = null;
  childArgs = key;
  captureMon = monitor;
  const env = linuxX11Env();
  const disp = env.DISPLAY || ":0";
  const ffArgs = [
    "-hide_banner", "-loglevel", "error",
    "-f", "x11grab",
    "-framerate", String(preset.fps),
    "-video_size", `${geom.w}x${geom.h}`,
    "-i", `${disp}+${geom.x},${geom.y}`,
    "-vf", `scale=min(${preset.maxW}\\,iw):-2`,
    "-f", "image2pipe",
    "-vcodec", "mjpeg",
    "-q:v", String(preset.q),
    "-",
  ];
  const c = spawn("ffmpeg", ffArgs, { stdio: ["ignore", "pipe", "pipe"], env });
  child = c;
  spawned.add(c);
  c.stdout!.on("data", (d: Buffer) => {
    buf = Buffer.concat([buf, d]);
    if (buf.length > 12 * 1024 * 1024) {
      buf = Buffer.alloc(0);
      return;
    }
    for (;;) {
      const soi = buf.indexOf(Buffer.from([0xff, 0xd8]));
      if (soi < 0) {
        if (buf.length > 2) buf = buf.subarray(buf.length - 1);
        return;
      }
      if (soi > 0) buf = buf.subarray(soi);
      const eoi = buf.indexOf(Buffer.from([0xff, 0xd9]), 2);
      if (eoi < 0) return;
      latest = buf.subarray(0, eoi + 2);
      buf = buf.subarray(eoi + 2);
      for (const fn of watchers) fn();
    }
  });
  c.stderr?.on("data", () => { /* keep pipe drained */ });
  const drop = () => { spawned.delete(c); if (child === c) child = null; };
  c.on("exit", drop);
  c.on("error", drop);
}

function stopCapture() {
  child = null;
  childArgs = "";
  for (const c of spawned) {
    try { c.kill("SIGTERM"); } catch { /* already gone */ }
    setTimeout(() => {
      if (c.exitCode === null) {
        try { c.kill("SIGKILL"); } catch { /* already gone */ }
      }
    }, 2000).unref();
  }
  spawned.clear();
}

/** `GET /api/admin/screen/live?q=auto|sharp|saver&mon=primary|virtual` — multipart JPEG stream. */
export async function streamScreen(res: ServerResponse, quality = "auto", monitor = "primary"): Promise<void> {
  const mon: "primary" | "virtual" = monitor === "virtual" ? "virtual" : "primary";
  const isWin = process.platform === "win32" && fs.existsSync(SRC);
  const isLinux = process.platform === "linux";
  if (!isWin && !isLinux) {
    res.writeHead(501, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "screen capture unavailable on this host" }));
    return;
  }
  try {
    if (isWin) await ensureCaptureWindows(quality, mon);
    else await ensureCaptureLinux(quality, mon);
  } catch (e) {
    res.writeHead(501, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
    return;
  }
  res.writeHead(200, {
    "Content-Type": "multipart/x-mixed-replace; boundary=screenframe",
    "Cache-Control": "no-cache, no-store",
    "Connection": "close",
    "X-Accel-Buffering": "no",
  });
  const write = () => {
    if (!latest || res.writableEnded || res.destroyed || res.writableNeedDrain) return;
    res.write(`--screenframe\r\nContent-Type: image/jpeg\r\nContent-Length: ${latest.length}\r\n\r\n`);
    res.write(latest);
    res.write("\r\n");
  };
  const cleanup = () => {
    if (!watchers.delete(write)) return;
    if (!watchers.size) { stopCapture(); latest = null; }
  };
  watchers.add(write);
  write(); // flush the newest frame immediately
  res.on("close", cleanup);
  res.on("error", cleanup);
}

// ---- input injection ------------------------------------------------------

const INJECT_SRC = path.join(SCRIPTS_DIR, "inputinject.cs");
const injectPath = () => path.join(dataDir, "screencap", "inputinject.exe");

let injectChild: ChildProcess | null = null;
let injectGeomKey = "";
let injectReady: Promise<ChildProcess> | null = null;

async function ensureInject(): Promise<ChildProcess> {
  if (process.platform === "linux") {
    const geom = await detectLinuxGeometry(captureMon);
    const key = `${geom.x},${geom.y},${geom.w},${geom.h}`;
    if (injectChild && injectGeomKey === key) return injectChild;
    if (injectChild) {
      try { injectChild.kill("SIGTERM"); } catch { /* gone */ }
      injectChild = null;
    }
    injectReady ??= (async () => {
      if (!fs.existsSync(LINUX_INJECT_SRC)) throw new Error("linux_inputinject.py missing");
      const c = spawn("python3", [LINUX_INJECT_SRC, String(geom.x), String(geom.y), String(geom.w), String(geom.h)], {
        stdio: ["pipe", "ignore", "ignore"],
        env: linuxX11Env(),
      });
      const drop = () => { if (injectChild === c) { injectChild = null; injectGeomKey = ""; } };
      c.on("exit", drop);
      c.on("error", drop);
      injectGeomKey = key;
      return c;
    })();
    try {
      injectChild = await injectReady;
      return injectChild;
    } finally {
      injectReady = null;
    }
  }

  if (injectChild) return injectChild;
  injectReady ??= (async () => {
    // Compile once next to screencap.exe (same sha-stamped pattern).
    const exe = injectPath();
    const sha = crypto.createHash("sha1").update(fs.readFileSync(INJECT_SRC)).digest("hex").slice(0, 12);
    let ok = false;
    try { ok = fs.existsSync(exe) && fs.readFileSync(exe + ".sha", "utf8").trim() === sha; } catch { /* rebuild */ }
    if (!ok) {
      const csc = findCsc();
      if (!csc) throw new Error("csc.exe not found (.NET Framework 4.x required)");
      fs.mkdirSync(path.dirname(exe), { recursive: true });
      await execFileP(csc, [
        "/nologo", "/target:exe", "/platform:anycpu",
        `/out:${exe}`, "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll", INJECT_SRC,
      ], { timeout: 30_000 });
      fs.writeFileSync(exe + ".sha", sha);
    }
    const c = spawn(exe, { stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
    const drop = () => { if (injectChild === c) injectChild = null; };
    c.on("exit", drop);
    c.on("error", drop);
    return c;
  })();
  try {
    injectChild = await injectReady;
    return injectChild;
  } finally {
    injectReady = null;
  }
}

/**
 * `POST /api/admin/screen/input` — one input event as JSON:
 *   {t:'move',u,v} {t:'button',btn:'l|r|m',down:bool} {t:'wheel',dy}
 *   {t:'key',vk,down:bool} {t:'text',text}
 */
export async function injectInput(body: unknown): Promise<void> {
  const isWin = process.platform === "win32" && fs.existsSync(INJECT_SRC);
  const isLinux = process.platform === "linux" && fs.existsSync(LINUX_INJECT_SRC);
  if (!isWin && !isLinux) {
    throw new Error("input injection unavailable on this host");
  }
  const o = body as Record<string, unknown>;
  let line: string | null = null;
  switch (o?.t) {
    case "move": {
      const u = Number(o.u), v = Number(o.v);
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1) line = `m ${u.toFixed(5)} ${v.toFixed(5)} ${captureMon}`;
      break;
    }
    case "button": {
      const btn = o.btn === "r" ? "r" : o.btn === "m" ? "m" : "l";
      line = `${o.down ? "d" : "u"} ${btn}`;
      break;
    }
    case "wheel": {
      const dy = Math.trunc(Number(o.dy) || 0);
      if (dy) line = `w ${dy}`;
      break;
    }
    case "key": {
      const vk = Math.trunc(Number(o.vk) || 0);
      if (vk > 0 && vk < 256) line = `k ${vk} ${o.down ? "down" : "up"}`;
      break;
    }
    case "text": {
      const s = String(o.text ?? "").slice(0, 4096);
      if (s) line = `t ${Buffer.from(s, "utf8").toString("base64")}`;
      break;
    }
  }
  if (!line) throw new Error("bad input event");
  const c = await ensureInject();
  c.stdin!.write(line + "\n");
}
