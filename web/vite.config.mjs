import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";

// A partial export must not switch the build to synthetic data.
const sidecar = "public/orbit.sha256";
const real = existsSync("public/orbit.json") || existsSync(sidecar);
const file = real ? "orbit.json" : "demo.json";
const digest = createHash("sha256")
  .update(readFileSync("public/" + file))
  .digest("hex");
if (real && digest !== readFileSync(sidecar, "ascii").trim()) {
  throw Error("Orbit export checksum mismatch. Run export-orbit again.");
}
export default {
  base: "/asteroid_tracker/",
  define: {
    __FILE__: JSON.stringify(file),
    __SHA__: JSON.stringify(digest),
  },
};
