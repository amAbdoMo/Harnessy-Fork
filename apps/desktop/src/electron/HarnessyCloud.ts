// @effect-diagnostics nodeBuiltinImport:off -- Electron reads the bundled assets directly from app.asar.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as Electron from "electron";

// The gateway allows this origin for both Desktop clients.
export const cloudScheme = "dsh-app";
const origin = cloudScheme + "://cloud";
const assets = new Map([
  ["/cloud.html", "text/html"],
  ["/cloud.css", "text/css"],
  ["/cloud.js", "text/javascript"],
]);

let current: Electron.BrowserWindow | undefined;

export function isCloudWindow(window: Electron.BrowserWindow) {
  return window === current;
}

export function openCloudWindow(directory: string, language: string, local: () => void) {
  if (current && !current.isDestroyed()) {
    if (current.isMinimized()) current.restore();
    current.show();
    current.focus();
    return;
  }

  const view = new Electron.BrowserWindow({
    width: 1060,
    height: 760,
    minWidth: 520,
    minHeight: 500,
    show: false,
    title: "Harnessy Cloud",
    webPreferences: {
      partition: "harnessy-cloud",
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      devTools: false,
      spellcheck: false,
      webSecurity: true,
    },
  });
  current = view;
  view.setMenu(null);
  const contents = view.webContents;
  const isolated = contents.session;
  isolated.setPermissionRequestHandler((_sender, _permission, respond) => respond(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.protocol.handle(cloudScheme, async (request) => {
    const url = new URL(request.url);
    const type = assets.get(url.pathname);
    if (url.host !== "cloud" || !type || request.method !== "GET") {
      return new Response(null, { status: 404 });
    }
    const data = await NodeFSP.readFile(NodePath.join(directory, url.pathname.slice(1)), "utf8");
    return new Response(data, {
      headers: {
        "Content-Type": type + "; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  const page = origin + "/cloud.html?lang=" + (language === "zh" ? "zh-CN" : "en");
  contents.on("will-navigate", (event, url) => {
    // Disconnect reloads the exact document to discard the grant and patch.
    if (url === page) return;
    event.preventDefault();
    if (url === origin + "/local") {
      view.close();
      local();
    }
  });
  view.once("closed", () => {
    isolated.protocol.unhandle(cloudScheme);
    current = undefined;
  });
  view.once("ready-to-show", () => {
    if (!view.isDestroyed()) view.show();
  });
  void view.loadURL(page).catch(() => {
    if (!view.isDestroyed()) view.close();
  });
}
