import { contextBridge, ipcRenderer, webFrame } from "electron";

import { MESSAGES_ORIGIN, PreloadSettings } from "./helpers/constants_shared";
import { IS_MAC } from "./preload/constants_preload";
import { createMessagesObserverController } from "./preload/observers";

declare global {
  interface Window {
    interop?: {
      show_main_window: () => void;
      flash_main: () => void;
      should_hide: () => boolean;
      get_icon: () => Promise<string>;
    };
  }
}

// Keep online/offline notifications active outside the Messages-origin gate so
// connection recovery still receives online events on chrome-error:// pages.
window.addEventListener("online", () => {
  ipcRenderer.send("network-online");
});

window.addEventListener("offline", () => {
  ipcRenderer.send("network-offline");
});

function injectMacTitlebar(): void {
  if (!IS_MAC) {
    return;
  }

  const titlebarStyle = `:root {
    --amd-titlebar-height: 36px;
  }

  body {
    overflow: hidden;
  }

  mw-app {
    display: block;
    height: calc(100vh - var(--amd-titlebar-height));
    overflow: hidden;
    transform: translateY(var(--amd-titlebar-height));
  }

  #amd-titlebar {
    -webkit-app-region: drag;
    app-region: drag;
    position: fixed;
    height: var(--amd-titlebar-height);
    top: 0;
    left: 0;
    right: 0;
    box-sizing: border-box;
    background: var(--mat-sys-surface-container-low, rgba(0, 0, 0, 0.03));
    border-bottom: 1px solid
      var(--mat-sys-outline-variant, rgba(0, 0, 0, 0.12));
    user-select: none;
    z-index: 2147483647;
  }

  :where(body.dark, body.dark-theme, body[theme="dark"]) #amd-titlebar {
    background: var(
      --mat-sys-surface-container-low,
      rgba(255, 255, 255, 0.04)
    );
    border-bottom-color: var(
      --mat-sys-outline-variant,
      rgba(255, 255, 255, 0.12)
    );
  }`;

  if (!document.getElementById("amd-titlebar-style")) {
    const style = document.createElement("style");
    style.id = "amd-titlebar-style";
    style.textContent = titlebarStyle;
    (document.head ?? document.body)?.appendChild(style);
  }

  if (!document.getElementById("amd-titlebar")) {
    const titlebar = document.createElement("div");
    titlebar.id = "amd-titlebar";
    const container =
      document.querySelector("mw-app")?.parentNode ?? document.body;
    // Append after mw-app so #amd-titlebar comes last in DOM order when
    // Chromium collects draggable regions (later regions win over earlier ones).
    container?.append(titlebar);
  }
}

const NOTIFICATION_PATCH_SCRIPT = `(() => {
  const OriginalNotification = window.Notification;
  if (typeof OriginalNotification !== "function") {
    return;
  }

  const interop = window.interop;
  let iconDataUri = "";

  const loadIcon = () => {
    try {
      const getIcon = interop?.get_icon;
      if (typeof getIcon !== "function") {
        return;
      }
      Promise.resolve()
        .then(() => getIcon())
        .then((uri) => {
          if (typeof uri === "string" && uri.startsWith("data:image/")) {
            iconDataUri = uri;
          }
        })
        .catch((err) => {
          console.error("Failed to load notification icon:", err);
        });
    } catch (err) {
      console.error("Failed to initiate notification icon load:", err);
    }
  };

  loadIcon();

  class Notification extends OriginalNotification {
    constructor(title, options) {
      let finalTitle = title;
      let finalOptions = options;

      try {
        const hideContent = Boolean(interop?.should_hide?.());
        if (hideContent) {
          finalTitle = "New Message";
          const sanitized =
            options && typeof options === "object" ? { ...options } : {};
          delete sanitized.image;
          sanitized.body = "Click to open";
          if (iconDataUri) {
            sanitized.icon = iconDataUri;
          } else {
            delete sanitized.icon;
          }
          finalOptions = sanitized;
        }
      } catch (err) {
        console.error("Failed to prepare notification options:", err);
        finalTitle = title;
        finalOptions = options;
      }

      super(finalTitle, finalOptions);

      try {
        this.addEventListener("click", () => {
          try {
            interop?.show_main_window?.();
            document.dispatchEvent(new Event("focus"));
          } catch (err) {
            console.error("Failed to handle notification click:", err);
          }
        });
        interop?.flash_main?.();
      } catch (err) {
        console.error("Failed to attach notification handlers:", err);
      }
    }
  }

  window.Notification = Notification;
})();`;

if (window.location.origin === MESSAGES_ORIGIN) {
  const preloadSettings: PreloadSettings = {
    hideNotificationContentEnabled: false,
    trayEnabled: false,
  };

  const observerController = createMessagesObserverController();

  const applyPreloadSettings = (raw: unknown): void => {
    if (typeof raw !== "object" || raw === null) {
      return;
    }
    const candidate = raw as Partial<PreloadSettings>;
    if (typeof candidate.hideNotificationContentEnabled === "boolean") {
      preloadSettings.hideNotificationContentEnabled =
        candidate.hideNotificationContentEnabled;
    }
    if (typeof candidate.trayEnabled === "boolean") {
      preloadSettings.trayEnabled = candidate.trayEnabled;
      observerController.setTrayEnabled(candidate.trayEnabled);
    }
  };

  ipcRenderer.on("settings-updated", (_event, updated: unknown) => {
    applyPreloadSettings(updated);
  });

  void ipcRenderer
    .invoke("get-preload-settings")
    .then((initialSettings: unknown) => {
      applyPreloadSettings(initialSettings);
    })
    .catch((err) => {
      console.error("Failed to fetch preload settings:", err);
    });

  ipcRenderer.on("focus-conversation", (_event, index: unknown) => {
    observerController.focusConversation(index);
  });

  contextBridge.exposeInMainWorld("interop", {
    show_main_window: () => {
      ipcRenderer.send("show-main-window");
    },
    flash_main: () => {
      ipcRenderer.send("flash-main-window-if-not-focused");
    },
    should_hide: () => {
      return preloadSettings.hideNotificationContentEnabled;
    },
    get_icon: async () => {
      const data: unknown = await ipcRenderer.invoke("get-icon");
      return typeof data === "string" && data.length > 0
        ? `data:image/png;base64,${data}`
        : "";
    },
  });

  void webFrame.executeJavaScript(NOTIFICATION_PATCH_SCRIPT).catch((err) => {
    console.error("Failed to install Notification wrapper:", err);
  });

  const initMessagesDom = (): void => {
    injectMacTitlebar();
    observerController.start();
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initMessagesDom, {
      once: true,
    });
  } else {
    initMessagesDom();
  }
}
