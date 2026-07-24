/**
 * wasm-bindgen (0.2.105) can emit the same monomorphized closure-invoke shim
 * under an identical top-level function name several times. That is legal in a
 * sloppy-mode script but a SyntaxError in an ES module ("Identifier X has
 * already been declared"), which is how Vite loads it. This removes duplicate
 * top-level `function NAME(...) { ... }` declarations, keeping the first — safe
 * because the duplicates are byte-identical and all call sites resolve by name.
 *
 * Usage: node dedupe-wasm-glue.mjs <path-to-index.js>
 */
import { readFileSync, writeFileSync } from "node:fs";

const file = process.argv[2];
const lines = readFileSync(file, "utf8").split("\n");
const seen = new Set();
const out = [];
let removed = 0;

for (let i = 0; i < lines.length; i++) {
  const m = /^function ([A-Za-z0-9_$]+)\(/.exec(lines[i]);
  if (m) {
    const name = m[1];
    if (seen.has(name)) {
      // Skip this duplicate top-level function block: from here to the
      // closing brace at column 0 (how wasm-bindgen formats top-level fns).
      let j = i;
      while (j < lines.length && lines[j] !== "}") j++;
      removed++;
      i = j; // skip through the closing brace line
      continue;
    }
    seen.add(name);
  }
  out.push(lines[i]);
}

writeFileSync(file, out.join("\n"));
console.log(`deduped ${removed} duplicate top-level function declaration(s)`);
