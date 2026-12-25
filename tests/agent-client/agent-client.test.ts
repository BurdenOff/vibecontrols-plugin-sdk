/**
 * BOFF-33909: plugin commands reach the agent they are pointed at, with
 * that agent's key, and say what to do when they cannot.
 */
import { describe, expect, it, mock } from "bun:test";

import {
  AgentRequestError,
  agentRequest,
  agentRequestNoContent,
  agentApiUrl,
  isLocalAgentUrl,
  resolveAgentBaseUrl,
  resolveAgentTarget,
  resolveApiKey,
  resolveProfile,
  type AgentTarget,
} from "../../src/agent-client/index.js";

const target: AgentTarget = {
  baseUrl: "http://localhost:3205",
  profile: "default",
  headers: { "x-agent-api-key": "k" },
};

function answer(status: number, body: string): typeof fetch {
  return mock(() => Promise.resolve(new Response(body, { status }))) as unknown as typeof fetch;
}

describe("resolveAgentBaseUrl", () => {
  it("prefers the flag, then the environment, then the host", () => {
    const host = { getAgentBaseUrl: () => "http://localhost:3105/" };
    expect(resolveAgentBaseUrl({ agentUrl: "http://localhost:1/" }, host, {})).toBe(
      "http://localhost:1",
    );
    expect(resolveAgentBaseUrl({}, host, { AGENT_URL: "http://localhost:2" })).toBe(
      "http://localhost:2",
    );
    expect(resolveAgentBaseUrl({}, host, {})).toBe("http://localhost:3105");
    expect(resolveAgentBaseUrl({}, undefined, {})).toBe("http://localhost:3005");
  });
});

describe("resolveProfile", () => {
  it("uses VIBECONTROLS_PROFILE and refuses an invalid name", () => {
    expect(resolveProfile({})).toBe("default");
    expect(resolveProfile({ VIBECONTROLS_PROFILE: "acw" })).toBe("acw");
    expect(() => resolveProfile({ VIBECONTROLS_PROFILE: "../x" })).toThrow(
      "not a valid profile name",
    );
  });
});

describe("resolveApiKey", () => {
  it("asks the host for the key of the agent at that URL first", async () => {
    const getConfig = mock((key: string) =>
      Promise.resolve(key === "static-api-key:http://localhost:3305" ? "second" : "first"),
    );
    expect(await resolveApiKey({ getConfig }, "http://localhost:3305", {})).toBe("second");
  });

  it("falls back to the key of the agent the CLI targets (older agents)", async () => {
    const getConfig = mock((key: string) =>
      Promise.resolve(key === "static-api-key" ? "first" : undefined),
    );
    expect(await resolveApiKey({ getConfig }, "http://localhost:3305", {})).toBe("first");
  });

  it("uses AGENT_API_KEY for a local agent and never sends it elsewhere unasked", async () => {
    expect(
      await resolveApiKey(undefined, "http://127.0.0.1:3005", {
        AGENT_API_KEY: "env",
      }),
    ).toBe("env");
    await expect(
      resolveApiKey(undefined, "https://agent.example.com", {
        AGENT_API_KEY: "env",
      }),
    ).rejects.toThrow("Refusing to send AGENT_API_KEY");
    expect(
      await resolveApiKey(undefined, "https://agent.example.com", {
        AGENT_API_KEY: "env",
        VIBECONTROLS_SEND_API_KEY_TO_REMOTE: "1",
      }),
    ).toBe("env");
  });

  it("still honours VIBE_AGENT_API_KEY, after AGENT_API_KEY", async () => {
    expect(
      await resolveApiKey(undefined, "http://localhost:3005", {
        VIBE_AGENT_API_KEY: "legacy",
      }),
    ).toBe("legacy");
    expect(
      await resolveApiKey(undefined, "http://localhost:3005", {
        AGENT_API_KEY: "new",
        VIBE_AGENT_API_KEY: "legacy",
      }),
    ).toBe("new");
    await expect(
      resolveApiKey(undefined, "https://agent.example.com", {
        VIBE_AGENT_API_KEY: "legacy",
      }),
    ).rejects.toThrow("Refusing to send VIBE_AGENT_API_KEY");
  });

  it("gives a remote agent no local key", async () => {
    const getConfig = mock(() => Promise.resolve("local"));
    expect(await resolveApiKey({ getConfig }, "https://agent.example.com", {})).toBeUndefined();
    expect(getConfig).not.toHaveBeenCalled();
  });

  it("treats a failing host as no key", async () => {
    const getConfig = mock(() => Promise.reject(new Error("locked")));
    expect(await resolveApiKey({ getConfig }, "http://localhost:3005", {})).toBeUndefined();
  });
});

describe("isLocalAgentUrl and agentApiUrl", () => {
  it("knows this machine", () => {
    expect(isLocalAgentUrl("http://[::1]:3005")).toBe(true);
    expect(isLocalAgentUrl("http://10.0.0.2:3005")).toBe(false);
    expect(isLocalAgentUrl("not a url")).toBe(false);
  });

  it("builds the profile-scoped path", () => {
    expect(agentApiUrl({ ...target, profile: "a b" }, "backup/status")).toBe(
      "http://localhost:3205/api/profiles/a%20b/backup/status",
    );
  });

  it("puts the key in the headers of the target", async () => {
    const t = await resolveAgentTarget(
      { agentUrl: "http://localhost:3205" },
      { getConfig: () => Promise.resolve("k") },
      {},
    );
    expect(t.headers).toEqual({ "x-agent-api-key": "k" });
  });
});

describe("agentRequest", () => {
  it("returns the agent's JSON", async () => {
    const data = await agentRequest<{ ok: boolean }>(target, "GET", "/backup/status", undefined, {
      fetchImpl: answer(200, '{"ok":true}'),
    });
    expect(data.ok).toBe(true);
  });

  it("says how to sign in on 401", async () => {
    await expect(
      agentRequest(target, "GET", "/backup/status", undefined, {
        fetchImpl: answer(401, "{}"),
      }),
    ).rejects.toThrow("vibe key show --show-secret");
  });

  it("says how to install the plugin when the agent has no such route", async () => {
    await expect(
      agentRequest(target, "GET", "/backup/status", undefined, {
        fetchImpl: answer(404, ""),
        pluginPackage: "@vibecontrols/vibe-plugin-agent-backup",
      }),
    ).rejects.toThrow("vibe plugin install @vibecontrols/vibe-plugin-agent-backup");
  });

  it("shows a plugin's own 404 answer", async () => {
    await expect(
      agentRequest(target, "GET", "/backup/b1", undefined, {
        fetchImpl: answer(404, '{"error":"backup b1 not found"}'),
        pluginPackage: "@vibecontrols/vibe-plugin-agent-backup",
      }),
    ).rejects.toThrow("GET /backup/b1 failed (404): backup b1 not found");
  });

  it("shows the agent's own error", async () => {
    await expect(
      agentRequest(target, "POST", "/backup/run", undefined, {
        fetchImpl: answer(500, '{"error":"disk full"}'),
      }),
    ).rejects.toThrow("POST /backup/run failed (500): disk full");
  });

  it("says when the answer is not JSON", async () => {
    await expect(
      agentRequest(target, "GET", "/backup/status", undefined, {
        fetchImpl: answer(200, "<html>"),
      }),
    ).rejects.toThrow("did not answer with JSON");
  });

  it("names the next step when no agent answers", async () => {
    const refused = mock(() =>
      Promise.reject(Object.assign(new Error("Unable to connect"), { code: "ECONNREFUSED" })),
    ) as unknown as typeof fetch;
    await expect(
      agentRequest(target, "GET", "/backup/status", undefined, {
        fetchImpl: refused,
      }),
    ).rejects.toThrow("vibe list");
  });

  it("passes other network errors on", async () => {
    const broken = mock(() =>
      Promise.reject(new Error("socket hang up")),
    ) as unknown as typeof fetch;
    await expect(
      agentRequest(target, "GET", "/backup/status", undefined, {
        fetchImpl: broken,
      }),
    ).rejects.toThrow("socket hang up");
  });

  it("sends a JSON body", async () => {
    const seen: RequestInit[] = [];
    const f = mock((_url: string, init: RequestInit) => {
      seen.push(init);
      return Promise.resolve(new Response('{"ok":true}', { status: 200 }));
    }) as unknown as typeof fetch;
    await agentRequest(
      target,
      "PUT",
      "/backup/config",
      { a: 1 },
      {
        fetchImpl: f,
      },
    );
    expect(seen[0]?.body).toBe('{"a":1}');
    expect((seen[0]?.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
  });
});

describe("agentRequest with an empty answer", () => {
  it("says the agent did not answer with JSON", async () => {
    await expect(
      agentRequest(target, "DELETE", "/plan/sessions/s1", undefined, {
        fetchImpl: answer(204, ""),
      }),
    ).rejects.toThrow("did not answer with JSON");
  });
});

describe("agentRequestNoContent", () => {
  it("accepts 204 No Content", async () => {
    await expect(
      agentRequestNoContent(target, "DELETE", "/plan/sessions/s1", undefined, {
        fetchImpl: answer(204, ""),
      }),
    ).resolves.toBeUndefined();
  });

  it("accepts a JSON answer it does not need", async () => {
    await expect(
      agentRequestNoContent(target, "DELETE", "/gitops/github/auth", undefined, {
        fetchImpl: answer(200, '{"success":true}'),
      }),
    ).resolves.toBeUndefined();
  });

  it("reports failures like agentRequest", async () => {
    await expect(
      agentRequestNoContent(target, "DELETE", "/plan/sessions/s1", undefined, {
        fetchImpl: answer(404, '{"error":"Plan session \'s1\' not found"}'),
      }),
    ).rejects.toThrow("DELETE /plan/sessions/s1 failed (404): Plan session 's1' not found");
    await expect(
      agentRequestNoContent(target, "DELETE", "/plan/sessions/s1", undefined, {
        fetchImpl: answer(401, "{}"),
      }),
    ).rejects.toThrow("vibe key show --show-secret");
  });

  it("refuses a success answer that is not JSON", async () => {
    await expect(
      agentRequestNoContent(
        target,
        "POST",
        "/plan/x",
        { a: 1 },
        {
          fetchImpl: answer(200, "<html>"),
        },
      ),
    ).rejects.toThrow("did not answer with JSON");
  });
});

describe("AgentRequestError", () => {
  it("carries the status and the agent's JSON body", async () => {
    const err = await agentRequest(target, "POST", "/ai/run", undefined, {
      fetchImpl: answer(409, '{"ok":false,"code":"SESSION_BUSY","error":"busy"}'),
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AgentRequestError);
    expect((err as AgentRequestError).status).toBe(409);
    expect((err as AgentRequestError).body).toEqual({
      ok: false,
      code: "SESSION_BUSY",
      error: "busy",
    });
    expect((err as AgentRequestError).message).toBe("POST /ai/run failed (409): busy");
  });

  it("is also used for a refused key and a missing plugin route", async () => {
    const refused = await agentRequest(target, "GET", "/x", undefined, {
      fetchImpl: answer(401, "{}"),
    }).catch((e: unknown) => e);
    expect((refused as AgentRequestError).status).toBe(401);
    const missing = await agentRequest(target, "GET", "/x", undefined, {
      fetchImpl: answer(404, ""),
      pluginPackage: "@vibecontrols/vibe-plugin-x",
    }).catch((e: unknown) => e);
    expect((missing as AgentRequestError).status).toBe(404);
    expect((missing as AgentRequestError).body).toBeUndefined();
  });
});
