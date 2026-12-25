import { describe, expect, it } from "bun:test";

import {
  PluginStarterError,
  STARTER_SDK_VERSION,
  pluginNameFromPackage,
  renderPluginStarter,
} from "../../src/starter/index.js";
import packageJson from "../../package.json" with { type: "json" };

function file(files: ReturnType<typeof renderPluginStarter>, path: string): string {
  const found = files.find((f) => f.path === path);
  if (!found) throw new Error(`missing ${path}`);
  return found.content;
}

describe("renderPluginStarter (BOFF-23576)", () => {
  const files = renderPluginStarter({
    packageName: "@acme/vibe-plugin-hello",
    pluginName: "hello",
  });

  it("renders a complete project", () => {
    expect(files.map((f) => f.path).sort()).toEqual([
      ".gitignore",
      "README.md",
      "package.json",
      "src/index.ts",
      "tests/index.test.ts",
      "tsconfig.json",
    ]);
  });

  it("uses the author's package name and the SDK release that renders it", () => {
    const pkg = JSON.parse(file(files, "package.json")) as {
      name: string;
      files: string[];
      scripts: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(pkg.name).toBe("@acme/vibe-plugin-hello");
    expect(STARTER_SDK_VERSION).toBe(packageJson.version);
    expect(pkg.devDependencies["@vibecontrols/plugin-sdk"]).toBe(`^${packageJson.version}`);
    expect(pkg.files).toContain("vibe-plugin.sig.json");
    expect(pkg.scripts["type:check"]).toBe("bun check");
    expect(pkg.scripts.sanity).toContain("type:check");
    expect(pkg.scripts.prepublishOnly).toContain("sign");
    expect(Object.values(pkg.scripts).join(" ")).not.toMatch(/tsup|prettier|tsc|eslint/);
  });

  it("attaches the lifecycle hooks and has no type workarounds", () => {
    const index = file(files, "src/index.ts");
    expect(index).toContain("onServerStart: lifecycle.onServerStart");
    expect(index).toContain("host = hostServices;");
    // The agent sends no usage data (BOFF-25840); the starter does not ask for telemetry.
    expect(index).not.toContain("telemetry");
    expect(index).toContain('PLUGIN_NAME = "hello"');
    expect(index).not.toMatch(/as never|as any|as unknown|ts-ignore|eslint-disable/);
  });

  it("explains how to sign and trust the plugin", () => {
    const readme = file(files, "README.md");
    expect(readme).toContain(
      'vibe plugin key trust ~/.vibe-plugin-keys/acme.public.pem --scope "@acme/*"',
    );
    expect(readme).toContain("bun run build && bun run sign");
    expect(readme).not.toContain("VIBE_PLUGIN_SIGNING_KEY_FILE");
    expect(readme).toContain("Bun](https://bun.sh) 1.4.4 or later");
    expect(readme).toContain("hello plugin started");
  });

  it("supports unscoped names, tags and descriptions safely", () => {
    const out = renderPluginStarter({
      packageName: "vibe-plugin-solo",
      pluginName: "solo",
      tag: "cli",
      description: "Line one\nline */ two",
      sdkVersion: "2026.1225.9",
    });
    const pkg = JSON.parse(file(out, "package.json")) as {
      description: string;
      devDependencies: Record<string, string>;
    };
    expect(pkg.description).toBe("Line one line */ two");
    expect(pkg.devDependencies["@vibecontrols/plugin-sdk"]).toBe("^2026.1225.9");
    expect(file(out, "src/index.ts")).toContain('tags: ["cli"]');
    expect(file(out, "src/index.ts")).not.toContain("line */ two\n");
    const readme = file(out, "README.md");
    // Unscoped: the key is named after the plugin and given to sign explicitly.
    expect(readme).toContain("vibe plugin key generate solo");
    expect(readme).toContain(
      "export VIBE_PLUGIN_SIGNING_KEY_FILE=~/.vibe-plugin-keys/solo.private.pem",
    );
    expect(readme).toContain(
      'vibe plugin key trust ~/.vibe-plugin-keys/solo.public.pem --scope "vibe-plugin-solo"',
    );
  });

  it("refuses names it cannot publish or load", () => {
    const bad: Array<[string, string]> = [
      ["@vibecontrols/vibe-plugin-hello", "hello"],
      ["@burdenoff/x", "x"],
      ["Bad Name", "hello"],
      ["@acme/vibe-plugin-hello", "Hello World"],
    ];
    for (const [packageName, pluginName] of bad) {
      expect(() => renderPluginStarter({ packageName, pluginName })).toThrow(PluginStarterError);
    }
    expect(() =>
      renderPluginStarter({ packageName: "x", pluginName: "x", sdkVersion: "latest" }),
    ).toThrow(PluginStarterError);
  });

  it("derives the runtime name from a package name", () => {
    expect(pluginNameFromPackage("@acme/vibe-plugin-hello")).toBe("hello");
    expect(pluginNameFromPackage("vibe-plugin-solo")).toBe("solo");
    expect(pluginNameFromPackage("@acme/tools")).toBe("tools");
  });
});
