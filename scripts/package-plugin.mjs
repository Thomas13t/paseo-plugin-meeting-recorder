// Creates paseo-plugin-meeting-recorder-<version>.tgz, including the prebuilt arm64 binary.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

if (!existsSync("bin/audio-capture")) throw new Error("bin/audio-capture is missing: run npm run build");
const { name, version } = JSON.parse(readFileSync("package.json", "utf8"));
execFileSync("npm", ["pack", "--ignore-scripts"], { stdio: "inherit" });
const listing = execFileSync("tar", ["-tzf", `${name}-${version}.tgz`]).toString();
for (const required of ["bin/audio-capture", "paseo-plugin.json", "server/embedded.generated.ts", "index.server.ts"]) {
  if (!listing.includes(`package/${required}\n`)) throw new Error(`Archive is missing ${required}`);
}
console.log(`Created ${name}-${version}.tgz`);
