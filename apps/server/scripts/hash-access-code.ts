// Prints an ACCESS_CODE_HASH value for .env.
//
// Interactive (input hidden, nothing lands in shell history):
//   pnpm --filter @lt/server hash-code
// Piped:
//   printf '%s' "$CODE" | pnpm --filter @lt/server hash-code
import { stdin, stderr, stdout } from "node:process";
import { hashAccessCode } from "../src/security/access-code";

async function readHidden(prompt: string): Promise<string> {
  stderr.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  let value = "";
  return new Promise((resolve, reject) => {
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          stderr.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u0003") {
          stdin.setRawMode(false);
          reject(new Error("Cancelled"));
          return;
        }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

async function readPiped(): Promise<string> {
  let data = "";
  for await (const chunk of stdin) data += chunk;
  return data.replace(/\r?\n$/, "");
}

const code = stdin.isTTY ? await readHidden("Access code: ") : await readPiped();
if (code.length < 8) {
  stderr.write("Use at least 8 characters; a random passphrase of 4+ words is better.\n");
  process.exit(1);
}
stdout.write(`ACCESS_CODE_HASH=${await hashAccessCode(code)}\n`);
