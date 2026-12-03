import "./helpers/portable";
import {
  app,
  Display,
  Event as ElectronEvent,
  ipcMain,
  IpcMainEvent,
  IpcMainInvokeEvent,
  powerMonitor,
  screen,
  shell,
} from "electron";
import { BrowserWindow } from "electron/main";
import path from "path";
import process from "process";
import { checkForUpdate, setUpdateWindow } from "./helpers/autoUpdate";
import {
  IS_DEV,
  IS_LINUX,
  IS_MAC,
  RECENT_CONVERSATION_TRAY_COUNT,
  RESOURCES_PATH,
} from "./helpers/constants";
import { PreloadSettings } from "./helpers/constants_shared";
import { MenuManager } from "./helpers/menuManager";
import {
  flushSettings,
  initSettings,
  settings,
  WindowPosition,
  WindowSize,
} from "./helpers/settings";
import { Conversation, TrayManager } from "./helpers/trayManager";
import { popupContextMenu } from "./menu/contextMenu";
import fs from "fs";

const BOUNDS_SAVE_DEBOUNCE_MS = 250;
const MAX_AVATAR_DATA_URL_LENGTH = 256 * 1024;
const MAX_CONVERSATION_TEXT_LENGTH = 256;

function sanitizeConversations(data: unknown): Conversation[] | null {
  if (!Array.isArray(data)) {
    return null;
  }

  const sanitized: Conversation[] = [];
  for (const item of data.slice(0, RECENT_CONVERSATION_TRAY_COUNT)) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      continue;
    }

    const record = item as Record<string, unknown>;
    if (
      typeof record.i !== "number" ||
      !Number.isInteger(record.i) ||
      record.i < 0 ||
      record.i >= RECENT_CONVERSATION_TRAY_COUNT
    ) {
      continue;
    }

    const name =
      typeof record.name === "string"
        ? record.name.slice(0, MAX_CONVERSATION_TEXT_LENGTH)
        : record.name === null
          ? null
          : undefined;

    const recentMessage =
      typeof record.recentMessage === "string"
        ? record.recentMessage.slice(0, MAX_CONVERSATION_TEXT_LENGTH)
        : record.recentMessage === null
          ? null
          : undefined;

    const image =
      typeof record.image === "string" &&
      record.image.startsWith("data:image/") &&
      record.image.length <= MAX_AVATAR_DATA_URL_LENGTH
        ? record.image
        : undefined;

    sanitized.push({
      i: record.i,
      name,
      recentMessage,
      image,
    });
  }

  return sanitized;
}

function getIntersection(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): { width: number; height: number } {
  const left = Math.max(a.x, b.x);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const top = Math.max(a.y, b.y);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return {
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

function resolveWindowBounds(
  savedSize: WindowSize,
  savedPosition: WindowPosition | null
): { width: number; height: number; x?: number; y?: number } {
  const displays = screen.getAllDisplays();
  if (displays.length === 0) {
    return {
      width: Math.max(1, Math.round(savedSize.width)),
      height: Math.max(1, Math.round(savedSize.height)),
    };
  }

  const primaryWorkArea = screen.getPrimaryDisplay().workArea;

  if (!savedPosition) {
    return {
      width: Math.min(
        Math.max(1, Math.round(savedSize.width)),
        primaryWorkArea.width
      ),
      height: Math.min(
        Math.max(1, Math.round(savedSize.height)),
        primaryWorkArea.height
      ),
    };
  }

  const candidate = {
    x: Math.round(savedPosition.x),
    y: Math.round(savedPosition.y),
    width: Math.max(1, Math.round(savedSize.width)),
    height: Math.max(1, Math.round(savedSize.height)),
  };

  const minVisibleWidth = Math.min(100, candidate.width);
  const minVisibleHeight = Math.min(100, candidate.height);

  let bestDisplay: Display | null = null;
  let bestArea = 0;

  for (const display of displays) {
    const intersection = getIntersection(candidate, display.workArea);
    if (
      intersection.width >= minVisibleWidth &&
      intersection.height >= minVisibleHeight
    ) {
      const area = intersection.width * intersection.height;
      if (area > bestArea) {
        bestArea = area;
        bestDisplay = display;
      }
    }
  }

  if (!bestDisplay) {
    return {
      width: Math.min(candidate.width, primaryWorkArea.width),
      height: Math.min(candidate.height, primaryWorkArea.height),
    };
  }

  const workArea = bestDisplay.workArea;
  const width = Math.min(candidate.width, workArea.width);
  const height = Math.min(candidate.height, workArea.height);
  const x = Math.min(
    Math.max(candidate.x, workArea.x),
    workArea.x + workArea.width - width
  );
  const y = Math.min(
    Math.max(candidate.y, workArea.y),
    workArea.y + workArea.height - height
  );

  return { width, height, x, y };
}

const ALLOWED_EXTERNAL_PROTOCOLS = new Set([
  "https:",
  "http:",
  "mailto:",
  "tel:",
]);

const GOOGLE_AUTH_HOSTS = new Set([
  "accounts.google.com",
  "google.com",
  "www.google.com",
  "messages.google.com",
]);

let mainWindow: BrowserWindow;
let trayManager: TrayManager;

const gotTheLock = app.requestSingleInstanceLock();

if (!gotTheLock) {
  app.quit();
} else {
  initSettings();

  let quitViaContext = false;
  let boundsSaveTimeout: ReturnType<typeof setTimeout> | null = null;

  const clearBoundsSaveTimeout = (): void => {
    if (boundsSaveTimeout !== null) {
      clearTimeout(boundsSaveTimeout);
      boundsSaveTimeout = null;
    }
  };

  const saveWindowBounds = (): void => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return;
    }
    const { x, y, width, height } = mainWindow.getNormalBounds();
    if (
      Number.isFinite(x) &&
      Number.isFinite(y) &&
      Number.isFinite(width) &&
      width > 0 &&
      Number.isFinite(height) &&
      height > 0
    ) {
      settings.set("savedWindowPosition", { x, y });
      settings.set("savedWindowSize", { width, height });
    }
  };

  const scheduleSaveWindowBounds = (): void => {
    clearBoundsSaveTimeout();
    boundsSaveTimeout = setTimeout(() => {
      boundsSaveTimeout = null;
      saveWindowBounds();
    }, BOUNDS_SAVE_DEBOUNCE_MS);
  };

  const isMainWindowSender = (
    event: IpcMainEvent | IpcMainInvokeEvent
  ): boolean => {
    return Boolean(
      mainWindow &&
      !mainWindow.isDestroyed() &&
      event.sender === mainWindow.webContents
    );
  };

  const getPreloadSettings = (): PreloadSettings => ({
    hideNotificationContentEnabled: settings.get(
      "hideNotificationContentEnabled"
    ),
    trayEnabled: settings.get("trayEnabled"),
  });

  app.on("second-instance", () => {
    if (mainWindow) {
      if (!mainWindow.isVisible()) {
        mainWindow.show();
      }
      mainWindow.focus();
    }
  });

  if (IS_MAC) {
    app.on("activate", () => {
      if (mainWindow) {
        mainWindow.show();
        mainWindow.focus();
        app.dock?.setBadge("");
      }
    });
  }

  app.on("before-quit", () => {
    quitViaContext = true;
    clearBoundsSaveTimeout();
    saveWindowBounds();
    flushSettings();
  });

  app.on("will-quit", () => {
    clearBoundsSaveTimeout();
    flushSettings();
  });

  app.on("ready", () => app.setAppUserModelId("pw.kmr.amd"));

  app.on("ready", () => {
    trayManager = new TrayManager();

    new MenuManager();

    const { width, height, x, y } = resolveWindowBounds(
      settings.get("savedWindowSize"),
      settings.get("savedWindowPosition")
    );

    mainWindow = new BrowserWindow({
      width,
      height,
      x,
      y,
      autoHideMenuBar: settings.get("autoHideMenuEnabled"),
      title: "Android Messages",
      show: false,
      icon: IS_LINUX
        ? path.resolve(RESOURCES_PATH, "icons", "128x128.png")
        : undefined,
      titleBarStyle: IS_MAC ? "hiddenInset" : "default",
      webPreferences: {
        preload: path.join(__dirname, "bridge.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        partition: "persist:main",
        backgroundThrottling: false,
      },
    });

    process.env.MAIN_WINDOW_ID = mainWindow.id.toString();

    setUpdateWindow(mainWindow);
    if (settings.get("checkForUpdateOnLaunchEnabled") && !IS_DEV) {
      checkForUpdate(false);
    }

    if (!(settings.get("trayEnabled") && settings.get("startInTrayEnabled"))) {
      mainWindow.show();
    }

    mainWindow.loadURL("https://messages.google.com/web/");

    trayManager.startIfEnabled();
    settings.onChange("showIconsInRecentConversationTrayEnabled", () =>
      trayManager.refreshTrayMenu()
    );

    // Apply the spell-check preference on launch and whenever it is toggled.
    mainWindow.webContents.session.setSpellCheckerEnabled(
      settings.get("spellCheckEnabled")
    );
    settings.onChange("spellCheckEnabled", (enabled) => {
      if (!mainWindow.isDestroyed()) {
        mainWindow.webContents.session.setSpellCheckerEnabled(enabled);
      }
    });

    const pushPreloadSettings = (): void => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("settings-updated", getPreloadSettings());
      }
    };
    settings.onChange("hideNotificationContentEnabled", pushPreloadSettings);
    settings.onChange("trayEnabled", pushPreloadSettings);

    const shouldExitOnMainWindowClosed = () => {
      if (IS_MAC) {
        return quitViaContext;
      }

      if (settings.get("trayEnabled")) {
        return quitViaContext;
      }

      return true;
    };

    mainWindow.on("resize", scheduleSaveWindowBounds);
    mainWindow.on("move", scheduleSaveWindowBounds);

    mainWindow.on("close", (event: ElectronEvent) => {
      clearBoundsSaveTimeout();
      saveWindowBounds();
      flushSettings();

      if (!shouldExitOnMainWindowClosed()) {
        event.preventDefault();
        mainWindow.hide();
        trayManager?.showMinimizeToTrayWarning();

        if (IS_MAC) {
          app.dock?.hide();
        }
      } else {
        app.quit();
      }
    });

    mainWindow.on("closed", () => {
      clearBoundsSaveTimeout();
    });

    mainWindow.webContents.setWindowOpenHandler((details) => {
      const url = details.url;

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(url);
      } catch {
        console.warn("Blocked invalid external URL:", url);
        return { action: "deny" };
      }

      const isGoogleAuthWindow =
        parsedUrl.protocol === "https:" &&
        GOOGLE_AUTH_HOSTS.has(parsedUrl.host);

      if (isGoogleAuthWindow) {
        return {
          action: "allow",
          overrideBrowserWindowOptions: {
            width: 500,
            height: 700,
            parent: mainWindow,
            modal: true,
            autoHideMenuBar: true,
            titleBarStyle: "default",
            webPreferences: {
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
              partition: "persist:main",
            },
          },
        };
      }

      if (ALLOWED_EXTERNAL_PROTOCOLS.has(parsedUrl.protocol)) {
        shell.openExternal(url).catch((err) => {
          console.error("Failed to open external URL:", err);
        });
      } else {
        console.warn("Blocked external URL with disallowed protocol:", url);
      }

      return { action: "deny" };
    });

    let reloadTimeout: NodeJS.Timeout | null = null;
    let pendingResume = false;
    let hasFailedLoad = false;
    let isNetworkOffline = false;

    const reloadMainWindow = (delayMs = 0) => {
      if (reloadTimeout) {
        clearTimeout(reloadTimeout);
      }
      reloadTimeout = setTimeout(() => {
        reloadTimeout = null;
        if (!mainWindow || mainWindow.isDestroyed()) {
          return;
        }
        const currentUrl = mainWindow.webContents.getURL();
        if (
          !currentUrl ||
          currentUrl.startsWith("chrome-error://") ||
          currentUrl === "about:blank"
        ) {
          mainWindow.loadURL("https://messages.google.com/web/");
        } else {
          mainWindow.webContents.reload();
        }
      }, delayMs);
    };

    mainWindow.webContents.on("did-finish-load", () => {
      pendingResume = false;
      hasFailedLoad = false;
    });

    mainWindow.webContents.on(
      "did-fail-load",
      (_event, errorCode, errorDescription, validatedURL) => {
        console.log("did-fail-load", {
          errorCode,
          errorDescription,
          validatedURL,
        });
        // -3 is ERR_ABORTED (navigation superseded/cancelled). For all other network failures, retry.
        if (errorCode !== -3 && !mainWindow.isDestroyed()) {
          hasFailedLoad = true;
          reloadMainWindow(3000);
        }
      }
    );

    mainWindow.webContents.on(
      "did-redirect-navigation",
      (_event, url, isInPlace, isMainFrame) => {
        console.log("did-redirect-navigation", {
          url,
          isInPlace,
          isMainFrame,
        });
      }
    );

    mainWindow.webContents.on("console-message", (_event, level, message) => {
      console.log("renderer console:", level, message);
    });

    mainWindow.webContents.on("context-menu", popupContextMenu);

    // The Google Messages web app frequently ends up on a blank white screen or
    // loses its connection to the phone after the machine resumes from suspend (#505, #605).
    // Allow a short delay for network interfaces (Wi-Fi/DHCP) to re-associate, and reload.
    powerMonitor.on("resume", () => {
      if (!mainWindow.isDestroyed()) {
        pendingResume = true;
        reloadMainWindow(2500);
      }
    });

    // The OS can also kill the renderer outright while suspended (memory
    // reclaim), which leaves the same blank screen. Reload to recover unless it
    // exited cleanly (e.g. during shutdown).
    mainWindow.webContents.on("render-process-gone", (_event, details) => {
      console.log("render-process-gone", details);
      if (details.reason !== "clean-exit" && !mainWindow.isDestroyed()) {
        reloadMainWindow(1000);
      }
    });

    ipcMain.on("network-online", () => {
      const wasOffline = isNetworkOffline;
      isNetworkOffline = false;
      if (pendingResume || hasFailedLoad || wasOffline) {
        reloadMainWindow(1000);
      }
    });

    ipcMain.on("network-offline", () => {
      isNetworkOffline = true;
    });
  });

  let cachedIconBase64: string | null = null;

  ipcMain.handle("get-preload-settings", (event): PreloadSettings => {
    if (!isMainWindowSender(event)) {
      throw new Error("Unauthorized IPC sender");
    }
    return getPreloadSettings();
  });

  ipcMain.on("show-main-window", (event) => {
    if (!isMainWindowSender(event)) {
      return;
    }
    mainWindow.show();
    mainWindow.focus();

    if (IS_MAC) {
      app.dock?.setBadge("");
    }
  });

  ipcMain.on("flash-main-window-if-not-focused", (event) => {
    if (!isMainWindowSender(event)) {
      return;
    }
    if (!mainWindow.isFocused() && settings.get("taskbarFlashEnabled")) {
      mainWindow.flashFrame(true);

      if (IS_MAC) {
        app.dock?.setBadge("•");
      }
    }
  });

  ipcMain.on("set-unread-status", (event, unreadStatus: unknown) => {
    if (!isMainWindowSender(event) || typeof unreadStatus !== "boolean") {
      return;
    }
    trayManager.setUnread(unreadStatus);
  });

  ipcMain.on("set-recent-conversations", (event, data: unknown) => {
    if (!isMainWindowSender(event)) {
      return;
    }
    const sanitized = sanitizeConversations(data);
    if (sanitized === null) {
      return;
    }
    trayManager.setRecentConversations(sanitized);
  });

  ipcMain.handle("get-icon", (event): string => {
    if (!isMainWindowSender(event)) {
      throw new Error("Unauthorized IPC sender");
    }
    if (cachedIconBase64 === null) {
      const bitmap = fs.readFileSync(
        path.resolve(RESOURCES_PATH, "icons", "64x64.png")
      );
      cachedIconBase64 = bitmap.toString("base64");
    }
    return cachedIconBase64;
  });
}
