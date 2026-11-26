import { existsSync } from "node:fs";
import path from "node:path";

/**
 * Resolve a configured model directory. Relative paths are taken from the repository root
 * (the directory holding pnpm-workspace.yaml), so the same .env works whether the server is
 * started from the root or from apps/server.
 */
export function resolveModelDir(configured: string, cwd = process.cwd()): string {
  if (path.isAbsolute(configured)) return configured;
  let dir = cwd;
  for (let i = 0; i < 6; i++) {
    if (existsSync(path.join(dir, "pnpm-workspace.yaml"))) return path.resolve(dir, configured);
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(cwd, configured);
}
