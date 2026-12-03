import {
  BrowserWindow,
  Event as ElectronEvent,
  ipcMain,
  IpcMainEvent,
  net,
  powerMonitor,
  RenderProcessGoneDetails,
} from "electron";

export const MESSAGES_URL = "https://messages.google.com/web/";
const MESSAGES_ORIGIN = "https://messages.google.com";

const INITIAL_BACKOFF_MS = 1500;
const MAX_BACKOFF_MS = 30_000;
const PROBE_TIMEOUT_MS = 8_000;
const MAX_RECOVERY_ATTEMPTS = 6;

/**
 * Chromium net error codes representing transient network failures that can
 * succeed on retry. Explicitly excludes ERR_ABORTED (-3) and non-transient
 * failures such as certificate errors.
 */
const TRANSIENT_NETWORK_ERROR_CODES: ReadonlySet<number> = new Set<number>([
  -2, // ERR_FAILED
  -7, // ERR_TIMED_OUT
  -15, // ERR_SOCKET_NOT_CONNECTED
  -21, // ERR_NETWORK_CHANGED
  -100, // ERR_CONNECTION_CLOSED
  -101, // ERR_CONNECTION_RESET
  -102, // ERR_CONNECTION_REFUSED
  -103, // ERR_CONNECTION_ABORTED
  -104, // ERR_CONNECTION_FAILED
  -105, // ERR_NAME_NOT_RESOLVED
  -106, // ERR_INTERNET_DISCONNECTED
  -109, // ERR_ADDRESS_UNREACHABLE
  -118, // ERR_CONNECTION_TIMED_OUT
  -137, // ERR_NAME_RESOLUTION_FAILED
  -138, // ERR_NETWORK_ACCESS_DENIED
  -324, // ERR_EMPTY_RESPONSE
]);

function isErrorOrBlankUrl(url: string): boolean {
  return !url || url === "about:blank" || url.startsWith("chrome-error://");
}

function isMessagesOriginUrl(url: string): boolean {
  try {
    return new URL(url).origin === MESSAGES_ORIGIN;
  } catch {
    return false;
  }
}

function getBackoffDelayMs(attemptIndex: number): number {
  const exponent = Math.max(0, attemptIndex);
  return Math.min(INITIAL_BACKOFF_MS * 2 ** exponent, MAX_BACKOFF_MS);
}

export interface ConnectionRecoveryHandle {
  dispose: () => void;
}

/**
 * Attaches strictly event-driven connection recovery to the main BrowserWindow.
 *
 * Recovers from transient main-frame load failures, system suspend/resume,
 * renderer process crashes, and network reconnects without periodic polling,
 * DOM inspection, or destructive cache/storage clearing.
 */
export function attachConnectionRecovery(
  mainWindow: BrowserWindow
): ConnectionRecoveryHandle {
  const { webContents } = mainWindow;

  let generation = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let probeTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
  let probeAbortController: AbortController | null = null;
  let pendingResume = false;
  let hasFailedLoad = false;
  let recoveryAttempts = 0;
  let disposed = false;

  const isWindowAlive = (): boolean => {
    return (
      !disposed &&
      !mainWindow.isDestroyed() &&
      !mainWindow.webContents.isDestroyed()
    );
  };

  const isActive = (expectedGeneration: number): boolean => {
    return isWindowAlive() && expectedGeneration === generation;
  };

  const isMainWindowSender = (event: IpcMainEvent): boolean => {
    return isWindowAlive() && event.sender === mainWindow.webContents;
  };

  const cancelPendingWork = (): number => {
    generation += 1;
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (probeTimeoutTimer !== null) {
      clearTimeout(probeTimeoutTimer);
      probeTimeoutTimer = null;
    }
    if (probeAbortController !== null) {
      probeAbortController.abort();
      probeAbortController = null;
    }
    return generation;
  };

  const flushDeadConnections = async (
    expectedGeneration: number
  ): Promise<void> => {
    if (!isActive(expectedGeneration)) {
      return;
    }

    try {
      const ses = mainWindow.webContents.session;
      const results = await Promise.allSettled([
        Promise.resolve().then(() => ses.closeAllConnections()),
        Promise.resolve().then(() => ses.clearHostResolverCache()),
      ]);
      for (const result of results) {
        if (result.status === "rejected") {
          console.log(
            "connection-recovery: session flush warning:",
            result.reason
          );
        }
      }
    } catch (err) {
      console.log("connection-recovery: session flush error:", err);
    }
  };

  const probeReachability = async (
    expectedGeneration: number
  ): Promise<boolean> => {
    if (!isActive(expectedGeneration) || !net.isOnline()) {
      return false;
    }

    const controller = new AbortController();
    probeAbortController = controller;

    const timeoutId = setTimeout(() => {
      controller.abort();
    }, PROBE_TIMEOUT_MS);
    probeTimeoutTimer = timeoutId;

    try {
      const response = await mainWindow.webContents.session.fetch(
        MESSAGES_URL,
        {
          method: "HEAD",
          cache: "no-store",
          redirect: "manual",
          credentials: "omit",
          signal: controller.signal,
        }
      );
      void response.body?.cancel().catch(() => undefined);
      return isActive(expectedGeneration);
    } catch {
      return false;
    } finally {
      clearTimeout(timeoutId);
      if (probeTimeoutTimer === timeoutId) {
        probeTimeoutTimer = null;
      }
      if (probeAbortController === controller) {
        probeAbortController = null;
      }
    }
  };

  const reloadWindowIfSafe = (expectedGeneration: number): void => {
    if (!isActive(expectedGeneration)) {
      return;
    }

    const currentUrl = mainWindow.webContents.getURL();
    if (isErrorOrBlankUrl(currentUrl)) {
      void mainWindow.loadURL(MESSAGES_URL).catch((err) => {
        console.log("connection-recovery: loadURL failed:", err);
      });
      return;
    }

    if (isMessagesOriginUrl(currentUrl) || mainWindow.webContents.isCrashed()) {
      mainWindow.webContents.reload();
      return;
    }

    // Do not clobber active non-Messages flows such as accounts.google.com sign-in.
    pendingResume = false;
    hasFailedLoad = false;
    recoveryAttempts = 0;
  };

  const scheduleNextProbe = (
    expectedGeneration: number,
    allowOfflineBackoff: boolean
  ): void => {
    if (!isActive(expectedGeneration)) {
      return;
    }

    if (recoveryAttempts >= MAX_RECOVERY_ATTEMPTS) {
      console.log(
        "connection-recovery: max recovery attempts reached; waiting for next network or resume event"
      );
      return;
    }

    const delayMs = getBackoffDelayMs(recoveryAttempts);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      void executeRecoveryAttempt(expectedGeneration, allowOfflineBackoff);
    }, delayMs);
  };

  const executeRecoveryAttempt = async (
    expectedGeneration: number,
    allowOfflineBackoff: boolean
  ): Promise<void> => {
    if (!isActive(expectedGeneration)) {
      return;
    }

    if (recoveryAttempts >= MAX_RECOVERY_ATTEMPTS) {
      return;
    }

    if (!net.isOnline()) {
      if (!allowOfflineBackoff) {
        return;
      }
      recoveryAttempts += 1;
      scheduleNextProbe(expectedGeneration, allowOfflineBackoff);
      return;
    }

    recoveryAttempts += 1;
    const reachable = await probeReachability(expectedGeneration);
    if (!isActive(expectedGeneration)) {
      return;
    }

    if (reachable) {
      reloadWindowIfSafe(expectedGeneration);
      return;
    }

    scheduleNextProbe(expectedGeneration, allowOfflineBackoff);
  };

  const startFlushAndRecover = async (
    expectedGeneration: number,
    immediate: boolean,
    allowOfflineBackoff: boolean
  ): Promise<void> => {
    await flushDeadConnections(expectedGeneration);
    if (!isActive(expectedGeneration)) {
      return;
    }

    if (immediate) {
      await executeRecoveryAttempt(expectedGeneration, allowOfflineBackoff);
    } else {
      scheduleNextProbe(expectedGeneration, allowOfflineBackoff);
    }
  };

  const handleDidFinishLoad = (): void => {
    if (!isWindowAlive()) {
      return;
    }

    const currentUrl = mainWindow.webContents.getURL();
    if (isErrorOrBlankUrl(currentUrl)) {
      // Chromium fires did-finish-load for chrome-error:// pages; keep recovery state.
      return;
    }

    pendingResume = false;
    hasFailedLoad = false;
    recoveryAttempts = 0;
    cancelPendingWork();
  };

  const handleDidFailLoad = (
    _event: ElectronEvent,
    errorCode: number,
    errorDescription: string,
    validatedURL: string,
    isMainFrame: boolean
  ): void => {
    if (!isMainFrame || !isWindowAlive()) {
      return;
    }

    console.log("did-fail-load", {
      errorCode,
      errorDescription,
      validatedURL,
      isMainFrame,
    });

    if (!TRANSIENT_NETWORK_ERROR_CODES.has(errorCode)) {
      return;
    }

    hasFailedLoad = true;
    const expectedGeneration = cancelPendingWork();

    if (!net.isOnline() && !pendingResume) {
      return;
    }

    scheduleNextProbe(expectedGeneration, pendingResume);
  };

  const handleRenderProcessGone = (
    _event: ElectronEvent,
    details: RenderProcessGoneDetails
  ): void => {
    console.log("render-process-gone", details);
    if (details.reason === "clean-exit" || !isWindowAlive()) {
      return;
    }

    hasFailedLoad = true;
    const expectedGeneration = cancelPendingWork();

    if (!net.isOnline()) {
      // No renderer process exists to emit "network-online" when connectivity
      // returns; revive once (bounded by MAX_RECOVERY_ATTEMPTS) so the window
      // does not remain permanently dead on a blank crashed screen.
      if (recoveryAttempts < MAX_RECOVERY_ATTEMPTS) {
        recoveryAttempts += 1;
        reloadWindowIfSafe(expectedGeneration);
      }
      return;
    }

    scheduleNextProbe(expectedGeneration, true);
  };

  // The Google Messages web app frequently ends up on a blank white screen or
  // loses its connection to the phone after the machine resumes from suspend (#505, #605).
  // Flush stale sockets/DNS, wait briefly for Wi-Fi/DHCP to associate, probe
  // reachability with bounded exponential backoff, and reload safely.
  const handleResume = (): void => {
    if (!isWindowAlive()) {
      return;
    }

    pendingResume = true;
    recoveryAttempts = 0;
    const expectedGeneration = cancelPendingWork();
    void startFlushAndRecover(expectedGeneration, false, true);
  };

  const handleNetworkOnline = (event: IpcMainEvent): void => {
    if (!isMainWindowSender(event)) {
      return;
    }

    // Never reload a healthy session on a brief Wi-Fi blip.
    if (!hasFailedLoad && !pendingResume) {
      return;
    }

    recoveryAttempts = 0;
    const expectedGeneration = cancelPendingWork();
    void startFlushAndRecover(expectedGeneration, true, true);
  };

  const handleNetworkOffline = (event: IpcMainEvent): void => {
    if (!isMainWindowSender(event)) {
      return;
    }

    // Cancel active timers/probes while preserving hasFailedLoad/pendingResume
    // so network-online can resume recovery once connectivity returns.
    cancelPendingWork();
  };

  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    cancelPendingWork();

    powerMonitor.removeListener("resume", handleResume);
    ipcMain.removeListener("network-online", handleNetworkOnline);
    ipcMain.removeListener("network-offline", handleNetworkOffline);

    if (!mainWindow.isDestroyed()) {
      mainWindow.removeListener("closed", dispose);
      if (!webContents.isDestroyed()) {
        webContents.removeListener("did-finish-load", handleDidFinishLoad);
        webContents.removeListener("did-fail-load", handleDidFailLoad);
        webContents.removeListener(
          "render-process-gone",
          handleRenderProcessGone
        );
      }
    }
  };

  webContents.on("did-finish-load", handleDidFinishLoad);
  webContents.on("did-fail-load", handleDidFailLoad);
  webContents.on("render-process-gone", handleRenderProcessGone);
  powerMonitor.on("resume", handleResume);
  ipcMain.on("network-online", handleNetworkOnline);
  ipcMain.on("network-offline", handleNetworkOffline);
  mainWindow.once("closed", dispose);

  return { dispose };
}
