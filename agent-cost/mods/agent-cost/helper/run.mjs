// The panel runs the helper often; caching compiled code skips re-stripping TypeScript each time.
import module from "node:module";

module.enableCompileCache?.();
await import("./src/cli.ts");
