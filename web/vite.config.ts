import { previsStudio } from "./previs-build";
import { atelierImagePreview } from "./atelier-image-preview";
import { previewProxy } from "./preview-owner";
import { dirname, resolve } from "node:path";
import { readFileSync, readdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin, searchForWorkspaceRoot } from "vite";

import { resolveHeavyMediaEnabled } from "./media-build-mode";
import { distributionNotices } from "../scripts/distribution-notices.mjs";

const webDir = dirname(fileURLToPath(import.meta.url));
const appVersion = process.env.CANVAS_BUILD_VERSION?.trim() || readFileSync(resolve(webDir, "../VERSION"), "utf8").trim();
const buildCommit = (() => {
    const configured = process.env.VITE_BUILD_COMMIT?.trim();
    if (configured && /^[a-f0-9]{7,40}$/i.test(configured)) return configured;
    try { return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: webDir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); }
    catch { return "unknown"; }
})();
const apiProxyTarget = process.env.VITE_API_PROXY_TARGET?.trim() || "http://127.0.0.1:8080";
// The loopback backend validates the browser's Origin against Host. Keep the
// original Host for a local target so Vite and desktop preview take the same
// trusted-local path; remote staging targets still need virtual-host rewriting.
const apiProxyKeepsHost = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(apiProxyTarget);
const desktopLaunchToken = process.env.VITE_DESKTOP_LAUNCH_TOKEN?.trim();
const localPreview = previewProxy(apiProxyTarget, process.env.CATSTV_PREVIEW_OWNER_FILE);
const apiProxyHeaders = desktopLaunchToken ? { "X-Desktop-Token": desktopLaunchToken } : {};
const heavyMediaEnabled = resolveHeavyMediaEnabled(process.env.CATSTV_FULL_MEDIA_RESOURCES);

// Ship the exact pinned core. Only the media worker needs the decompressed bytes.
function compressedMediaPlugin(): Plugin {
    return {
        name: "catstv-compress-media",
        apply: "build",
        enforce: "pre",
        load(id) {
            if (!id.endsWith("/@ffmpeg/core/dist/esm/ffmpeg-core.wasm?url")) return;
            const data = readFileSync(id.slice(0, -4));
            const ref = this.emitFile({ type: "asset", name: "ffmpeg-core.gzip", source: gzipSync(data, { level: 9 }) });
            return `export default import.meta.ROLLUP_FILE_URL_${ref}`;
        },
    };
}

function pruneOptionalMediaPlugin(): Plugin {
    let outputDirectory: string;
    return {
        name: "catstv-prune-optional-media",
        apply: "build",
        configResolved(config) {
            outputDirectory = resolve(config.root, config.build.outDir);
        },
        closeBundle() {
            // The retired public welcome site is never part of the application.
            rmSync(resolve(outputDirectory, "welcome"), { recursive: true, force: true });
            if (heavyMediaEnabled) return;
            for (const directory of ["mediapipe", "lighting-presets", "three"]) {
                rmSync(resolve(outputDirectory, directory), { recursive: true, force: true });
            }
            rmSync(resolve(outputDirectory, "canvas/models/blaze-face-full-range-sparse.tflite"), { force: true });
            const staticDir = resolve(outputDirectory, "static");
            for (const file of readdirSync(staticDir)) {
                if (file.startsWith("ffmpeg-core-")) rmSync(resolve(staticDir, file), { force: true });
            }
        },
    };
}

function licenseNoticesPlugin(): Plugin {
    const notices = () => distributionNotices({ version: appVersion, heavyMedia: heavyMediaEnabled, platform: process.env.CATSTV_DIST_PLATFORM || "web", mediaRuntimeDir: process.env.CATSTV_MEDIA_RUNTIME_DIR || "" });
    return {
        name: "catstv-license-notices",
        configureServer(server) {
            server.middlewares.use((request, response, next) => {
                const name = request.url?.split("?")[0]?.replace(/^\/licenses\//, "");
                if (!request.url?.startsWith("/licenses/") || !name) return next();
                const bytes = notices().get(name);
                if (!bytes) {
                    response.statusCode = 404;
                    response.end("Not found");
                    return;
                }
                response.setHeader("Content-Type", name.endsWith(".html") ? "text/html; charset=utf-8" : "text/plain; charset=utf-8");
                response.end(bytes);
            });
        },
        generateBundle() {
            for (const [name, source] of notices()) {
                this.emitFile({ type: "asset", fileName: `licenses/${name}`, source });
            }
        },
    };
}

export default defineConfig(({ mode }) => ({
    base: "./",
    plugins: [previsStudio(webDir), atelierImagePreview(webDir), react(), compressedMediaPlugin(), pruneOptionalMediaPlugin(), licenseNoticesPlugin()],
    define: {
        __APP_VERSION__: JSON.stringify(appVersion),
        __CATSTV_HEAVY_MEDIA_ENABLED__: JSON.stringify(heavyMediaEnabled),
        "import.meta.env.VITE_APP_VERSION": JSON.stringify(appVersion),
        "import.meta.env.VITE_BUILD_COMMIT": JSON.stringify(buildCommit),
    },
    server: {
        // The in-app plugin guide renders the docs site page, the single source.
        fs: { allow: [searchForWorkspaceRoot(webDir), resolve(webDir, "../docs/content/docs/plugins"), resolve(webDir, "../plugin-packages")] },
        proxy: {
            "/api": {
                target: apiProxyTarget,
                changeOrigin: !apiProxyKeepsHost,
                xfwd: true,
                ...localPreview,
                ...(Object.keys(apiProxyHeaders).length > 0 ? { headers: apiProxyHeaders } : {}),
            },
        },
    },
    resolve: {
        alias: {
            "@": resolve(webDir, "src"),
        },
    },
    build: {
        // Open preview tabs can still import hashed chunks from the previous build.
        emptyOutDir: mode !== "preview",
        // Keep the SPA route `/assets` distinct from Vite's emitted static files.
        // Otherwise vite preview treats `/assets` as the physical asset directory
        // and a direct refresh of the asset library can return 404.
        assetsDir: "static",
        rolldownOptions: {
            output: {
                strictExecutionOrder: true,
                codeSplitting: {
                    // Keep route-level lazy imports isolated. Recursively merging dependencies
                    // pulls unrelated pages into the initial modulepreload graph.
                    includeDependenciesRecursively: false,
                    minSize: 40 * 1024,
                    groups: [
                        {
                            // Shared interop helpers must not be emitted into a route entry:
                            // AntD would import that entry back and execute its bootstrap early.
                            name: "vendor-babel-runtime",
                            minSize: 0,
                            test: /node_modules[\\/]@babel[\\/]runtime[\\/]/,
                            priority: 40,
                        },
                        {
                            name: "vendor-react",
                            test: /node_modules[\\/](?:react(?:-dom|-router|-router-dom)?|scheduler|zustand|use-sync-external-store|@tanstack[\\/](?:query-core|react-query))[\\/]/,
                            priority: 30,
                        },
                        {
                            name: "vendor-icons",
                            test: /node_modules[\\/](?:lucide-react|@ant-design[\\/]icons)[\\/]/,
                            priority: 20,
                            entriesAware: true,
                            entriesAwareMergeThreshold: 48 * 1024,
                        },
                        {
                            name: "vendor-antd",
                            test: /node_modules[\\/](?:antd|@ant-design|@rc-component|rc-[^\\/]+|dayjs)[\\/]/,
                            priority: 10,
                            entriesAware: true,
                            entriesAwareMergeThreshold: 80 * 1024,
                        },
                    ],
                },
            },
        },
    },
}));
