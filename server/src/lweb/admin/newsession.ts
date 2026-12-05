/**
 * lweb/admin/newsession — the session-creation surface: sessions
 * list/register/new, session-less upload staging, composer-meta (draft
 * composer data), and the agents registry GET/PUT.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { ApiContext } from "../../routes.js";
import { stageUpload } from "../../uploads.js";
import { loadReg, saveReg, meta } from "../../dwstore.js";
import { remapLegacyCwd } from "../../store.js";

import { sessionConfig, agentLevelConfig, sessionStatus, listLocalSessions, listRegistrySessions } from "../../sessionview.js";
import { dispatchPrompt } from "../../sessionprompt.js";
import {markLoadedOn } from "../../sessionplace.js";
import { isDraining } from "../../sessionlive.js";
import { captureLoadResponse, agentCfg, accountCfg, type ConfigOption } from "../../sessioncfg.js";
import { agentById, agentCheck, agentCheckSWR, listAgents, probeAgent, saveUserAgents } from "../../agents.js";
import { publicSshHost } from "../../ssh.js";
import { json, readJson } from "../../httputil.js";
import { scanLocalSkills } from "../admin.js";

export async function handleNewSession(ctx: ApiContext, req: IncomingMessage, res: ServerResponse, url: URL, m: string, p: string, parts: string[]): Promise<boolean> {
  // GET /api/admin/sessions — classic admin list
  if (p === "/api/admin/sessions" && m === "GET") {
    const sessions = (await listLocalSessions(ctx)).map((s) => {
      const m2 = meta(ctx, s.id);
      const lastMsg = ctx.sessionLog.lastMessage(s.id);
      return {
        id: s.id, devin_session_id: s.id, title: m2.title ?? s.title, devin_title: s.title,
        permission: m2.permission ?? "detailed", archived: m2.archived ? 1 : 0, pinned: m2.pinned ? 1 : 0,
        created_at: s.updated, status: sessionStatus(ctx, s.id).status,
        status_message: null, last_message: lastMsg?.body?.slice(0, 200) ?? "",
        last_timestamp: lastMsg?.ts ?? s.updated, share_url: loadReg(ctx).sessions[s.id]?.shared ? `/s/${s.id}?t=local` : null,
      };
    });
    json(res, 200, { sessions });
    return true;
  }

  // POST /api/admin/sessions — register a session id (no-op record locally)
  if (p === "/api/admin/sessions" && m === "POST") {
    const body = await readJson(req);
    const id = String(body.devin_session_id ?? body.id ?? "");
    if (!id) { json(res, 400, { error: "missing session id" }); return true; }
    if (body.title) meta(ctx, id).title = String(body.title);
    saveReg();
    json(res, 200, { ok: true, id });
    return true;
  }

  // POST /api/admin/sessions/new — create a local session (+ optional task)
  // body.agent picks the ACP agent (devin default; user registry in
  // agents.json adds generic CLIs). Agent is a session-lifetime property —
  // persisted in dw.json meta so reloads route to the right process.
  if (p === "/api/admin/sessions/new" && m === "POST") {
    if (isDraining()) { json(res, 503, { error: "server restarting" }); return true; }
    const body = await readJson(req);
    // `ssh` runs the agent on a REMOTE host — only targets configured in
    // prefs.sshHosts are accepted (the web has no auth). The cwd is then
    // a path on the remote machine.
    const sshReq = typeof body.ssh === "string" && body.ssh.trim() ? body.ssh.trim() : null;
    const sshHosts = loadReg(ctx).prefs?.sshHosts ?? [];
    const sshHost = sshReq ? sshHosts.find((h) => h.target === sshReq) ?? null : null;
    if (sshReq && !sshHost) { json(res, 400, { error: "ssh target not configured — add it in the local/remote picker" }); return true; }
    const ssh = sshHost?.target ?? null;
    const cwd = ssh ? String(body.cwd ?? sshHost?.cwd ?? "~") : String(body.cwd ?? ctx.primaryCwd);
    const agent = agentById(body.agent);
    const acp = agent.multiSession
      ? await ctx.manager.get(cwd, agent, ssh)
      : await ctx.manager.startForSession(cwd, agent, ssh);
    const s = await acp.newSession(cwd);
    if (!agent.multiSession) {
      ctx.manager.bindSession(s.sessionId, acp);
      ctx.store.addAgentSession(s.sessionId, agent.id, cwd);
    }
    ctx.sessionCwd.set(s.sessionId, ssh ? cwd : remapLegacyCwd(cwd));
    if (ssh) ctx.sessionSsh.set(s.sessionId, ssh);
    captureLoadResponse(s.sessionId, s, agent.id, acp.account ?? null);
        // Pin the owning process or the next prompt re-loads onto a pooled
    // acp and devin rejects it ("already open in another process").
    markLoadedOn(s.sessionId, acp);
    const mm = meta(ctx, s.sessionId);
    if (body.title) mm.title = String(body.title);
    if (body.folder) mm.folder = String(body.folder);
    if (agent.id !== "devin") mm.agent = agent.id;
    if (ssh) mm.ssh = ssh;
    saveReg();
    const task = String(body.task ?? "").trim();
    // apply last-used model/mode — desktop carries the pick into new
    // sessions. Independent groups, parallel RPC (serial awaited round-trips
    // used to add a few hundred ms per pick to session creation).
    await Promise.allSettled(Object.entries(loadReg(ctx).lastConfig ?? {}).map(([cfgId, val]) =>
      cfgId === "mode" || cfgId === "_mode" ? acp.setMode(s.sessionId, val) : acp.setConfigOption(s.sessionId, cfgId, val)));
    const atts = Array.isArray(body.attachments) ? body.attachments : [];
    if (task || atts.length) dispatchPrompt(ctx, s.sessionId, task || " ", atts);
    json(res, 200, { ok: true, id: s.sessionId, devin_session_id: s.sessionId });
    return true;
  }

  // Session-less staging for the /admin/new draft composer — same raw-body
  // contract as the session-scoped upload-stage.
  if (p === "/api/admin/upload-stage" && m === "POST") {
    json(res, 200, await stageUpload(req, ctx.store, url.searchParams.get("filename")));
    return true;
  }

  if (p === "/api/admin/composer-meta" && m === "GET") {
    // Registry-only listing — the live session/list walk (paginated RPC +
    // a possible cold acp spawn inside manager.get) used to sit in this
    // endpoint's critical path, pinning the draft composer's model/mode
    // pills at "…" for seconds. The @-mention list tolerates journaled
    // rows; the sidebar still polls the live list for real state.
    const listed = listRegistrySessions(ctx);
    const sessions = listed.slice(0, 30).map((s) => ({ id: s.id, title: s.title, snippet: "" }));
    // slash commands + repos from any currently-loaded session's config
    let commands: { command: string; description: string; hint?: string }[] = [];
    // Workspace dirs — feeds the @工作区 mention, the draft dir picker's
    // 项目 group, and the scan dialog's cwd dropdown. Derived live: cwds of
    // known sessions (MRU by updated, ssh remotes excluded) unioned with
    // the legacy dw.json workspaces list — its only writer is the old
    // POST /api/sessions route, so session dirs are the reliable source.
    const reg = loadReg(ctx);
    const seenDir = new Set<string>();
    const normDir = (w: string) => w.replace(/[\\/]+/g, "/").replace(/\/+$/, "").toLowerCase();
    const repos = [
      ...listed
        .filter((s) => !reg.sessions[s.id]?.ssh)
        .sort((a, b) => (b.updated || "").localeCompare(a.updated || ""))
        .map((s) => s.cwd),
      ...(ctx.store.workspaces() ?? []),
    ]
      .filter((w) => !!w && !seenDir.has(normDir(w)) && (seenDir.add(normDir(w)), true))
      .slice(0, 50)
      .map((w) => ({ name: String(w).replace(/[\\/]+$/, "").split(/[\\/]/).pop() || String(w), org: String(w) }));
    // best-effort: pull commands from the most recently-active session —
    // rank by the listing's `updated` field, not per-session log tails
    // (the old loop hydrated every listed ring just to find the newest).
    let newestTs = 0, newestId = "";
    for (const s of listed) {
      const t = Date.parse(s.updated ?? "") || 0;
      if (t > newestTs) { newestTs = t; newestId = s.id; }
    }
    if (newestId) {
      commands = sessionConfig(ctx, newestId).commands.map((c) => ({ command: c.name, description: c.description ?? "", hint: c.input?.hint }));
    }
    // No session replayed its commands yet this boot — the agent-level
    // fallback inside sessionConfig (last load-response / last seen set)
    // still resolves against any known session id.
    if (!commands.length && sessions[0]) {
      commands = sessionConfig(ctx, sessions[0].id).commands.map((c) => ({ command: c.name, description: c.description ?? "", hint: c.input?.hint }));
    }
    // Draft-page cfg: agent-level modes/configOptions/model so the
    // /admin/new composer shows the real mode+model pills before any
    // session exists (same lastAgentCfg fallback sessionConfig uses).
    const wantAgent = url.searchParams.get("agent") ?? "";
    const wantA = wantAgent || "devin";
    // devin catalogs are per-account — prefer the pick's own capture. When
    // it's absent the agent-keyed cache still fills modes/commands, but the
    // MODEL group must not leak the other account's catalog → nulled below.
    const acc = wantA === "devin" ? accountCfg(ctx.accounts.pick()) : undefined;
    const ac = wantAgent ? (acc ?? agentCfg(wantAgent)) : acc;
    const EMPTY_CFG = { options: null, mode: null, commands: [], model: null } as unknown as ReturnType<typeof sessionConfig>;
    const peerSid = sessions.find((s) => (meta(ctx, s.id).agent ?? "devin") === wantA)?.id
      ?? Object.keys(loadReg(ctx).sessions).find((sid) => (loadReg(ctx).sessions[sid].agent ?? "devin") === wantA);
    const cfg = (ac && (ac.configOptions?.length || ac.modes))
      ? agentLevelConfig(ac as { configOptions?: ConfigOption[]; modes?: { currentModeId: string; availableModes?: { id: string; name?: string }[] } | null })
      : (wantAgent
          ? (peerSid ? sessionConfig(ctx, peerSid) : EMPTY_CFG)
          : sessionConfig(ctx, peerSid ?? sessions[0]?.id ?? ""));
    // Never-seen account → the model catalog fell back to an ambiguous
    // (possibly previous-account) source — hide it rather than lie.
    if (wantA === "devin" && !acc && cfg.model) cfg.model = null;
    // Enabled agents for the draft picker's dropdown (disabled entries
    // stay hidden — their existing sessions still run via meta.agent).
    const checks = await Promise.all(listAgents().map(async (a) => [a, a.disabled ? null : await agentCheckSWR(a)] as const));
    const agents = checks.filter(([, c]) => c?.installed).map(([a]) => ({ id: a.id, label: a.label }));
    // Playbooks are local (reg.playbooks) — the composer `!` trigger lists
    // them and selecting one expands its prompt into the input. `shortcut`
    // carries the macro so the UI can show `!macro` like the official app.
    const playbooks = Object.values(reg.playbooks ?? {})
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((p) => ({ name: p.name, shortcut: p.macro ?? "", author: "", prompt: p.prompt }));
    const { listSecrets } = await import("../../secrets.js");
    const secrets = listSecrets(ctx).map((s) => ({ name: s.name, description: s.description }));
    json(res, 200, { commands, skills: scanLocalSkills(ctx), playbooks, secrets, macros: [], repos, sessions, primary_cwd: ctx.primaryCwd, cfg, last_config: loadReg(ctx).lastConfigAgent && loadReg(ctx).lastConfigAgent === (wantAgent || "devin") ? (loadReg(ctx).lastConfig ?? {}) : {}, agents, ssh_hosts: (loadReg(ctx).prefs?.sshHosts ?? []).map(publicSshHost) });
    return true;
  }

  // Agent registry: GET lists every entry (builtin + user) with install
  // probe status; PUT rewrites the user layer (agents.json) wholesale.
  if (p === "/api/admin/agents" && m === "GET") {
    const probe = url.searchParams.get("probe") === "1";
    const rows = await Promise.all(listAgents().map(async (a) => ({
      id: a.id,
      label: a.label,
      command: a.command,
      args: a.args,
      multiSession: a.multiSession,
      versionArgs: a.versionArgs,
      env: a.env,
      shell: a.shell === true,
      custom: !!a.custom,
      enabled: !a.disabled,
      check: probe ? (await agentCheck(a)) : null,
    })));
    json(res, 200, { agents: rows });
    return true;
  }
  if (p === "/api/admin/agents" && m === "PUT") {
    const body = await readJson(req);
    const list = Array.isArray(body?.agents) ? body.agents : [];
    const r = saveUserAgents(list);
    json(res, 200, r);
    return true;
  }

  return false;
}
