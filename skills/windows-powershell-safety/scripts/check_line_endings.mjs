import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Read-only byte inspection; never prints file contents or normalizes a file.
function inspect(bytes) {
  if (bytes.includes(0)) throw new Error("NUL-containing input is unsupported; use an encoding-aware text checker.");
  let crlf = 0;
  let lf = 0;
  let cr = 0;
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 13) {
      if (bytes[i + 1] === 10) {
        crlf += 1;
        i += 1;
      } else cr += 1;
    } else if (bytes[i] === 10) lf += 1;
  }
  const mixed = crlf > 0 && lf > 0;
  const style = cr > 0 ? "lone-cr" : mixed ? "mixed" : crlf > 0 ? "crlf" : lf > 0 ? "lf" : "none";
  return { style, crlf, lf, cr, mixed, valid: !mixed && cr === 0 };
}

function selfTest() {
  const cases = [
    ["LF", "one\ntwo\n", { style: "lf", crlf: 0, lf: 2, cr: 0, mixed: false, valid: true }],
    ["CRLF", "one\r\ntwo\r\n", { style: "crlf", crlf: 2, lf: 0, cr: 0, mixed: false, valid: true }],
    ["mixed", "one\r\ntwo\n", { style: "mixed", crlf: 1, lf: 1, cr: 0, mixed: true, valid: false }],
    ["lone CR", "one\rtwo", { style: "lone-cr", crlf: 0, lf: 0, cr: 1, mixed: false, valid: false }],
    ["no newline", "one", { style: "none", crlf: 0, lf: 0, cr: 0, mixed: false, valid: true }],
    ["empty", "", { style: "none", crlf: 0, lf: 0, cr: 0, mixed: false, valid: true }],
    ["UTF-8 BOM and Japanese", "\uFEFF日本語\r\n中国語\r\n", { style: "crlf", crlf: 2, lf: 0, cr: 0, mixed: false, valid: true }],
  ];
  for (const [name, text, expected] of cases) {
    const bytes = Buffer.from(text, "utf8");
    const original = Buffer.from(bytes);
    assert.deepEqual(inspect(bytes), expected, name);
    assert.deepEqual(bytes, original, `${name}: input must remain unchanged`);
  }
  assert.throws(() => inspect(Buffer.from([255, 254, 65, 0, 13, 0, 10, 0])), /unsupported/);
  console.log(`PASS ${cases.length} synthetic EOL cases, unchanged input bytes, and unsupported-input rejection`);
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--self-test") {
  selfTest();
} else if (args.length === 0 || args.some((arg) => arg.startsWith("--"))) {
  console.error("Usage: node check_line_endings.mjs <explicit text file> [more files] | --self-test");
  process.exitCode = 2;
} else {
  let exitCode = 0;
  for (const file of args) {
    try {
      const result = inspect(readFileSync(file));
      console.log(JSON.stringify({ file, ...result }));
      if (!result.valid) exitCode = Math.max(exitCode, 1);
    } catch (error) {
      console.error(JSON.stringify({ file, error: error.message }));
      exitCode = 2;
    }
  }
  process.exitCode = exitCode;
}
