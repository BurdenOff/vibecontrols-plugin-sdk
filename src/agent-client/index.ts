/**
 * @vibecontrols/plugin-sdk/agent-client
 *
 * How a plugin's CLI commands reach the local agent's API (BOFF-33909).
 *
 * Plugin commands used to call `http://localhost:3005` with a key from an
 * environment variable the agent never sets, each with its own copy of that
 * code. An agent on any other port was unreachable, there was no
 * `--agent-url`, and the default agent answered 401. This module is the one
 * way to do it: the agent URL from the flag, the environment or the host
 * CLI, the key the host CLI hands out (for the agent at that URL on agents
 * that support it), profile-scoped paths, and errors that say what to do
 * next. It started as vibe-plugin-tunnel's agent client (BOFF-33848).
 */
import type { HostServices } from "../contract/index.js";

export const DEFAULT_AGENT_URL = "http://localhost:3005";

/** The config key under which the agent CLI hands out its API key. */
export const AGENT_API_KEY_CONFIG = "static-api-key";

/** Flags every plugin command accepts to pick its agent. */
export interface TargetFlags {
  agentUrl?: string;
}

/** Where the commands send their requests, and how they sign in. */
export interface AgentTarget {
  baseUrl: string;
  profile: string;
  headers: Record<string, string>;
}

type Env = Record<string, string | undefined>;

/** The agent the commands talk to, in priority order. */
export function resolveAgentBaseUrl(
  flags: TargetFlags,
  host: Pick<HostServices, "getAgentBaseUrl"> | undefined,
  env: Env = process.env,
): string {
  const raw =
    flags.agentUrl ||
    env.AGENT_BASE_URL ||
    env.AGENT_URL ||
    env.VIBE_AGENT_URL ||
    host?.getAgentBaseUrl?.() ||
    DEFAULT_AGENT_URL;
  return raw.trim().replace(/\/+$/, "");
}

/** The agent profile the commands act on. */
export function resolveProfile(env: Env = process.env): string {
  const profile = env.VIBECONTROLS_PROFILE || "default";
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(profile)) {
    throw new Error(`VIBECONTROLS_PROFILE '${profile}' is not a valid profile name.`);
  }
  return profile;
}

const LOCAL_AGENT_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1"]);

/** True when the URL points at this machine. */
export function isLocalAgentUrl(agentUrl: string): boolean {
  try {
    const hostname = new URL(agentUrl).hostname.toLowerCase().replace(/^\[|\]$/g, "");
    return LOCAL_AGENT_HOSTS.has(hostname);
  } catch {
    return false;
  }
}

/**
 * The agent API key for `baseUrl`. For an agent on this machine: the
 * environment (AGENT_API_KEY, X_AGENT_API_KEY or VIBE_AGENT_API_KEY), else
 * the key the agent CLI hands out for that agent, else
 * the key of the agent the CLI targets. For a remote URL the local key is
 * never sent; AGENT_API_KEY only with VIBECONTROLS_SEND_API_KEY_TO_REMOTE=1.
 */
export async function resolveApiKey(
  host: Pick<HostServices, "getConfig"> | undefined,
  baseUrl: string,
  env: Env = process.env,
): Promise<string | undefined> {
  const local = isLocalAgentUrl(baseUrl);
  // VIBE_AGENT_API_KEY is the name the backup, plan and code-server
  // commands documented before this client existed; it is still honoured.
  const envName = (["AGENT_API_KEY", "X_AGENT_API_KEY", "VIBE_AGENT_API_KEY"] as const).find(
    (name) => !!env[name],
  );
  const fromEnv = envName ? env[envName] : undefined;
  if (envName && fromEnv) {
    if (local || env.VIBECONTROLS_SEND_API_KEY_TO_REMOTE === "1") {
      return fromEnv;
    }
    throw new Error(
      `Refusing to send ${envName} to ${baseUrl}, which is not this machine. Set VIBECONTROLS_SEND_API_KEY_TO_REMOTE=1 only if you trust that agent, or unset ${envName}.`,
    );
  }
  if (!local) return undefined;
  try {
    // Agents from BOFF-33909 on serve the key of the agent at a given URL;
    // older ones only the key of the agent the CLI targets.
    const forUrl = await host?.getConfig?.(`${AGENT_API_KEY_CONFIG}:${baseUrl}`);
    if (forUrl) return forUrl;
    return (await host?.getConfig?.(AGENT_API_KEY_CONFIG)) || undefined;
  } catch {
    return undefined;
  }
}

export async function resolveAgentTarget(
  flags: TargetFlags,
  host: HostServices | undefined,
  env: Env = process.env,
): Promise<AgentTarget> {
  const profile = resolveProfile(env);
  const baseUrl = resolveAgentBaseUrl(flags, host, env);
  const key = await resolveApiKey(host, baseUrl, env);
  return {
    baseUrl,
    profile,
    headers: key ? { "x-agent-api-key": key } : {},
  };
}

/**
 * The profile-scoped URL of an agent API path: `/backup/status` becomes
 * `<agent>/api/profiles/<profile>/backup/status`.
 */
export function agentApiUrl(target: AgentTarget, apiPath: string): string {
  const path = apiPath.startsWith("/") ? apiPath : `/${apiPath}`;
  return `${target.baseUrl}/api/profiles/${encodeURIComponent(target.profile)}${path}`;
}

function isConnectionRefused(err: unknown): boolean {
  const code = err && typeof err === "object" ? (err as { code?: unknown }).code : undefined;
  const message = err instanceof Error ? err.message : String(err);
  return (
    code === "ECONNREFUSED" ||
    code === "ConnectionRefused" ||
    /ECONNREFUSED|ConnectionRefused|Unable to connect/i.test(message)
  );
}

export interface AgentRequestOptions {
  /** The plugin package that serves the path, named in the 404 advice. */
  pluginPackage?: string;
  /** Override fetch (tests). */
  fetchImpl?: typeof fetch;
}

type AgentMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * The agent answered, but with an error status. `status` and the parsed
 * `body` (undefined when it was not JSON) let a command act on the agent's
 * own error code, for example a different exit code for a conflict.
 */
export class AgentRequestError extends Error {
  readonly status: number;
  readonly body: unknown;
  constructor(message: string, status: number, body: unknown) {
    super(message);
    this.name = "AgentRequestError";
    this.status = status;
    this.body = body;
  }
}

interface AgentAnswer {
  /** The parsed JSON body, or undefined when the body was empty. */
  parsed: unknown;
}

/**
 * Sends one request and turns every failure into an error that says what to
 * do next: an agent that does not answer, a missing or wrong key, a plugin
 * the agent has not loaded, or the agent's own error message. A successful
 * answer is returned with its body parsed (undefined when it was empty).
 */
async function sendAgentRequest(
  target: AgentTarget,
  method: AgentMethod,
  apiPath: string,
  body: unknown,
  opts: AgentRequestOptions,
): Promise<AgentAnswer> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await fetchImpl(agentApiUrl(target, apiPath), {
      method,
      headers:
        body === undefined
          ? target.headers
          : { "Content-Type": "application/json", ...target.headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    if (isConnectionRefused(err)) {
      throw new Error(
        `No agent answered at ${target.baseUrl}. See which agents run and on which port with \`vibe list\`, then pass --agent-url http://localhost:<port>, or start the agent with \`vibe start\`.`,
        { cause: err },
      );
    }
    throw err;
  }
  const text = await res.text().catch(() => "");
  let parsed: unknown;
  try {
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    parsed = undefined;
  }
  if (res.status === 401 || res.status === 403) {
    throw new AgentRequestError(
      `The agent at ${target.baseUrl} refused the request (${res.status}). Run the command on the agent's machine as the user who started it, or set AGENT_API_KEY to the key shown by \`vibe key show --show-secret\`.`,
      res.status,
      parsed,
    );
  }
  if (res.status === 404 && opts.pluginPackage && parsed === undefined) {
    throw new AgentRequestError(
      `The agent at ${target.baseUrl} does not serve ${apiPath}. Install the plugin with \`vibe plugin install ${opts.pluginPackage}\`, then restart the agent with \`vibe restart\`.`,
      res.status,
      parsed,
    );
  }
  if (!res.ok) {
    const fields =
      parsed && typeof parsed === "object"
        ? (parsed as { error?: unknown; message?: unknown; details?: unknown })
        : {};
    const detail =
      [fields.error, fields.message, fields.details]
        .filter((v): v is string => typeof v === "string" && v.length > 0)
        .join(": ") || text;
    throw new AgentRequestError(
      `${method} ${apiPath} failed (${res.status})${detail ? `: ${detail}` : ""}`,
      res.status,
      parsed,
    );
  }
  if (parsed === undefined && text.length > 0) {
    throw new Error(
      `${method} ${apiPath}: the agent at ${target.baseUrl} did not answer with JSON.`,
    );
  }
  return { parsed };
}

/**
 * One request to the agent's API that answers with JSON. Failures say what
 * to do next: an agent that does not answer, a missing or wrong key, a
 * plugin the agent has not loaded, an answer that is not JSON, or the
 * agent's own error message.
 */
export async function agentRequest<T>(
  target: AgentTarget,
  method: AgentMethod,
  apiPath: string,
  body?: unknown,
  opts: AgentRequestOptions = {},
): Promise<T> {
  const { parsed } = await sendAgentRequest(target, method, apiPath, body, opts);
  if (parsed === undefined) {
    throw new Error(
      `${method} ${apiPath}: the agent at ${target.baseUrl} did not answer with JSON.`,
    );
  }
  // The agent's route defines the answer's shape; the caller names it.
  return parsed as T;
}

/**
 * One request to the agent's API whose success carries no body that the
 * command needs, such as a DELETE answered with 204 No Content. Failures
 * are reported exactly like agentRequest's.
 */
export async function agentRequestNoContent(
  target: AgentTarget,
  method: AgentMethod,
  apiPath: string,
  body?: unknown,
  opts: AgentRequestOptions = {},
): Promise<void> {
  await sendAgentRequest(target, method, apiPath, body, opts);
}
