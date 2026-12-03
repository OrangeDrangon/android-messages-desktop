import fs from "node:fs";
import path from "node:path";
import {
  BrowserWindow,
  dialog,
  Event as ElectronEvent,
  Menu,
  shell,
  WebContentsDidStartNavigationEventParams,
} from "electron";
import {
  CUSTOM_CSS_FILE,
  IS_MAC,
  IS_WINDOWS,
  MESSAGES_ORIGIN,
} from "./constants";
import { settings } from "./settings";

const MAX_CUSTOM_CSS_BYTES = 1024 * 1024; // 1 MiB
const RELOAD_DEBOUNCE_MS = 200;

const DEFAULT_CUSTOM_CSS_TEMPLATE = `/*
 * Android Messages Desktop — Custom Stylesheet
 *
 * Enable "Enable Custom Stylesheet" under Settings -> Custom Stylesheet
 * (or Preferences -> Custom Stylesheet on macOS) to apply these rules.
 * Saved edits reload automatically while enabled.
 *
 * Tips:
 * - Use View -> Toggle Developer Tools to inspect Google Messages selectors.
 * - Google Messages web selectors may change when Google updates the web app.
 * - On macOS, #amd-titlebar and --amd-titlebar-height control the draggable
 *   titlebar overlay; avoid overriding "-webkit-app-region: drag" on #amd-titlebar.
 */
`;

type ReadCssResult =
  | { status: "ok"; css: string }
  | { status: "missing" }
  | { status: "error"; message: string };

function isMessagesOriginUrl(url: string): boolean {
  try {
    return new URL(url).origin === MESSAGES_ORIGIN;
  } catch {
    return false;
  }
}

function filenamesMatch(actual: string | null, expected: string): boolean {
  if (actual === null) {
    return true;
  }
  if (IS_WINDOWS || IS_MAC) {
    return actual.toLowerCase() === expected.toLowerCase();
  }
  return actual === expected;
}

async function ensureCustomCssFileExists(filePath: string): Promise<void> {
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  try {
    await fs.promises.writeFile(filePath, DEFAULT_CUSTOM_CSS_TEMPLATE, {
      encoding: "utf8",
      flag: "wx",
    });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code !== "EEXIST") {
      throw err;
    }
  }
}

async function readCustomCssFile(filePath: string): Promise<ReadCssResult> {
  let stats: fs.Stats;
  try {
    stats = await fs.promises.stat(filePath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === "ENOENT") {
      return { status: "missing" };
    }
    return {
      status: "error",
      message: err instanceof Error ? err.message : String(err),
    };
  }

  if (!stats.isFile()) {
    return {
      status: "error",
      message: `${filePath} is not a regular file.`,
    };
  }

  if (stats.size > MAX_CUSTOM_CSS_BYTES) {
    return {
      status: "error",
      message: `Custom stylesheet exceeds the ${MAX_CUSTOM_CSS_BYTES / (1024 * 1024)} MiB size limit.`,
    };
  }

  try {
    const css = await fs.promises.readFile(filePath, "utf8");
    if (Buffer.byteLength(css, "utf8") > MAX_CUSTOM_CSS_BYTES) {
      return {
        status: "error",
        message: `Custom stylesheet exceeds the ${MAX_CUSTOM_CSS_BYTES / (1024 * 1024)} MiB size limit.`,
      };
    }
    return { status: "ok", css };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === "ENOENT") {
      return { status: "missing" };
    }
    return {
      status: "error",
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export interface CustomCssHandle {
  reload: (interactive?: boolean) => Promise<void>;
  dispose: () => void;
}

interface ActiveCustomCssContext {
  window: BrowserWindow;
  handle: CustomCssHandle;
}

let activeContext: ActiveCustomCssContext | null = null;

function showErrorDialog(title: string, message: string, detail: string): void {
  const win = activeContext?.window;
  const options: Electron.MessageBoxOptions = {
    type: "error",
    title,
    message,
    detail,
  };
  const promise =
    win && !win.isDestroyed()
      ? dialog.showMessageBox(win, options)
      : dialog.showMessageBox(options);
  void promise.catch((err) => {
    console.error("custom-css: failed to show error dialog:", err);
  });
}

function syncMenuItems(enabled: boolean): void {
  const menu = Menu.getApplicationMenu();
  const toggleItem = menu?.getMenuItemById("customCssEnabledMenuItem");
  if (toggleItem != null) {
    toggleItem.checked = enabled;
  }
  const reloadItem = menu?.getMenuItemById("reloadCustomCssMenuItem");
  if (reloadItem != null) {
    reloadItem.enabled = enabled;
  }
}

/**
 * Ensures `<userData>/custom.css` exists and opens it in the system's default
 * editor, falling back to revealing it in the file manager if no handler is
 * associated with `.css` files.
 */
export async function openCustomCssFile(): Promise<void> {
  const filePath = CUSTOM_CSS_FILE();
  try {
    await ensureCustomCssFileExists(filePath);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.error("custom-css: failed to create custom.css:", err);
    showErrorDialog(
      "Custom Stylesheet Error",
      "Could not create the custom stylesheet file.",
      detail
    );
    return;
  }

  try {
    const openError = await shell.openPath(filePath);
    if (openError) {
      console.warn(
        "custom-css: shell.openPath returned error, falling back to showItemInFolder:",
        openError
      );
      shell.showItemInFolder(filePath);
    }
  } catch (err) {
    console.error("custom-css: failed to open custom.css:", err);
    shell.showItemInFolder(filePath);
  }
}

/**
 * Manually reloads `<userData>/custom.css` into the main window if custom CSS is
 * enabled.
 */
export async function reloadCustomCss(): Promise<void> {
  if (!activeContext) {
    return;
  }
  await activeContext.handle.reload(true);
}

/**
 * Attaches custom stylesheet injection and live-reload file watching to the
 * main BrowserWindow.
 */
export function attachCustomCss(mainWindow: BrowserWindow): CustomCssHandle {
  const { webContents } = mainWindow;
  const filePath = CUSTOM_CSS_FILE();
  const primaryDir = path.dirname(filePath);
  const primaryName = path.basename(filePath);

  let insertedCssKey: string | null = null;
  let cssGeneration = 0;
  let documentGeneration = 0;
  let reloadTimer: ReturnType<typeof setTimeout> | null = null;
  let primaryWatcher: fs.FSWatcher | null = null;
  let symlinkTargetWatcher: fs.FSWatcher | null = null;
  let watchedSymlinkDir: string | null = null;
  let watchedSymlinkName: string | null = null;
  let disposed = false;

  const isWindowAlive = (): boolean => {
    return (
      !disposed &&
      !mainWindow.isDestroyed() &&
      !mainWindow.webContents.isDestroyed()
    );
  };

  const clearReloadTimer = (): void => {
    if (reloadTimer !== null) {
      clearTimeout(reloadTimer);
      reloadTimer = null;
    }
  };

  const closeSymlinkWatcher = (): void => {
    if (symlinkTargetWatcher !== null) {
      symlinkTargetWatcher.close();
      symlinkTargetWatcher = null;
    }
    watchedSymlinkDir = null;
    watchedSymlinkName = null;
  };

  const stopWatchers = (): void => {
    clearReloadTimer();
    if (primaryWatcher !== null) {
      primaryWatcher.close();
      primaryWatcher = null;
    }
    closeSymlinkWatcher();
  };

  const removeCurrentCss = async (): Promise<void> => {
    cssGeneration += 1;
    const key = insertedCssKey;
    insertedCssKey = null;
    if (key !== null && isWindowAlive()) {
      await webContents.removeInsertedCSS(key).catch((err) => {
        console.warn("custom-css: removeInsertedCSS failed:", err);
      });
    }
  };

  const apply = async (interactive = false): Promise<void> => {
    if (!isWindowAlive()) {
      return;
    }

    if (!settings.get("customCssEnabled")) {
      await removeCurrentCss();
      return;
    }

    if (!isMessagesOriginUrl(webContents.getURL())) {
      return;
    }

    const expectedCssGen = ++cssGeneration;
    const expectedDocGen = documentGeneration;

    const result = await readCustomCssFile(filePath);

    if (
      disposed ||
      expectedCssGen !== cssGeneration ||
      expectedDocGen !== documentGeneration ||
      !isWindowAlive() ||
      !settings.get("customCssEnabled")
    ) {
      return;
    }

    if (result.status === "missing") {
      const key = insertedCssKey;
      insertedCssKey = null;
      if (key !== null) {
        await webContents.removeInsertedCSS(key).catch(() => undefined);
      }
      return;
    }

    if (result.status === "error") {
      console.warn("custom-css:", result.message);
      const key = insertedCssKey;
      insertedCssKey = null;
      if (key !== null) {
        await webContents.removeInsertedCSS(key).catch(() => undefined);
      }
      if (interactive) {
        showErrorDialog(
          "Custom Stylesheet Error",
          "Could not load the custom stylesheet.",
          result.message
        );
      }
      return;
    }

    if (result.css.trim().length === 0) {
      const key = insertedCssKey;
      insertedCssKey = null;
      if (key !== null) {
        await webContents.removeInsertedCSS(key).catch(() => undefined);
      }
      return;
    }

    let newKey: string;
    try {
      newKey = await webContents.insertCSS(result.css, {
        cssOrigin: "author",
      });
    } catch (err) {
      console.error("custom-css: insertCSS failed:", err);
      return;
    }

    if (expectedDocGen !== documentGeneration) {
      return;
    }

    if (
      disposed ||
      expectedCssGen !== cssGeneration ||
      !isWindowAlive() ||
      !settings.get("customCssEnabled")
    ) {
      if (!webContents.isDestroyed()) {
        void webContents.removeInsertedCSS(newKey).catch(() => undefined);
      }
      return;
    }

    const previousKey = insertedCssKey;
    insertedCssKey = newKey;
    if (previousKey !== null) {
      void webContents.removeInsertedCSS(previousKey).catch(() => undefined);
    }
  };

  const scheduleReload = (): void => {
    if (disposed || !settings.get("customCssEnabled")) {
      return;
    }
    clearReloadTimer();
    reloadTimer = setTimeout(() => {
      reloadTimer = null;
      syncSymlinkWatcher();
      void apply(false);
    }, RELOAD_DEBOUNCE_MS);
  };

  const syncSymlinkWatcher = (): void => {
    if (disposed || !settings.get("customCssEnabled")) {
      closeSymlinkWatcher();
      return;
    }

    let resolvedPath: string;
    try {
      resolvedPath = fs.realpathSync(filePath);
    } catch {
      closeSymlinkWatcher();
      return;
    }

    const resolvedDir = path.dirname(resolvedPath);
    const resolvedName = path.basename(resolvedPath);

    if (resolvedDir === primaryDir && resolvedName === primaryName) {
      closeSymlinkWatcher();
      return;
    }

    if (
      symlinkTargetWatcher !== null &&
      watchedSymlinkDir === resolvedDir &&
      watchedSymlinkName === resolvedName
    ) {
      return;
    }

    closeSymlinkWatcher();

    try {
      const watcher = fs.watch(resolvedDir, (_eventType, filename) => {
        const name = typeof filename === "string" ? filename : null;
        if (filenamesMatch(name, resolvedName)) {
          scheduleReload();
        }
      });
      watcher.on("error", (err) => {
        console.warn("custom-css: symlink target watcher error:", err);
        closeSymlinkWatcher();
      });
      symlinkTargetWatcher = watcher;
      watchedSymlinkDir = resolvedDir;
      watchedSymlinkName = resolvedName;
    } catch (err) {
      console.warn("custom-css: failed to watch symlink target:", err);
    }
  };

  const startWatchers = (): void => {
    if (disposed || primaryWatcher !== null) {
      return;
    }

    try {
      fs.mkdirSync(primaryDir, { recursive: true });
      const watcher = fs.watch(primaryDir, (_eventType, filename) => {
        const name = typeof filename === "string" ? filename : null;
        if (filenamesMatch(name, primaryName)) {
          scheduleReload();
        }
      });
      watcher.on("error", (err) => {
        console.warn("custom-css: directory watcher error:", err);
        if (primaryWatcher === watcher) {
          primaryWatcher.close();
          primaryWatcher = null;
        }
      });
      primaryWatcher = watcher;
    } catch (err) {
      console.warn("custom-css: failed to watch userData directory:", err);
    }

    syncSymlinkWatcher();
  };

  const handleDidStartNavigation = (
    details: ElectronEvent<WebContentsDidStartNavigationEventParams>
  ): void => {
    if (details.isMainFrame && !details.isSameDocument) {
      documentGeneration += 1;
      cssGeneration += 1;
      insertedCssKey = null;
    }
  };

  const handleDomReady = (): void => {
    if (settings.get("customCssEnabled")) {
      void apply(false);
    }
  };

  const handleRenderProcessGone = (): void => {
    documentGeneration += 1;
    cssGeneration += 1;
    insertedCssKey = null;
  };

  const handleEnabledChange = (enabled: boolean): void => {
    syncMenuItems(enabled);
    if (enabled) {
      startWatchers();
      void apply(false);
    } else {
      stopWatchers();
      void removeCurrentCss();
    }
  };

  const unsubscribeSetting = settings.onChange(
    "customCssEnabled",
    handleEnabledChange
  );

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    cssGeneration += 1;
    stopWatchers();
    unsubscribeSetting();

    if (activeContext?.handle === handle) {
      activeContext = null;
    }

    if (!mainWindow.isDestroyed()) {
      mainWindow.removeListener("closed", dispose);
      if (!webContents.isDestroyed()) {
        webContents.removeListener(
          "did-start-navigation",
          handleDidStartNavigation
        );
        webContents.removeListener("dom-ready", handleDomReady);
        webContents.removeListener(
          "render-process-gone",
          handleRenderProcessGone
        );
      }
    }
  };

  const handle: CustomCssHandle = {
    reload: (interactive = false) => apply(interactive),
    dispose,
  };

  activeContext = { window: mainWindow, handle };

  webContents.on("did-start-navigation", handleDidStartNavigation);
  webContents.on("dom-ready", handleDomReady);
  webContents.on("render-process-gone", handleRenderProcessGone);
  mainWindow.once("closed", dispose);

  const initiallyEnabled = settings.get("customCssEnabled");
  syncMenuItems(initiallyEnabled);
  if (initiallyEnabled) {
    startWatchers();
    if (isMessagesOriginUrl(webContents.getURL())) {
      void apply(false);
    }
  }

  return handle;
}
