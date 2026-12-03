import { app } from "electron";
import { IS_MAC } from "./constants";
import { getMainWindow } from "./getMainWindow";

let dockShowPromise: Promise<void> | null = null;

/**
 * Restores the macOS Dock icon and Application Menu (regular activation policy)
 * after they were hidden via `app.dock.hide()`.
 */
export function showMacDock(): void {
  if (
    !IS_MAC ||
    !app.dock ||
    app.dock.isVisible() ||
    dockShowPromise !== null
  ) {
    return;
  }

  dockShowPromise = app.dock
    .show()
    .then(() => {
      const mainWindow = getMainWindow();
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
        app.focus({ steal: true });
        mainWindow.focus();
      }
    })
    .catch((err) => {
      console.error("Failed to show macOS dock icon:", err);
    })
    .finally(() => {
      dockShowPromise = null;
    });
}

/**
 * Hides the macOS Dock icon (accessory activation policy) when the app is
 * running in the menu bar tray without a visible window.
 */
export function hideMacDock(): void {
  if (!IS_MAC || !app.dock || !app.dock.isVisible()) {
    return;
  }

  app.dock.hide();
}
