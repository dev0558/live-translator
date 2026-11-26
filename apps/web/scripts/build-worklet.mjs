// Bundles the AudioWorklet (TypeScript + shared resampler/chunker) into a single static file.
// AudioWorklet.addModule() needs a standalone script URL, which the Next bundler does not emit.
import { build, context } from "esbuild";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const watch = process.argv.includes("--watch");
const production = process.env.NODE_ENV === "production";

const options = {
  absWorkingDir: root,
  entryPoints: ["lib/audio/worklet/pcm-processor.ts"],
  outfile: "public/worklets/pcm-processor.js",
  bundle: true,
  format: "esm",
  target: ["es2020", "safari15"],
  minify: production,
  sourcemap: production ? false : "inline",
  legalComments: "none",
  logLevel: "info",
};

if (watch) {
  const ctx = await context(options);
  await ctx.watch();
} else {
  await build(options);
}
