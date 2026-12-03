import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

const args = new Set(process.argv.slice(2));
const isWatch = args.has("--watch");
const isDev =
  args.has("--dev") ||
  (!args.has("--prod") && process.env.NODE_ENV === "development");
const mode = isDev ? "development" : "production";

const commonOptions = {
  bundle: true,
  platform: "node",
  format: "cjs",
  sourcemap: isDev,
  minify: !isDev,
  logLevel: "warning",
};

const targets = [
  {
    name: "background",
    options: {
      ...commonOptions,
      entryPoints: [path.join(rootDir, "src", "background.ts")],
      outfile: path.join(rootDir, "app", "background.js"),
      target: "node24",
      external: ["electron", "electron-updater"],
    },
  },
  {
    name: "bridge",
    options: {
      ...commonOptions,
      entryPoints: [path.join(rootDir, "src", "bridge.ts")],
      outfile: path.join(rootDir, "app", "bridge.js"),
      target: "es2024",
      external: ["electron"],
    },
  },
];

function removeStaleSourcemaps() {
  for (const { options } of targets) {
    fs.rmSync(`${options.outfile}.map`, { force: true });
  }
}

function formatBytes(bytes) {
  return `${(bytes / 1024).toFixed(1)} kB`;
}

function createWatchPlugin(name, outfile) {
  return {
    name: `log-${name}`,
    setup(build) {
      build.onEnd((result) => {
        if (result.errors.length > 0) {
          console.error(
            `[${name}] build failed (${result.errors.length} error(s))`
          );
          return;
        }
        const relPath = path.relative(rootDir, outfile);
        const size = fs.existsSync(outfile)
          ? formatBytes(fs.statSync(outfile).size)
          : "unknown";
        console.log(`[${name}] built ${relPath} (${size}) [${mode}]`);
      });
    },
  };
}

async function run() {
  if (!isDev) {
    removeStaleSourcemaps();
  }

  if (isWatch) {
    const contexts = await Promise.all(
      targets.map(({ name, options }) =>
        esbuild.context({
          ...options,
          plugins: [createWatchPlugin(name, options.outfile)],
        })
      )
    );

    let disposed = false;
    const shutdown = async () => {
      if (disposed) {
        return;
      }
      disposed = true;
      await Promise.all(contexts.map((ctx) => ctx.dispose()));
      process.exit(0);
    };

    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);

    await Promise.all(contexts.map((ctx) => ctx.watch()));
    console.log(`Watching for changes [${mode}]...`);
    return;
  }

  const start = performance.now();
  await Promise.all(targets.map(({ options }) => esbuild.build(options)));
  const elapsedMs = Math.round(performance.now() - start);

  if (!isDev) {
    removeStaleSourcemaps();
  }

  const summary = targets.map(({ options }) => {
    const relPath = path.relative(rootDir, options.outfile);
    const bytes = fs.statSync(options.outfile).size;
    return `${relPath} (${formatBytes(bytes)})`;
  });

  console.log(`Built ${summary.join(", ")} [${mode}] in ${elapsedMs}ms`);
}

run().catch((err) => {
  if (!err?.errors) {
    console.error(err);
  }
  process.exit(1);
});
