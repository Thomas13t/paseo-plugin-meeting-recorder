// Bundles both entries roughly as Paseo does, so boundary and import errors show up in CI.
import { build } from "esbuild";

const sdk = ["@getpaseo/plugin", "@getpaseo/plugin/*", "zod"];
const targets = [
  ["index.server.ts", "node", sdk],
  ["index.client.tsx", "neutral", [...sdk, "react", "react/jsx-runtime", "react-native", "@tanstack/react-query"]],
];
for (const [entry, platform, external] of targets) {
  await build({ entryPoints: [entry], bundle: true, write: false, format: "cjs", jsx: "automatic", platform, external, logLevel: "warning" });
  console.log(`Bundled ${entry}`);
}
