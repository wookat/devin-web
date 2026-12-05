import crypto from "node:crypto";
import child_process from "node:child_process";
import fs from "node:fs";
import type http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type WebSocket from "ws";
import { meta } from "./dwstore.js";
import type { ApiContext } from "./routes.js";
import { notifySessionCtx } from "./sessionplace.js";
import { ShellDecoder } from "./shelltext.js";
import { sshInteractive } from "./ssh.js";
import { translatePsInput } from "./psops.js";
import { killTerminalTree, trackTerminalProcess } from "./termprocess.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const POSIX_PTY_HELPER = path.resolve(__dirname, "..", "..", "scripts", "posix_pty.py");

let cachedPython3: string | null | undefined;
function findPython3(): string | null {
  if (cachedPython3 !== undefined) return cachedPython3;
  if (process.platform === "win32" || !fs.existsSync(POSIX_PTY_HELPER)) {
    cachedPython3 = null;
    return null;
  }
  for (const bin of ["python3", "/usr/bin/python3", "/usr/local/bin/python3"]) {
    try {
      const r = child_process.spawnSync(bin, ["-c", "import pty"], { stdio: "ignore", timeout: 2000 });
      if (r.status === 0) {
        cachedPython3 = bin;
        return bin;
      }
    } catch { /* try next */ }
  }
  cachedPython3 = null;
  return null;
}

export interface TermWsDeps {
  getCtx: () => ApiContext;
  sessionCwd: Map<string, string>;
  sessionSsh: Map<string, string>;
  primaryCwd: string;
}

/** Attach one interactive `/ws/term` client socket to a local shell, POSIX
 *  kernel PTY (`scripts/posix_pty.py`), or remote SSH session. */
export function attachTermWs(ws: WebSocket, req: http.IncomingMessage, deps: TermWsDeps): void {
  const ctx = deps.getCtx();
  const q = new URL(req.url ?? "", "http://x").searchParams;
  const sid = q.get("session") ?? "";
  const baseId = sid.startsWith("sub:") ? sid.slice(4).split(":")[0] : sid;
  const cwd = (baseId && deps.sessionCwd.get(baseId)) || deps.primaryCwd;
  const run = q.get("run");
  const arg = (q.get("arg") ?? "").trim();
  const cols0 = Math.max(20, Math.min(500, Number(q.get("cols")) || 80));
  const rows0 = Math.max(5, Math.min(200, Number(q.get("rows")) || 24));

  let command = process.platform === "win32" ? "powershell.exe" : (process.env.SHELL || "/bin/bash");
  let args: string[] = process.platform === "win32" ? ["-NoLogo", "-NoProfile", "-Command", "-"] : ["-i"];
  let shellKind: "powershell" | "cmd" | "posix" = process.platform === "win32" ? "powershell" : "posix";
  if (run === "cmd" && process.platform === "win32") {
    command = "cmd.exe";
    args = [];
    shellKind = "cmd";
  }

  const sessSsh = (baseId && (deps.sessionSsh.get(baseId) ?? meta(ctx, baseId).ssh)) || null;
  const sshArgOk = /^[A-Za-z0-9_.:/@-]{1,200}$/.test(arg);
  if (run === "ssh" && sshArgOk) {
    command = "devin";
    args = ["ssh", arg];
  } else if (!sessSsh && run === "forward" && sshArgOk) {
    const ports = (q.get("ports") ?? "").split(/[\s,]+/).filter((x) => /^\d{1,5}(:\d{1,5})?$/.test(x));
    if (ports.length) {
      command = "devin";
      args = ["forward", arg, ...ports];
    }
  }

  const send = (o: unknown) => {
    if (ws.readyState !== ws.OPEN) return;
    if (ws.bufferedAmount > 8 * 1024 * 1024) {
      try { ws.terminate(); } catch {}
      return;
    }
    ws.send(JSON.stringify(o));
  };

  const py3 = !sessSsh && process.platform !== "win32" ? findPython3() : null;
  const localPosixPty = !!py3 && !(run === "forward" && sshArgOk);
  const pty = !!sessSsh || (run === "ssh" && sshArgOk) || localPosixPty;
  const localPs = !sessSsh && command === "powershell.exe";
  const grouped = process.platform !== "win32" && !sessSsh;

  const termId = `term-${crypto.randomUUID().slice(0, 8)}`;
  const pendingCmds: string[] = [];
  const PS_SENTINEL = `[Console]::Out.Write([string][char]27+']6973;C;'+$(if($null -ne $global:LASTEXITCODE){$global:LASTEXITCODE}elseif($?){0}else{1})+[char]7)`;
  const SENTINEL_RE = /\x1b\]6973;C;(-?\d+)\x07/;
  let sentinelCarry = "";
  const stripSentinels = (text: string): string => {
    if (!text.includes("\x1b]") && !sentinelCarry) return text;
    let buf = sentinelCarry + text;
    sentinelCarry = "";
    let m: RegExpExecArray | null;
    while ((m = SENTINEL_RE.exec(buf))) {
      const line = pendingCmds.shift() ?? "";
      notifySessionCtx(baseId, "_cognition.ai/terminal/commandCompleted", { commandLine: line, cwd, exitCode: Number(m[1]) });
      buf = buf.slice(0, m.index) + buf.slice(m.index + m[0].length);
    }
    const tail = buf.lastIndexOf("\x1b]");
    if (tail >= 0 && !buf.includes("\x07", tail)) {
      sentinelCarry = buf.slice(tail);
      buf = buf.slice(0, tail);
    }
    return buf;
  };

  let proc: child_process.ChildProcess | null = null;
  let killed = false;
  let finished = false;
  let ready = false;
  let interrupted = false;
  let stopping: Promise<void> | undefined;
  const stop = () => {
    if (finished || !proc) return;
    return (stopping ??= killTerminalTree(proc, grouped).catch((e) => {
      stopping = undefined;
      throw e;
    }));
  };

  const wire = (p: child_process.ChildProcess, alreadySpawned = false) => {
    proc = p;
    trackTerminalProcess(p, grouped);
    const out = new ShellDecoder(shellKind === "cmd" && !sessSsh);
    const err = new ShellDecoder(shellKind === "cmd" && !sessSsh);
    p.stdout?.on("data", (d: Buffer) => {
      const text = out.push(d);
      const clean = localPs ? stripSentinels(text) : text;
      if (clean) send({ d: clean });
    });
    p.stderr?.on("data", (d: Buffer) => send({ d: err.push(d) }));
    p.stdin?.on("error", () => {});
    const finish = (code: number | null) => {
      if (finished) return;
      finished = true;
      ready = false;
      const tail = out.flush() + err.flush();
      if (tail) send({ d: tail });
      send({ exit: code, interrupted });
      try { ws.close(); } catch {}
    };
    p.on(!p.pid ? "exit" : "close", finish);
    p.on("error", (e) => {
      send({ d: `\r\n[spawn] ${e.message}\r\n` });
      finish(-1);
    });
    const markReady = () => {
      ready = true;
      send({ ready: true });
    };
    if (alreadySpawned) markReady();
    else p.once("spawn", markReady);
  };

  ws.on("message", (raw) => {
    try {
      const m = JSON.parse(String(raw));
      if (m.kill) {
        killed = true;
        ready = false;
        void stop()?.catch((e) => console.warn("[term kill]", e));
        return;
      }
      if (typeof m.cols === "number" && typeof m.rows === "number" && localPosixPty && ready && !killed) {
        const c = Math.max(20, Math.min(500, Math.floor(m.cols)));
        const r = Math.max(5, Math.min(200, Math.floor(m.rows)));
        try { proc?.stdin?.write(`\x1b]6973;W;${c};${r}\x07`); } catch {}
        return;
      }
      if (m.interrupt && !pty && ready) {
        interrupted = true;
        ready = false;
        void stop()?.catch((e) => {
          interrupted = false;
          ready = true;
          send({ d: `\r\n[interrupt failed] ${e.message}\r\n`, ready: true });
        });
        return;
      }
      if (typeof m.d === "string") {
        if (!ready || killed || m.d.length > 64 * 1024) return;
        const d = localPs ? translatePsInput(m.d) : m.d;
        const sentLines = localPs && baseId
          ? d.split(/\r\n?|\n/).map((x: string) => x.trim()).filter((x: string) => x && !x.startsWith(PS_SENTINEL.slice(0, 20)))
          : [];
        try {
          proc?.stdin?.write((sentLines.length ? "$global:LASTEXITCODE=$null\n" : "") + d);
          if (sentLines.length) proc?.stdin?.write(sentLines.map(() => PS_SENTINEL).join("\n") + "\n");
        } catch {}
        for (const line of sentLines) pendingCmds.push(line);
        if (sentLines.length) notifySessionCtx(baseId, "_cognition.ai/terminal/commandStarted", { terminalId: termId, commandLine: sentLines[0], cwd });
      }
    } catch {}
  });

  ws.on("close", () => {
    killed = true;
    ready = false;
    void stop()?.catch((e) => console.warn("[term close]", e));
  });

  send({
    shell: pty ? "pty" : "pipe",
    ready: false,
    hint: pty ? "POSIX shell command" : localPs ? "Windows PowerShell 5.1 command" : shellKind === "cmd" ? "cmd.exe command" : "POSIX shell command",
  });
  if (!localPosixPty) {
    send({ d: `\x1b[90m[${cwd}]${pty ? "" : ` ${localPs ? shellKind : command}`}\x1b[0m\r\n` });
  }

  if (sessSsh && !(run === "ssh" && sshArgOk)) {
    sshInteractive(String(sessSsh)).then((p) => {
      if (killed || ws.readyState !== ws.OPEN) {
        try { p.kill(); } catch {}
        return;
      }
      wire(p, true);
    }).catch((e) => {
      send({ d: `\r\n\x1b[31m[ssh] ${e instanceof Error ? e.message : e}\x1b[0m\r\n` });
      try { ws.close(); } catch {}
    });
  } else {
    try {
      const spawnCmd = localPosixPty ? py3! : command;
      const spawnArgs = localPosixPty
        ? ["-u", POSIX_PTY_HELPER, String(cols0), String(rows0), command, ...args]
        : args;
      const p = child_process.spawn(spawnCmd, spawnArgs, {
        cwd,
        env: process.env,
        windowsHide: true,
        detached: grouped,
      });
      if (localPs) {
        try {
          p.stdin?.write("[Console]::InputEncoding=[Text.UTF8Encoding]::new($false); [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $OutputEncoding=[Text.UTF8Encoding]::new($false)\n");
        } catch {}
      }
      wire(p);
    } catch (e) {
      finished = true;
      send({ d: `\r\n[spawn] ${e instanceof Error ? e.message : e}\r\n`, exit: -1 });
      try { ws.close(); } catch {}
    }
  }
}
