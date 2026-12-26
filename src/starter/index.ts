/**
 * @vibecontrols/plugin-sdk/starter
 *
 * The one plugin starter (BOFF-23576). Plugin authors render it with
 * `renderPluginStarter` (and `vibe plugin create` will, from a later agent
 * release), and the SDK's CI builds a project from it on every change, so a
 * new plugin always starts on the current SDK and passes its own checks.
 *
 * The starter is a plain Bun project an outside author can publish under
 * their own package name: Bun build, `bun check`, `bun fmt`, `bun test`, the
 * SDK bundled into `dist/`, and `vibe plugin key sign` before publishing so a
 * released agent can verify it (see the plugin signing docs).
 *
 * Cross-platform: pure string rendering, no fs.
 */

import packageJson from "../../package.json" with { type: "json" };

import type { PluginTag } from "../contract/index.js";

/** The SDK version the starter depends on: the release that renders it. */
export const STARTER_SDK_VERSION: string = packageJson.version;

export interface PluginStarterOptions {
  /** npm package name, e.g. `@acme/vibe-plugin-hello` or `vibe-plugin-hello`. */
  packageName: string;
  /** Runtime plugin name: lowercase letters, digits and dashes. */
  pluginName: string;
  description?: string;
  tag?: PluginTag;
  /** Override the SDK version range's base (defaults to {@link STARTER_SDK_VERSION}). */
  sdkVersion?: string;
}

export interface StarterFile {
  /** POSIX path relative to the project root. */
  path: string;
  content: string;
}

export class PluginStarterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PluginStarterError";
  }
}

const PACKAGE_NAME_RE = /^(?:@[a-z0-9][a-z0-9._-]{0,100}\/)?[a-z0-9][a-z0-9._-]{0,113}$/;
const PLUGIN_NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const TAGS: readonly PluginTag[] = [
  "backend",
  "frontend",
  "cli",
  "provider",
  "adapter",
  "integration",
];

/** The runtime name for a package: `@acme/vibe-plugin-hello` → `hello`. */
export function pluginNameFromPackage(packageName: string): string {
  const base = packageName.includes("/")
    ? packageName.slice(packageName.indexOf("/") + 1)
    : packageName;
  return base.startsWith("vibe-plugin-") ? base.slice("vibe-plugin-".length) : base;
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function validate(options: PluginStarterOptions): Required<PluginStarterOptions> {
  const packageName = options.packageName.trim();
  const pluginName = options.pluginName.trim();
  if (!PACKAGE_NAME_RE.test(packageName)) {
    throw new PluginStarterError(
      `"${packageName.slice(0, 80)}" is not an npm package name. Use lowercase, for example @your-scope/vibe-plugin-${pluginName || "hello"}.`,
    );
  }
  if (packageName.startsWith("@vibecontrols/") || packageName.startsWith("@burdenoff/")) {
    throw new PluginStarterError(
      `${packageName} is in a scope only VibeControls publishes to. Use your own npm scope, for example @your-scope/vibe-plugin-${pluginName || "hello"}.`,
    );
  }
  if (!PLUGIN_NAME_RE.test(pluginName)) {
    throw new PluginStarterError(
      "The plugin name must use lowercase letters, numbers and dashes (up to 64).",
    );
  }
  const tag = options.tag ?? "backend";
  if (!TAGS.includes(tag)) {
    throw new PluginStarterError(`Unknown plugin tag "${String(tag)}".`);
  }
  const sdkVersion = options.sdkVersion ?? STARTER_SDK_VERSION;
  if (!VERSION_RE.test(sdkVersion)) {
    throw new PluginStarterError(`"${sdkVersion}" is not an SDK version.`);
  }
  const description = (options.description ?? `VibeControls plugin: ${pluginName}`)
    .replace(/[\r\n]+/g, " ")
    .trim();
  return { packageName, pluginName, description, tag, sdkVersion };
}

function packageJsonFile(o: Required<PluginStarterOptions>): string {
  return json({
    name: o.packageName,
    version: "0.1.0",
    description: o.description,
    type: "module",
    main: "./dist/index.js",
    files: ["dist", "vibe-plugin.sig.json", "README.md"],
    keywords: ["vibecontrols", "vibe-plugin"],
    engines: { bun: ">=1.4.4" },
    scripts: {
      build: "bun build ./src/index.ts --outdir ./dist --target bun --format esm",
      "type:check": "bun check",
      format: "bun fmt src tests",
      "format:check": "bun fmt --check src tests",
      test: "bun test",
      sanity: "bun run format:check && bun run type:check && bun run test && bun run build",
      sign: "vibe plugin key sign .",
      prepublishOnly: "bun run sanity && bun run sign",
    },
    devDependencies: {
      "@types/bun": "^1.3.9",
      "@vibecontrols/plugin-sdk": `^${o.sdkVersion}`,
    },
  });
}

const TSCONFIG = json({
  compilerOptions: {
    target: "ES2022",
    module: "ESNext",
    moduleResolution: "bundler",
    lib: ["ES2022"],
    types: ["bun"],
    strict: true,
    noUncheckedIndexedAccess: true,
    noImplicitOverride: true,
    resolveJsonModule: true,
    skipLibCheck: true,
    noEmit: true,
  },
  include: ["src/**/*", "tests/**/*"],
});

const GITIGNORE = ["node_modules/", "dist/", "*.tgz", ".env", ".env.*", ""].join("\n");

function indexTs(o: Required<PluginStarterOptions>): string {
  const name = JSON.stringify(o.pluginName);
  const description = JSON.stringify(o.description);
  const tag = JSON.stringify(o.tag);
  return `/**
 * ${o.packageName}: ${o.description.replace(/\*\//g, "* /")}
 *
 * The agent imports this module and calls \`createPlugin(ctx)\`. Hooks are
 * attached to the returned plugin; the host services arrive in
 * \`onServerStart\`, so capture what you need there.
 */
import type {
  HostServices,
  VibePlugin,
  VibePluginFactory,
} from "@vibecontrols/plugin-sdk/contract";
import { createLifecycleHooks } from "@vibecontrols/plugin-sdk/lifecycle";

export const PLUGIN_NAME = ${name};
export const PLUGIN_VERSION = "0.1.0";

export const createPlugin: VibePluginFactory = () => {
  let host: HostServices | undefined;

  const lifecycle = createLifecycleHooks({
    name: PLUGIN_NAME,
    onInit: (hostServices) => {
      host = hostServices;
      hostServices.logger?.info?.(PLUGIN_NAME, \`\${PLUGIN_NAME} plugin started\`);
    },
    onShutdown: (context) => {
      host?.logger?.info?.(
        PLUGIN_NAME,
        \`\${PLUGIN_NAME} plugin stopped (\${context?.reason ?? "shutdown"})\`,
      );
    },
  });

  const plugin: VibePlugin = {
    name: PLUGIN_NAME,
    version: PLUGIN_VERSION,
    description: ${description},
    tags: [${tag}],
    capabilities: { storage: "none" },
    onServerStart: lifecycle.onServerStart,
    onServerStop: lifecycle.onServerStop,
    onNuke: lifecycle.onNuke,
  };
  return plugin;
};
`;
}

function testTs(): string {
  return `import { describe, expect, it } from "bun:test";
import {
  createMockHostServices,
  createMockProfileContext,
} from "@vibecontrols/plugin-sdk/testing";

import { PLUGIN_NAME, createPlugin } from "../src/index.js";

describe(PLUGIN_NAME, () => {
  it("logs its start line", async () => {
    const host = createMockHostServices();
    const plugin = createPlugin(createMockProfileContext());
    expect(plugin.name).toBe(PLUGIN_NAME);

    await plugin.onServerStart?.(undefined, host);

    expect(host.logger?.info).toHaveBeenCalledWith(
      PLUGIN_NAME,
      \`\${PLUGIN_NAME} plugin started\`,
    );
  });

  it("logs when it stops", async () => {
    const host = createMockHostServices();
    const plugin = createPlugin(createMockProfileContext());
    await plugin.onServerStart?.(undefined, host);
    await plugin.onServerStop?.({ reason: "reload" });
    expect(host.logger?.info).toHaveBeenCalledWith(
      PLUGIN_NAME,
      \`\${PLUGIN_NAME} plugin stopped (reload)\`,
    );
  });
});
`;
}

function readme(o: Required<PluginStarterOptions>): string {
  const scoped = o.packageName.startsWith("@");
  const scope = scoped ? `${o.packageName.slice(0, o.packageName.indexOf("/"))}/*` : o.packageName;
  // `vibe plugin key generate` and `vibe plugin key sign` name the key after
  // the npm scope by default; an unscoped package names its key itself.
  const keyId = scoped ? o.packageName.slice(1, o.packageName.indexOf("/")) : o.pluginName;
  const keyFile = `~/.vibe-plugin-keys/${keyId}`;
  const generate = scoped
    ? "vibe plugin key generate            # once: ~/.vibe-plugin-keys/" +
      keyId +
      ".private.pem and .public.pem"
    : `vibe plugin key generate ${keyId}      # once: ${keyFile}.private.pem and .public.pem`;
  const sign = scoped
    ? "bun run build && bun run sign       # writes vibe-plugin.sig.json"
    : `export VIBE_PLUGIN_SIGNING_KEY_FILE=${keyFile}.private.pem   # sign and npm publish read it
bun run build && bun run sign       # writes vibe-plugin.sig.json`;
  return `# ${o.packageName}

${o.description}

Built on [\`@vibecontrols/plugin-sdk\`](https://www.npmjs.com/package/@vibecontrols/plugin-sdk) ${o.sdkVersion}.
Needs [Bun](https://bun.sh) 1.4.4 or later (\`bun upgrade\`): older Bun cannot run \`bun fmt\` and \`bun check\`.

## Develop

\`\`\`bash
bun install
bun run sanity        # format check, type check, tests, build
\`\`\`

## Run it on your agent

The agent runs only signed plugins. Sign with your own key and trust that key
on each machine that should run the plugin:

\`\`\`bash
${generate}
${sign}

# Try it before publishing:
npm pack
bun add -g ./<the .tgz file npm pack printed>

# Or publish it (prepublishOnly runs sanity and sign again):
npm publish

# On each machine, in a terminal at that machine:
vibe plugin key trust ${keyFile}.public.pem --scope "${scope}"
vibe plugin install ${o.packageName}
\`\`\`

The agent log then shows \`${o.pluginName} plugin started\`.

Trust cannot be added from the app, the tunnel or an AI tool. See
https://docs.vibecontrols.com/developers/building-a-custom-plugin
`;
}

/**
 * Render the starter project. Returns every file with its relative path;
 * the caller writes them. Throws {@link PluginStarterError} on bad input.
 */
export function renderPluginStarter(options: PluginStarterOptions): StarterFile[] {
  const o = validate(options);
  return [
    { path: "package.json", content: packageJsonFile(o) },
    { path: "tsconfig.json", content: TSCONFIG },
    { path: ".gitignore", content: GITIGNORE },
    { path: "README.md", content: readme(o) },
    { path: "src/index.ts", content: indexTs(o) },
    { path: "tests/index.test.ts", content: testTs() },
  ];
}
