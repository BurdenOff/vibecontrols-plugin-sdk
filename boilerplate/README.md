# Plugin Boilerplate

Extends-able starters for `@vibecontrols/vibe-plugin-*` packages. Copy or extend from a downstream plugin's config files:

| File                                     | Purpose                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------ |
| `tsconfig.base.json`                     | Strict TS + ESM, ES2022, declaration emit. `extends` from your tsconfig. |
| `eslint.config.base.js`                  | No `any`, no `@ts-ignore`, no `eslint-disable`. Spread into your config. |
| `lefthook.base.yml`                      | Managed git hooks: `boff staged` on commit, `boff sanity --pre-push`.    |
| `bunfig.toml`                            | npm scope wiring for `@burdenoff` + `@vibecontrols`.                     |
| `.github/workflows/release.template.yml` | CalVer release pipeline (npmjs).                                         |

## Quick start

A new plugin starts from the SDK starter: call `renderPluginStarter` from `@vibecontrols/plugin-sdk/starter` (see the SDK README). `vibe plugin create --package-name`, which renders the same starter from the CLI, arrives with a later agent release. The files below are for first-party plugins that share the team's lint and hook setup.

Then point your `tsconfig.json` and `eslint.config.js` at the bases:

```jsonc
// tsconfig.json
{
  "extends": "@vibecontrols/plugin-sdk/boilerplate/tsconfig.base.json",
  "compilerOptions": { "outDir": "./dist", "noEmit": true },
  "include": ["src/**/*", "tests/**/*"],
}
```

```js
// eslint.config.js
import base from "@vibecontrols/plugin-sdk/boilerplate/eslint.config.base.js";
export default [...base];
```
