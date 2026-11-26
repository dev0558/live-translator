// Bundles the server and its dependencies into one file so the runtime image needs no
// node_modules. ws's optional native addons are left external; ws falls back without them.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

await build({
  absWorkingDir: root,
  entryPoints: ["src/index.ts"],
  outfile: "dist/index.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: true,
  legalComments: "none",
  // Native or very large optional dependencies stay external. The local NLLB translator
  // (@huggingface/transformers + onnxruntime-node) is loaded lazily only when configured.
  external: ["bufferutil", "utf-8-validate", "@huggingface/transformers", "onnxruntime-node", "sharp"],
  // Some bundled CommonJS dependencies call require(); provide it in the ESM output.
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
  logLevel: "info",
});
