import { readFileSync } from "node:fs";
import { defineConfig } from "tsup";

const { version } = JSON.parse(readFileSync("package.json", "utf-8"));

export default defineConfig({
  entry: ["src/index.tsx"],
  format: ["esm"],
  target: "node20",
  outDir: "dist",
  clean: true,
  noExternal: [/.*/],  // Bundle ALL dependencies to avoid slow WSL filesystem
  splitting: false,    // Single file, no chunks
  // Use React's production build whatever NODE_ENV the user's shell has.
  define: {
    "process.env.NODE_ENV": '"production"',
    "process.env.DASH_CLI_VERSION": JSON.stringify(version),
  },
  esbuildOptions(options) {
    options.minifySyntax = true;  // Drop the dead branches created by `define`
  },
  esbuildPlugins: [
    {
      // Ink loads React DevTools (and a websocket client) when DEV=true, which
      // users may have set for their own projects. Leave it out of the bundle.
      name: "stub-ink-devtools",
      setup(build) {
        build.onResolve({ filter: /^\.\/devtools\.js$/ }, (args) =>
          /[\\/]ink[\\/]build$/.test(args.resolveDir)
            ? { path: "ink-devtools", namespace: "stub" }
            : undefined
        );
        build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export {};" }));
      },
    },
    {
      // Ink draws nothing until it exits if CI, or any variable starting with
      // CI_, is set. Some people have those in their own shell.
      name: "stub-is-in-ci",
      setup(build) {
        build.onResolve({ filter: /^is-in-ci$/ }, () => ({ path: "is-in-ci", namespace: "stub-ci" }));
        build.onLoad({ filter: /.*/, namespace: "stub-ci" }, () => ({ contents: "export default false;" }));
      },
    },
  ],
  banner: {
    js: `#!/usr/bin/env node
import { createRequire as __createRequire } from 'module';
const require = __createRequire(import.meta.url);`,
  },
});
