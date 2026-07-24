/**
 * wasm-bindgen (0.2.105) can emit two identical monomorphized closure-invoke
 * functions exported under the SAME name. The core wasm spec requires unique
 * export names, so V8 and binaryen both reject the module
 * ("Duplicate export name"). The JS glue (after dedupe-wasm-glue.mjs) references
 * each such name once, resolving to the first export — so we make the *later*
 * duplicate export names unique with an in-place, same-length byte mutation
 * (no section-size changes → binary stays structurally valid).
 *
 * Usage: node dedupe-wasm-exports.mjs <path-to-index_bg.wasm>
 */
import { readFileSync, writeFileSync } from "node:fs";

const path = process.argv[2];
const buf = readFileSync(path);

function readLEB(off) {
  let result = 0, shift = 0, byte, pos = off;
  do {
    byte = buf[pos++];
    result |= (byte & 0x7f) << shift;
    shift += 7;
  } while (byte & 0x80);
  return { value: result >>> 0, next: pos };
}

if (buf.readUInt32LE(0) !== 0x6d736100) throw new Error("not a wasm module");
let pos = 8;
let fixed = 0;

while (pos < buf.length) {
  const id = buf[pos++];
  const { value: size, next } = readLEB(pos);
  const contentStart = next;
  const contentEnd = contentStart + size;

  if (id === 7) {
    // Export section: count, then [name_len name kind index]*
    let p = contentStart;
    const { value: count, next: afterCount } = readLEB(p);
    p = afterCount;
    const seen = new Set();
    for (let i = 0; i < count; i++) {
      const nl = readLEB(p);
      const nameStart = nl.next;
      const nameEnd = nameStart + nl.value;
      let name = buf.toString("utf8", nameStart, nameEnd);
      if (seen.has(name)) {
        // Make unique in place by mutating the final byte(s), same length.
        const bytes = Buffer.from(buf.subarray(nameStart, nameEnd));
        let attempt = 0;
        do {
          bytes[bytes.length - 1] = 0x30 + (attempt % 10); // '0'..'9'
          if (attempt >= 10) bytes[bytes.length - 2] = 0x30 + ((attempt / 10) | 0);
          name = bytes.toString("utf8");
          attempt++;
        } while (seen.has(name) && attempt < 100);
        bytes.copy(buf, nameStart);
        fixed++;
      }
      seen.add(name);
      // advance past kind (1) + index (LEB)
      const idx = readLEB(nameEnd + 1);
      p = idx.next;
    }
  }
  pos = contentEnd;
}

writeFileSync(path, buf);
console.log(`made ${fixed} duplicate export name(s) unique`);
