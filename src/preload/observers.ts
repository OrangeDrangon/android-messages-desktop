import { ipcRenderer } from "electron";
import {
  INITIAL_ICON_IMAGE,
  RECENT_CONVERSATION_SNIPPET_LENGTH,
  RECENT_CONVERSATION_TRAY_COUNT,
} from "./constants_preload";

const APP_TITLE = "Android Messages";
const SCAN_DEBOUNCE_MS = 300;
const AVATAR_RETRY_INTERVAL_MS = 250;
const MAX_AVATAR_RETRY_ATTEMPTS = 20;
const AVATAR_FOLLOWUP_REFRESH_MS = 3000;
const MAX_OFFSCREEN_AVATAR_DIM = 64;

export interface RecentConversationPayload {
  name: string | null | undefined;
  image: string | undefined;
  recentMessage: string | null | undefined;
  i: number;
}

export interface MessagesObserverController {
  start: () => void;
  setTrayEnabled: (enabled: boolean) => void;
  focusConversation: (index: unknown) => void;
  dispose: () => void;
}

function isUsableAvatarDataUrl(url: string | null | undefined): url is string {
  return (
    typeof url === "string" &&
    url.startsWith("data:image/") &&
    url !== INITIAL_ICON_IMAGE
  );
}

function extractAvatarDataUrl(conversation: Element): string | undefined {
  const canvas = conversation.querySelector(
    "a div.avatar-container canvas"
  ) as HTMLCanvasElement | null;

  if (canvas !== null && canvas.width > 0 && canvas.height > 0) {
    try {
      const dataUrl = canvas.toDataURL();
      if (isUsableAvatarDataUrl(dataUrl)) {
        return dataUrl;
      }
    } catch {
      // Ignore tainted or unreadable canvases and fall back to <img>.
    }
  }

  const img = conversation.querySelector(
    "a div.avatar-container img"
  ) as HTMLImageElement | null;

  if (img !== null) {
    if (isUsableAvatarDataUrl(img.src)) {
      return img.src;
    }

    if (img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      try {
        const offscreen = document.createElement("canvas");
        const scale = Math.min(
          1,
          MAX_OFFSCREEN_AVATAR_DIM /
            Math.max(img.naturalWidth, img.naturalHeight)
        );
        offscreen.width = Math.max(1, Math.round(img.naturalWidth * scale));
        offscreen.height = Math.max(1, Math.round(img.naturalHeight * scale));

        const ctx = offscreen.getContext("2d");
        if (ctx !== null) {
          ctx.drawImage(img, 0, 0, offscreen.width, offscreen.height);
          const dataUrl = offscreen.toDataURL();
          if (isUsableAvatarDataUrl(dataUrl)) {
            return dataUrl;
          }
        }
      } catch {
        // Cross-origin <img> without CORS taints the offscreen canvas; ignore safely.
      }
    }
  }

  return undefined;
}

function areConversationsEqual(
  prev: RecentConversationPayload[] | null,
  next: RecentConversationPayload[]
): boolean {
  if (prev === null || prev.length !== next.length) {
    return false;
  }

  for (let idx = 0; idx < prev.length; idx++) {
    const a = prev[idx];
    const b = next[idx];
    if (
      a.i !== b.i ||
      a.name !== b.name ||
      a.recentMessage !== b.recentMessage ||
      a.image !== b.image
    ) {
      return false;
    }
  }

  return true;
}

function syncDocumentTitle(): void {
  if (document.title !== APP_TITLE) {
    document.title = APP_TITLE;
  }
}

export function createMessagesObserverController(): MessagesObserverController {
  let started = false;
  let trayEnabled = false;
  let currentListEl: Element | null = null;

  let mountObserver: MutationObserver | null = null;
  let titleObserver: MutationObserver | null = null;
  let listObserver: MutationObserver | null = null;

  let debounceTimer: number | null = null;
  let avatarRetryTimer: number | null = null;
  let avatarFollowupTimer: number | null = null;

  let lastUnreadStatus: boolean | null = null;
  let lastSentConversations: RecentConversationPayload[] | null = null;
  let focusFunctions: Array<() => void> = [];

  const clearDebounceTimer = (): void => {
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  };

  const clearAvatarRetryTimer = (): void => {
    if (avatarRetryTimer !== null) {
      window.clearInterval(avatarRetryTimer);
      avatarRetryTimer = null;
    }
  };

  const clearAvatarFollowupTimer = (): void => {
    if (avatarFollowupTimer !== null) {
      window.clearTimeout(avatarFollowupTimer);
      avatarFollowupTimer = null;
    }
  };

  const clearAllAvatarTimers = (): void => {
    clearAvatarRetryTimer();
    clearAvatarFollowupTimer();
  };

  const scheduleAvatarFollowup = (): void => {
    clearAvatarFollowupTimer();
    if (!trayEnabled || !currentListEl || !currentListEl.isConnected) {
      return;
    }
    avatarFollowupTimer = window.setTimeout(() => {
      avatarFollowupTimer = null;
      if (trayEnabled && currentListEl && currentListEl.isConnected) {
        scanRecentConversations();
      }
    }, AVATAR_FOLLOWUP_REFRESH_MS);
  };

  const scanUnreadStatus = (): void => {
    if (!currentListEl || !currentListEl.isConnected) {
      return;
    }

    const hasUnread =
      currentListEl.querySelector('.unread, [data-e2e-is-unread="true"]') !==
      null;

    if (hasUnread !== lastUnreadStatus) {
      lastUnreadStatus = hasUnread;
      ipcRenderer.send("set-unread-status", hasUnread);
    }
  };

  const scanRecentConversations = (): boolean => {
    if (!currentListEl || !currentListEl.isConnected) {
      focusFunctions = [];
      return false;
    }

    const conversations = Array.from(
      currentListEl.querySelectorAll("mws-conversation-list-item")
    ).slice(0, RECENT_CONVERSATION_TRAY_COUNT);

    const nextFocusFunctions: Array<() => void> = [];
    let hasUsableAvatar = false;

    const data: RecentConversationPayload[] = conversations.map(
      (conversation, i) => {
        const name = conversation.querySelector(
          "a div.text-content h2.name span"
        )?.textContent;

        const image = trayEnabled
          ? extractAvatarDataUrl(conversation)
          : undefined;
        if (image !== undefined) {
          hasUsableAvatar = true;
        }

        const snippet = conversation
          .querySelector(
            "a div.text-content div.snippet-text mws-conversation-snippet span"
          )
          ?.textContent?.trim();

        const recentMessage =
          snippet && snippet.length > RECENT_CONVERSATION_SNIPPET_LENGTH
            ? `${snippet.slice(0, RECENT_CONVERSATION_SNIPPET_LENGTH).trimEnd()}…`
            : snippet;

        nextFocusFunctions.push(() => {
          if (!conversation.isConnected) {
            return;
          }
          const link = conversation.querySelector("a");
          if (link instanceof HTMLElement) {
            link.click();
          }
        });

        return { name, image, recentMessage, i };
      }
    );

    // Always replace focusFunctions so stale detached nodes are dropped immediately.
    focusFunctions = nextFocusFunctions;

    if (!areConversationsEqual(lastSentConversations, data)) {
      lastSentConversations = data;
      ipcRenderer.send("set-recent-conversations", data);
    }

    if (hasUsableAvatar && avatarRetryTimer !== null) {
      clearAvatarRetryTimer();
      scheduleAvatarFollowup();
    }

    return hasUsableAvatar;
  };

  const runScan = (): boolean => {
    clearDebounceTimer();
    scanUnreadStatus();
    return scanRecentConversations();
  };

  const scheduleScan = (): void => {
    clearDebounceTimer();
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      if (currentListEl && currentListEl.isConnected) {
        runScan();
      }
    }, SCAN_DEBOUNCE_MS);
  };

  const startBoundedAvatarRetry = (): void => {
    clearAvatarRetryTimer();
    if (!trayEnabled || !currentListEl || !currentListEl.isConnected) {
      return;
    }

    let attempts = 0;
    avatarRetryTimer = window.setInterval(() => {
      attempts += 1;

      if (!trayEnabled || !currentListEl || !currentListEl.isConnected) {
        clearAvatarRetryTimer();
        return;
      }

      const foundAvatar = scanRecentConversations();
      if (foundAvatar || attempts >= MAX_AVATAR_RETRY_ATTEMPTS) {
        clearAvatarRetryTimer();
      }
    }, AVATAR_RETRY_INTERVAL_MS);
  };

  const teardownListObserver = (): void => {
    if (listObserver !== null) {
      listObserver.disconnect();
      listObserver = null;
    }
    clearDebounceTimer();
    clearAllAvatarTimers();
    focusFunctions = [];
    currentListEl = null;
  };

  const attachListObserver = (listEl: Element): void => {
    currentListEl = listEl;
    listObserver = new MutationObserver(() => {
      scheduleScan();
    });
    listObserver.observe(listEl, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    });

    const hasUsableAvatar = runScan();
    if (trayEnabled) {
      if (hasUsableAvatar) {
        scheduleAvatarFollowup();
      } else {
        startBoundedAvatarRetry();
      }
    }
  };

  const syncConversationListMount = (): void => {
    if (currentListEl !== null && currentListEl.isConnected) {
      return;
    }

    const listEl = document.querySelector("mws-conversations-list");

    if (currentListEl !== null) {
      teardownListObserver();
    }

    if (listEl !== null) {
      attachListObserver(listEl);
    }
  };

  const start = (): void => {
    if (started) {
      return;
    }
    started = true;

    syncDocumentTitle();

    if (document.head) {
      titleObserver = new MutationObserver(() => {
        syncDocumentTitle();
      });
      titleObserver.observe(document.head, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }

    if (document.body) {
      syncConversationListMount();

      // Persistent lightweight observer on document.body to survive SPA remounts.
      mountObserver = new MutationObserver(() => {
        syncDocumentTitle();
        syncConversationListMount();
      });
      mountObserver.observe(document.body, {
        childList: true,
        subtree: true,
      });
    }
  };

  const setTrayEnabled = (enabled: boolean): void => {
    const wasEnabled = trayEnabled;
    trayEnabled = enabled;

    if (!enabled) {
      clearAllAvatarTimers();
      return;
    }

    if (!wasEnabled && started && currentListEl && currentListEl.isConnected) {
      const hasUsableAvatar = scanRecentConversations();
      if (hasUsableAvatar) {
        scheduleAvatarFollowup();
      } else {
        startBoundedAvatarRetry();
      }
    }
  };

  const focusConversation = (index: unknown): void => {
    if (
      typeof index === "number" &&
      Number.isInteger(index) &&
      index >= 0 &&
      index < focusFunctions.length
    ) {
      focusFunctions[index]();
    }
  };

  const dispose = (): void => {
    teardownListObserver();
    if (mountObserver !== null) {
      mountObserver.disconnect();
      mountObserver = null;
    }
    if (titleObserver !== null) {
      titleObserver.disconnect();
      titleObserver = null;
    }
    started = false;
  };

  return {
    start,
    setTrayEnabled,
    focusConversation,
    dispose,
  };
}
