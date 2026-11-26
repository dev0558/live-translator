// Copies the regular (400) WOFF2 files of each Noto family into public/fonts and writes one
// stylesheet per family with same-origin URLs. Each stylesheet keeps Fontsource's unicode-range
// slices, so the browser downloads only the slices for characters actually on screen, and the
// app links a family's stylesheet only once a caption in that script appears.
import { createRequire } from "node:module";
import { copyFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(path.join(root, "package.json"));
const families = JSON.parse(await readFile(path.join(root, "lib/script/font-packages.json"), "utf8"));
const outDir = path.join(root, "public/fonts");
const stampFile = path.join(outDir, ".stamp");

// Skip work when nothing changed (keeps `pnpm dev` start-up fast).
const versions = Object.keys(families)
  .map((pkg) => `${pkg}@${require(`@fontsource/${pkg}/package.json`).version}`)
  .join(",");
const stamp = await readFile(stampFile, "utf8").catch(() => "");
if (stamp === versions && !process.argv.includes("--force")) {
  console.log("fonts: up to date");
  process.exit(0);
}

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

let files = 0;
let bytes = 0;
for (const pkg of Object.keys(families)) {
  const pkgDir = path.dirname(require.resolve(`@fontsource/${pkg}/package.json`));
  const css = await readFile(path.join(pkgDir, "400.css"), "utf8");
  await mkdir(path.join(outDir, pkg), { recursive: true });

  const names = new Set();
  const rewritten = css.replace(
    /src:\s*url\(\.\/files\/([^)]+\.woff2)\)\s*format\('woff2'\)(?:,\s*url\([^)]+\)\s*format\('woff'\))?/g,
    (_m, file) => {
      names.add(file);
      return `src: url(/fonts/${pkg}/${file}) format('woff2')`;
    },
  );
  if (names.size === 0) throw new Error(`No woff2 sources found in @fontsource/${pkg}/400.css`);

  for (const file of names) {
    const src = path.join(pkgDir, "files", file);
    await copyFile(src, path.join(outDir, pkg, file));
    bytes += (await stat(src)).size;
    files++;
  }
  await writeFile(path.join(outDir, `${pkg}.css`), rewritten);
}
await writeFile(stampFile, versions);
console.log(`fonts: ${Object.keys(families).length} families, ${files} files, ${(bytes / 1048576).toFixed(1)} MB`);
