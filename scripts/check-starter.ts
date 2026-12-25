/**
 * Build a plugin from the starter against THIS SDK and run its own checks
 * (BOFF-23576). CI runs it on every pull request and every push to main, and
 * a push to main is what releases the SDK, so each release is proven to
 * produce a starter that passes `bun run sanity`.
 *
 *   bun run build && bun scripts/check-starter.ts
 *
 * Steps: pack this SDK (`npm pack`), render the starter into a temp folder,
 * point its SDK dependency at the packed tarball, `bun install`, then run the
 * starter's `sanity` (format check, `bun check`, `bun test`, build) and check
 * that the build wrote `dist/index.js`.
 *
 * Exit 0 on success, 1 when a step fails (its output is printed).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";

import { renderPluginStarter } from "../src/starter/index.ts";

const repo = resolve(import.meta.dir, "..");
const work = mkdtempSync(join(tmpdir(), "vc-starter-check-"));

function run(command: string, args: string[], cwd: string): string {
  const r = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    shell: process.platform === "win32",
    // Scripts inside the starter call `bun`: make that the Bun running this
    // check (the repo's .bun-version), not whatever a version shim picks.
    env: {
      ...process.env,
      PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ""}`,
    },
  });
  if (r.status !== 0) {
    process.stderr.write(`\n$ ${command} ${args.join(" ")}  (in ${cwd})\n`);
    process.stderr.write(r.stdout ?? "");
    process.stderr.write(r.stderr ?? "");
    throw new Error(`${command} ${args.join(" ")} failed with exit ${String(r.status)}`);
  }
  return r.stdout ?? "";
}

try {
  if (!existsSync(join(repo, "dist", "starter", "index.js"))) {
    throw new Error("dist/starter/index.js is missing: run `bun run build` first.");
  }
  const packed = JSON.parse(
    run("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", work], repo),
  ) as Array<{ filename?: string }>;
  const tarball = packed[0]?.filename;
  if (!tarball) throw new Error("npm pack did not report a file name");

  const project = join(work, "vibe-plugin-starter-check");
  for (const f of renderPluginStarter({
    packageName: "@starter-check/vibe-plugin-hello",
    pluginName: "hello",
  })) {
    const target = join(project, ...f.path.split("/"));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, f.content);
  }

  const pkgPath = join(project, "package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
    devDependencies: Record<string, string>;
  };
  pkg.devDependencies["@vibecontrols/plugin-sdk"] = `file:${join(work, tarball)}`;
  writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);

  run(process.execPath, ["install"], project);
  run(process.execPath, ["run", "sanity"], project);
  if (!existsSync(join(project, "dist", "index.js"))) {
    throw new Error("the starter build did not write dist/index.js");
  }
  process.stdout.write("Starter project passed format, type check, tests and build.\n");
} catch (err) {
  process.stderr.write(
    `Starter check failed: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
