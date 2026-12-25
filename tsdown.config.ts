import { defineConfig } from "tsdown";

const entries = [
  "src/index.ts",
  "src/contract/index.ts",
  "src/lifecycle/index.ts",
  "src/cli/index.ts",
  "src/routes/index.ts",
  "src/telemetry/index.ts",
  "src/starter/index.ts",
  "src/log/index.ts",
  "src/storage/index.ts",
  "src/config/index.ts",
  "src/subprocess/index.ts",
  "src/desk/index.ts",
  "src/desk-types/index.ts",
  "src/desk/testing.ts",
  "src/install/index.ts",
  "src/http/index.ts",
  "src/agent-client/index.ts",
  "src/providers/index.ts",
  "src/context/index.ts",
  "src/audit/index.ts",
  "src/broadcast/index.ts",
  "src/testing/index.ts",
  "src/host/os.ts",
  "src/host/paths.ts",
  "src/host/fs-safety.ts",
  "src/host/request-security.ts",
];

export default defineConfig({
  entry: entries,
  format: ["esm"],
  target: "es2022",
  platform: "node",
  dts: true,
  sourcemap: true,
  clean: true,
  // Keep the historical `.js` / `.d.ts` file names of the tsup build.
  fixedExtension: false,
  // bun:test ships with the Bun runtime — never bundle it. Consumers that
  // import `@vibecontrols/plugin-sdk/testing` must run on Bun.
  external: ["bun:test", "bun", "elysia", "commander"],
});
