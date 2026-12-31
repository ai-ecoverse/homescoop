// Fits the LLVM IR that `blood build --emit-ir --target wasm32-wasip1` writes
// for the Blood compiler to wasm32:  node ir-fixup.mjs <ir dir> <out dir>
//
// Two of the compiler's own symbols have one type where they are declared and
// another where they are defined. A 64-bit register holds either; in wasm32
// the call traps. Both have to be found, so a new Blood release cannot skip
// one unnoticed.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [from, to] = process.argv.slice(2);
if (!from || !to) throw new Error("usage: node ir-fixup.mjs <ir dir> <out dir>");

const DIAG = "blood_emit_libllvm_diag_handler"; // a function, declared as data
const STAGE_IDS = "__b2_stage_ids_ptr"; // returns a pointer, declared as i64
const DECLARED = `${STAGE_IDS}'s declaration`;
const hits = { [DIAG]: 0, [STAGE_IDS]: 0, [DECLARED]: 0 };

function fix(line) {
  if (line === `@${DIAG} = external global i8`) {
    hits[DIAG]++;
    return `declare void @${DIAG}(i64, i64)`;
  }
  if (line.startsWith(`declare i64 @${STAGE_IDS}()`)) {
    hits[DECLARED]++;
    return line.replace("i64", "ptr");
  }
  const call = /^ {2}(%[\w.]+) = call i64 (?:\(\) )?@__b2_stage_ids_ptr\(\)(.*)$/.exec(line);
  if (!call) return line;
  hits[STAGE_IDS]++;
  return `  ${call[1]}.p = call ptr @${STAGE_IDS}()${call[2]}\n  ${call[1]} = ptrtoint ptr ${call[1]}.p to i64`;
}

mkdirSync(to, { recursive: true });
const files = readdirSync(from).filter((f) => f.endsWith(".ll"));
for (const file of files) {
  const ir = readFileSync(join(from, file));
  if (ir.includes(DIAG) || ir.includes(STAGE_IDS)) writeFileSync(join(to, file), ir.toString("utf8").split("\n").map(fix).join("\n"));
  else copyFileSync(join(from, file), join(to, file));
}
for (const [name, n] of Object.entries(hits)) if (!n) throw new Error(`ir-fixup: ${name} is not in this IR`);
console.log(`ir-fixup: PASS ${files.length} files`);
