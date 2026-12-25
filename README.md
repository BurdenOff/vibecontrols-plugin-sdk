# @vibecontrols/plugin-sdk

Shared contract, lifecycle, CLI, telemetry, storage, and HTTP helpers consumed by every `@vibecontrols/vibe-plugin-*` package and by the agent itself.

## Install

```bash
bun add @vibecontrols/plugin-sdk
# or
npm install @vibecontrols/plugin-sdk
```

## Modules

Granular subpath imports so plugins tree-shake aggressively. The most-used helpers are also re-exported from the root barrel `@vibecontrols/plugin-sdk`.

### `contract` — types

The plugin contract v2 surface. `VibePlugin`, `HostServices`, `PluginCapabilities`, `Prerequisite`, `StorageProvider`, `ServiceRegistry`, plus `FULL_TRUST_CAPS`. Every host-side field is optional so plugins keep working against partial hosts.

```ts
import type { VibePluginFactory, VibePlugin } from "@vibecontrols/plugin-sdk/contract";

export const createPlugin: VibePluginFactory = (ctx) => ({
  name: "demo",
  version: "1.0.0",
  capabilities: { storage: "rw", telemetry: true },
  tags: ["backend"],
});
```

### `lifecycle` — boilerplate-free init / shutdown

`createLifecycleHooks` collapses `onServerStart` / `onServerStop` boilerplate, emits a one-shot `<plugin>.ready` telemetry event, and skips on unsupported platforms.

```ts
import { createLifecycleHooks } from "@vibecontrols/plugin-sdk/lifecycle";

const { onServerStart, onServerStop } = createLifecycleHooks({
  name: "demo",
  telemetryEventName: "demo.ready",
  onInit: async (hostServices) => {
    /* ... */
  },
  // Receives the agent's stop context, not hostServices. `reason` is
  // "reload" on a hot reload / update and "shutdown" on a daemon stop; it is
  // undefined when the agent gives no reason (e.g. plugin removal).
  onShutdown: async (context) => {
    if (context?.reason === "reload") return; // keep long-lived state
    /* full teardown */
  },
});
```

### `cli` — multimode + redaction + command builder

`runMultimode<T>` selects between JSON / plain / interactive renderers from a single `fetchData` call. `redact(value)` strips secrets recursively. `CliCommandBuilder` registers status sub-commands with `--json` / `--plain` baked in.

```ts
import { CliCommandBuilder, redact } from "@vibecontrols/plugin-sdk/cli";

new CliCommandBuilder(program).addStatusCommand("status", {
  description: "Show plugin status",
  fetchData: () => fetchStatus(),
  redact: true,
});
```

### `routes` — Elysia fluent builder

```ts
import { RoutesBuilder } from "@vibecontrols/plugin-sdk/routes";

const app = new RoutesBuilder("demo", hostServices)
  .withPrefix("/api/demo")
  .withAuth(() => process.env.AGENT_API_KEY ?? "")
  .withErrorHandler()
  .withLogging()
  .build();

app.get("/ping", () => ({ ok: true }));
```

`withAuth` accepts the same credentials as the agent: an `x-agent-api-key` header (`AGENT_API_KEY_HEADER`) or `Authorization: Bearer <key>`. The key is compared in constant time, and an empty expected key rejects every request. Query-string keys are never read.

### `telemetry` — auto-tagged emitter

```ts
import { TelemetryEmitter } from "@vibecontrols/plugin-sdk/telemetry";

const tel = new TelemetryEmitter("demo", "1.0.0", hostServices);
tel.emitReady({ port: 3005 });
tel.emitError(new Error("boom"));
```

### `log` — source-bound logger

```ts
import { BoundLogger } from "@vibecontrols/plugin-sdk/log";

const log = new BoundLogger(hostServices.logger, "demo");
log.info("started", { port: 3005 });
```

### `storage` — typed JSON-encoded helpers

```ts
import { NamespaceStore } from "@vibecontrols/plugin-sdk/storage";

const ns = new NamespaceStore(hostServices.storage!, "demo");
const settings = ns.typed<{ enabled: boolean }>("settings");
await settings.set({ enabled: true });
const current = await settings.get();
```

A key belongs to its namespace. Two plugins can use `"settings"` with the same provider if each selects its own namespace. Deleting `"settings"` in `"demo"` leaves the other plugin’s value intact. Use `typed()` to encode and decode JSON. The namespace’s direct `get` and `set` methods pass values through to the provider.

### `config` — env + host config + defaults

```ts
import { ConfigManager } from "@vibecontrols/plugin-sdk/config";

const cfg = new ConfigManager("demo", hostServices, hostServices.logger);
const port = (await cfg.getInt("port", 3005))!;
const apiKey = await cfg.getRequired("api_key"); // throws if missing
```

For the port above, the SDK checks `VIBE_DEMO_PORT`, then the host setting
`demo.port`, then the default `3005`. An empty string falls through to the
next source. An explicit `"0"` or `"false"` still counts as a value for
`getInt` or `getBoolean`, respectively. If both sources are empty,
`getRequired` throws.

### `subprocess` — cross-platform process helpers

```ts
import {
  gracefulKill,
  isProcessAlive,
  findAvailablePort,
  sleep,
} from "@vibecontrols/plugin-sdk/subprocess";

const port = await findAvailablePort(7000);
await gracefulKill(child.pid, 3000);
```

### `desk` — Stewards desk providers (BOFF-16556)

The agent side of the BotManor Stewards desk contract (spec `10-STEWARDS-TECH-SPEC.md` §7). A desk provider implements `DeskBackend` and registers it under the `desk` provider kind. `createDeskGuard` wraps it and enforces the rules every provider follows:

- fencing tokens;
- idempotency keys;
- workspace-folder confinement after resolving symlinks;
- timeouts that abort the backend;
- kill switch and local consent checks;
- `UNTRUSTED` provenance on every result.

```ts
import { createDeskGuard, type DeskBackend } from "@vibecontrols/plugin-sdk/desk";

const backend: DeskBackend = {
  kind: "x11",
  actions: ["screenshot", "click", "type", "key"],
  async act(action, { signal, paths }) {
    /* drive the display; use paths.path / paths.cwd, never the raw action paths */
    return { ok: true };
  },
};

const guard = createDeskGuard(backend, { workspaceFolder: "/home/desk/workspace" });
const result = await guard.act({
  deskId: "d1",
  fencingToken: "4",
  idempotencyKey: "step-12",
  timeoutMs: 5000,
  action: { type: "screenshot" },
});
```

#### Desk contract v3 (BOFF-18232)

Contract: fluidgrids-specs `product/specs/rpa/contracts/desk-contract-v3.md`. Everything is additive; the 12 version 2 actions, the `ref`/`point`/`window` targets and the 10 version 2 error codes are unchanged and keep their order.

- **`@vibecontrols/plugin-sdk/desk-types`** (browser-safe, no Node built-ins): the v3 types (`selector`, `image` and `text` targets; `find`, `get`, `invoke`, `set_value`, `toggle`, `select`, `expand`, `list_windows`, `open_app`, `close_app`, `window_state`, `highlight`; `snapshot` options; capabilities, sessions, consent subjects, the `run` request and job events, frame and input formats), `DESK_CONTRACT_VERSION`, the vocabularies, the limits, and dependency-free validators (`parseDeskAction`, `parseDeskRunRequest`, `parseDeskJobEventEnvelope`, ...). `/desk` re-exports all of it.
- **Routing:** a backend that implements `capabilities()` reports the target kinds and selector platforms it resolves; the guard refuses anything else with `UNSUPPORTED_ON_DESK` before the backend is called. A backend without `capabilities()` is a version 2 backend.
- **Version 2 callers:** a request without `deskContractVersion: 3` never sees a v3 error code (it gets the version 2 code from `DESK_V2_ERROR_CODE_OF`) or `error.detail`.
- **`guard.run(request, executor, requirements)`:** one script as one job: the contract's pre-flight checks in order (kill switch, remote control, fence, consent subject, busy session, session check, schema hash and capabilities, shell), a stored answer for a repeated idempotency key (a malformed request is rejected first; while the kill switch is engaged or remote control is off, a replay is refused like any other run), one script per session, every action of the script through the per-action guard with the job's token, `cancel`, `resume` after a takeover (with at most one fresh secret reference for the interrupted `secret_fill` step, which the executor reads through `ctx.secretRef(stepId)`; contract section 10.1), and `killRuns`.
- **`@vibecontrols/plugin-sdk/desk/testing`:** the shared contract suite (`runDeskContractSuite`), an in-memory backend that implements every action (`createMemoryDeskBackend`), and `deskVocabularyDifferences` for the BotManor lockstep check. Runner-agnostic; it imports no test framework.

Bumping a provider to this SDK: `DESK_ACTION_TYPES` now has 24 entries and `DeskAction` 24 members, so a `switch` over the action type needs the new cases or a `default`, and a backend that declares `actions: DESK_ACTION_TYPES` must use `DESK_V2_ACTION_TYPES` until it implements the v3 actions.

### `http` — HttpClient with retries + timeout

```ts
import { HttpClient } from "@vibecontrols/plugin-sdk/http";

const client = new HttpClient("https://api.example.com", { timeoutMs: 5000 });
const data = await client.get<{ ok: boolean }>("/v1/status");
```

### `agent-client` — reach the local agent from a plugin's CLI commands

```ts
import { agentRequest, resolveAgentTarget } from "@vibecontrols/plugin-sdk/agent-client";

// In onCliSetup(program, hostServices), for a command with --agent-url:
const target = await resolveAgentTarget(opts, hostServices);
const data = await agentRequest<{ status: Status }>(target, "GET", "/backup/status", undefined, {
  pluginPackage: "@vibecontrols/vibe-plugin-agent-backup",
});
```

The agent URL comes from `--agent-url`, `AGENT_BASE_URL` / `AGENT_URL`, the host CLI, else `http://localhost:3005`. The key comes from `AGENT_API_KEY` (or the older `VIBE_AGENT_API_KEY`), else the host CLI (`static-api-key:<url>` on agents that serve per-URL keys, else `static-api-key`); a remote URL never gets the local key. Paths are profile-scoped (`/api/profiles/<profile>/...`), and every failure (no agent, 401/403, plugin not loaded, non-JSON, the agent's own error) says what to do next.

For a request whose success carries no body the command needs (for example a `DELETE` answered with `204 No Content`), use `agentRequestNoContent(target, method, path, body?, opts?)`. It reports failures exactly like `agentRequest`.

When the agent answers with an error status, both throw `AgentRequestError`, which carries `status` and the parsed JSON `body` (undefined when it was not JSON), so a command can act on the agent's own error code.

### `providers` — ProviderRegistry façade

```ts
import { ProviderRegistry } from "@vibecontrols/plugin-sdk/providers";

const reg = new ProviderRegistry(hostServices);
reg.registerProvider("tunnel", "cloudflare", myCloudflareProvider);
const all = reg.listProviders("tunnel");
```

### `audit` — bound source emitter

```ts
import { AuditLogger } from "@vibecontrols/plugin-sdk/audit";

const audit = new AuditLogger("demo", hostServices);
audit.emit("started", { port: 3005 });
```

### `broadcast` — typed WebSocket emitter

```ts
import { BroadcastEmitter } from "@vibecontrols/plugin-sdk/broadcast";

new BroadcastEmitter(hostServices).broadcast("demo.event", { count: 1 });
```

### `testing` — Bun-mock factories

Run with `bun test` (depends on the runtime `bun:test` import).

```ts
import { createMockHostServices, createMockProfileContext } from "@vibecontrols/plugin-sdk/testing";

const hs = createMockHostServices({ getAgentVersion: () => "test" });
const ctx = createMockProfileContext();
```

## Start a new plugin

Render the SDK's starter (`@vibecontrols/plugin-sdk/starter`) with `renderPluginStarter`. It writes a Bun project under your own package name that depends on the current SDK, with a plugin that logs a start line (no telemetry), a test using `@vibecontrols/plugin-sdk/testing`, and `sign` / `prepublishOnly` scripts for `vibe plugin key sign`. The SDK's CI builds a project from the starter and runs its checks on every change.

```ts
import { renderPluginStarter } from "@vibecontrols/plugin-sdk/starter";

for (const file of renderPluginStarter({
  packageName: "@acme/vibe-plugin-hello",
  pluginName: "hello",
})) {
  await Bun.write(`vibe-plugin-hello/${file.path}`, file.content);
}
```

```bash
cd vibe-plugin-hello && bun install && bun run sanity
```

`vibe plugin create --package-name`, which renders this same starter from the CLI, arrives with a later agent release (BOFF-23576). Until then, use `renderPluginStarter` as shown above.

A released agent runs a plugin outside `@vibecontrols/*` only when it is signed with a key the person at the machine trusted (`vibe plugin key trust`). See https://docs.vibecontrols.com/developers/building-a-custom-plugin.

## Compatibility Matrix

| SDK version                | Agent version                                           | Plugin contract             |
| -------------------------- | ------------------------------------------------------- | --------------------------- |
| `2026.509.1` and later     | `2026.509.1` and later                                  | v2 (`createPlugin` factory) |
| Releases with `./starter`  | Any agent with contract v2                              | v2                          |
| Customer plugins (any SDK) | `2026.1225.4` and later (`vibe plugin key`, BOFF-25818) | v2, signed by your own key  |

`TelemetryEmitter.attachHostServices` and `./starter` arrive in the same SDK release (BOFF-23576).

## Boilerplate

First-party plugins extend the shared configs in `boilerplate/`:

- `tsconfig.base.json` — strict TS + ESM
- `eslint.config.base.js` — no-any, no-eslint-disable, max-warnings 0
- `lefthook.base.yml` — the `boff` managed git hooks: staged format and lint on commit, fast sanity checks on push
- `bunfig.toml` — npm scope wiring
- `.github/workflows/release.template.yml` — CalVer publish pipeline

New plugins start from the starter above, not from these files.

## Contributing

The toolchain is Bun 1.5.0 (`.bun-version`) with
[`@burdenoff/toolchain`](https://www.npmjs.com/package/@burdenoff/toolchain)
(the `boff` CLI, the shared tsconfig and ESLint profiles).

Key commands:

| Command                            | What it does                                                                                                                                                                                                          |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun install`                      | Install dependencies (CI uses `bun install --frozen-lockfile`)                                                                                                                                                        |
| `bun run type:check`               | Type check with `bun check`                                                                                                                                                                                           |
| `bun run lint`                     | ESLint (`@burdenoff/toolchain/eslint/node` profile)                                                                                                                                                                   |
| `bun fmt` / `bun run format:check` | Format with `bun fmt` (reads `prettier.config.js`) / check only                                                                                                                                                       |
| `bun test`                         | Unit tests (`tests/**/*.test.ts`)                                                                                                                                                                                     |
| `bun run build`                    | Build `dist/` with tsdown (ESM + `.d.ts`)                                                                                                                                                                             |
| `bun run sanity`                   | `boff sanity`: format check, lint, type check, build, tests with the coverage gate, knip and `pack:check`; cached per step, so an unchanged tree re-runs in under a second (`bun run sanity:force` ignores the cache) |

1. `bun install`
2. `bun run sanity` must be green (0 errors, 0 warnings). The lefthook
   pre-push hook runs its fast checks (`boff sanity --pre-push`: format, lint
   and type check); build, tests and coverage run in the pull request checks.
   `BOFF_PRE_PUSH_FULL=1` runs every step for one push.
3. Trunk-based: `main` only. Every push to `main` publishes the next free
   CalVer (`YYYY.MDD.PATCH`) to npm with provenance (`.github/workflows/release.yml`);
   `gh workflow run release.yml -f version=YYYY.MDD.PATCH` releases an explicit
   version. The release and PR workflows are vendored from
   `algoshred/ci-workflows` (`.github/ci-workflows-vendor.json` lists them),
   because a public repository cannot call private reusable workflows.
4. Integration docs: [`docs/integration/`](./docs/integration/) — start with [`INDEX.md`](./docs/integration/INDEX.md).

<!-- VIBECONTROLS_OSS_FOOTER_START -->

---

## About VibeControls

**VibeControls** is the agentic engineering mission control for AI-native teams. Vibe-plugins extend the VibeControls agent with new providers, tools, sessions, tunnels, storage backends, and security stages.

- Website: <https://vibecontrols.com>
- Documentation: <https://docs.vibecontrols.com>
- Plugin SDK: <https://github.com/BurdenOff/vibecontrols-plugin-sdk>
- All plugins: <https://github.com/BurdenOff?q=vibe-plugin-&type=all>

## License

Released under the [MIT License](./LICENSE).

Copyright (c) 2026 Burdenoff Consultancy Services Private Limited, Algoshred Technologies Private Limited, and all its sister companies.

Maintainer: **Vignesh T.V** — <https://github.com/tvvignesh>

**Note**: this plugin is open source under MIT. The `@vibecontrols/agent` runtime that loads and orchestrates plugins is **closed source** and proprietary to Burdenoff Consultancy Services Pvt. Ltd. If you want a fully self-hostable agent, please open an issue or contact the maintainer.

<!-- VIBECONTROLS_OSS_FOOTER_END -->
