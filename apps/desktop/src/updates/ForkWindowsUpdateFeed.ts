// @effect-diagnostics nodeBuiltinImport:off -- The loopback updater streams byte ranges directly into Node HTTP responses.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeStreamPromises from "node:stream/promises";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";

class WindowsUpdateListenerError extends Schema.TaggedError<WindowsUpdateListenerError>()(
  "WindowsUpdateListenerError",
  {
    cause: Schema.Defect(),
  },
) {}

// The installer embeds this marker. The desktop replaces it with a fresh loopback URL at startup.
export const FORK_WINDOWS_UPDATE_MARKER = "http://127.0.0.1/harnessy-windows-updates/";
export const FORK_WINDOWS_UPDATE_DIRECTORY = "windows-fork-updates";
const artifact = /^Harnessy-\d+\.\d+\.\d+-x64\.exe(?:\.blockmap)?$/;

async function serveRelease(
  directory: string,
  prefix: string,
  request: NodeHttp.IncomingMessage,
  response: NodeHttp.ServerResponse,
) {
  const target = request.url?.split("?", 1)[0];
  const name = target?.startsWith(prefix) ? target.slice(prefix.length) : "";
  if (
    (request.method !== "GET" && request.method !== "HEAD") ||
    (name !== "latest.yml" && !artifact.test(name))
  ) {
    response.writeHead(404).end();
    return;
  }

  const path = NodePath.join(directory, name);
  const info = await NodeFSP.lstat(path).catch((cause: unknown) => {
    if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") return null;
    throw cause;
  });
  if (!info?.isFile() || info.size === 0) {
    response.writeHead(404).end();
    return;
  }

  const range = request.headers.range;
  const bounds = range?.match(/^bytes=(\d+)-(\d*)$/);
  const start = bounds ? Number(bounds[1]) : 0;
  const end = bounds?.[2] ? Math.min(Number(bounds[2]), info.size - 1) : info.size - 1;
  if (range && (!bounds || start > end)) {
    response.writeHead(416, { "Content-Range": `bytes */${info.size}` }).end();
    return;
  }

  response.writeHead(range ? 206 : 200, {
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    "Content-Length": end - start + 1,
    "Content-Type": name === "latest.yml" ? "text/yaml; charset=utf-8" : "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
    ...(range ? { "Content-Range": `bytes ${start}-${end}/${info.size}` } : {}),
  });
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  await NodeStreamPromises.pipeline(NodeFS.createReadStream(path, { start, end }), response);
}

/** Serves the user-owned release directory to this updater for the desktop process lifetime. */
export function serveForkWindowsUpdates(directory: string) {
  return Effect.acquireRelease(
    Effect.tryPromise({
      try: () =>
        new Promise<{ url: string; close: () => void }>((resolve, reject) => {
          const prefix = `/${NodeCrypto.randomUUID()}/`;
          const server = NodeHttp.createServer((request, response) => {
            void serveRelease(directory, prefix, request, response).catch(() => {
              if (response.headersSent) response.destroy();
              else response.writeHead(500).end();
            });
          });
          server.once("error", reject);
          server.listen(0, "127.0.0.1", () => {
            const address = server.address();
            if (address === null || typeof address === "string") {
              server.close();
              reject(new Error("The private Windows update listener has no port."));
              return;
            }
            resolve({
              url: `http://127.0.0.1:${address.port}${prefix}`,
              close: () => {
                server.close();
                server.closeAllConnections();
              },
            });
          });
        }),
      catch: (cause) => new WindowsUpdateListenerError({ cause }),
    }),
    ({ close }) => Effect.sync(close),
  ).pipe(Effect.map(({ url }) => url));
}
