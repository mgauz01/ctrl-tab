import * as esbuild from "esbuild";
import { copyFileSync, mkdirSync } from "fs";
import { readFile } from "fs/promises";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const watch = process.argv.includes("--watch");

// `import css from "./file.css?raw"` gives the file's text, as it does in Vite.
const rawText = {
  name: "raw-text",
  setup(build) {
    build.onResolve({ filter: /\?raw$/ }, (args) => ({
      path: join(args.resolveDir, args.path.replace(/\?raw$/, "")),
      namespace: "raw-text",
    }));
    build.onLoad({ filter: /.*/, namespace: "raw-text" }, async (args) => ({
      contents: await readFile(args.path, "utf8"),
      loader: "text",
      watchFiles: [args.path],
    }));
  },
};

const shared = {
  bundle: true,
  target: "chrome120",
  sourcemap: true,
  logLevel: "info",
  outdir: "dist",
  plugins: [rawText],
};

const contexts = await Promise.all([
  // The service worker and the fallback page load as ES modules.
  esbuild.context({
    ...shared,
    format: "esm",
    entryPoints: {
      background: "src/background/service-worker.ts",
      fallback: "src/fallback/fallback.ts",
    },
  }),
  // chrome.scripting.executeScript runs files as classic scripts, where an
  // `export` statement is a syntax error. Build the injected overlay as an IIFE.
  esbuild.context({
    ...shared,
    format: "iife",
    entryPoints: { overlay: "src/overlay/overlay.ts" },
  }),
]);

function copyAssets() {
  mkdirSync(join(__dirname, "dist"), { recursive: true });
  copyFileSync(
    join(__dirname, "src/fallback/fallback.html"),
    join(__dirname, "dist/fallback.html")
  );
}

if (watch) {
  await Promise.all(contexts.map((ctx) => ctx.watch()));
  copyAssets();
  console.log("watching...");
} else {
  await Promise.all(contexts.map((ctx) => ctx.rebuild()));
  await Promise.all(contexts.map((ctx) => ctx.dispose()));
  copyAssets();
  console.log("build complete");
}
