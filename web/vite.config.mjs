import { readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";

// A partial export must not switch the build to synthetic data.
const sidecar = "public/orbit.sha256";
const real = existsSync("public/orbit.json") || existsSync(sidecar);
const catalogueSidecar = "public/catalogue.sha256";
const catalogued =
  existsSync("public/catalogue.json") || existsSync(catalogueSidecar);
const file = catalogued ? "catalogue.json" : real ? "orbit.json" : "demo.json";
const digest = createHash("sha256")
  .update(readFileSync("public/" + file))
  .digest("hex");
if (
  (catalogued || real) &&
  digest !==
    readFileSync(catalogued ? catalogueSidecar : sidecar, "ascii").trim()
) {
  throw Error(
    "Orbit export checksum mismatch. Regenerate the orbit export or catalogue.",
  );
}
export default {
  base: "/asteroid_tracker/",
  define: {
    __FILE__: JSON.stringify(file),
    __SHA__: JSON.stringify(digest),
  },
};
