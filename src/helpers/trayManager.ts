import { createHash } from "node:crypto";
import {
  app,
  Menu,
  MenuItemConstructorOptions,
  nativeImage,
  NativeImage,
  Tray,
} from "electron";
import path from "path";
import { trayMenuTemplate } from "../menu/trayMenu";
import {
  INITIAL_ICON_IMAGE,
  IS_DEV,
  IS_MAC,
  IS_WINDOWS,
  RESOURCES_PATH,
  TRAY_AVATAR_SIZE,
  UUID_NAMESPACE,
} from "./constants";
import { settings } from "./settings";
import { separator } from "../menu/items/separator";
import { getMainWindow } from "./getMainWindow";
import { showMacDock } from "./macDock";

function uuidv5(name: string, namespace: string): string {
  const nsHex = namespace.replace(/-/g, "");
  if (!/^[0-9a-fA-F]{32}$/.test(nsHex)) {
    throw new TypeError(`Invalid UUID namespace: ${namespace}`);
  }
  const nsBytes = Buffer.from(nsHex, "hex");
  const hash = createHash("sha1")
    .update(Buffer.concat([nsBytes, Buffer.from(name, "utf8")]))
    .digest();
  const bytes = hash.subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export interface Conversation {
  name: string | null | undefined;
  image: string | undefined;
  recentMessage: string | null | undefined;
  i: number;
}

export class TrayManager {
  public enabled: boolean;
  private messagesAreUnread = false;
  private recentConversations: Conversation[] = [];

  public tray: Tray | null = null;

  constructor() {
    this.enabled = settings.get("trayEnabled");
    settings.onChange("trayEnabled", (val) =>
      this.handleTrayEnabledToggle(val)
    );
    settings.onChange("monochromeIconEnabled", () =>
      this.tray?.setImage(this.getIconPath())
    );
    settings.onChange("trayIconRedDotEnabled", () => {
      this.tray?.setImage(this.getIconPath());
    });
  }

  public startIfEnabled(): void {
    if (this.tray || !this.enabled) {
      return;
    }

    if (IS_WINDOWS) {
      const guid = uuidv5(
        `${app.getName()}${IS_DEV ? "-development" : ""}-${app.getAppPath()}`,
        UUID_NAMESPACE
      );

      this.tray = new Tray(this.getIconPath(), guid);
    } else {
      this.tray = new Tray(this.getIconPath());
    }

    const trayContextMenu = Menu.buildFromTemplate(trayMenuTemplate);
    this.tray.setContextMenu(trayContextMenu);
    this.tray.setToolTip("Android Messages");
    this.setupEventListeners();
  }

  /**
   *
   * Set the unread status of the tray
   *
   * @param val value to assign to messagesAreUnread
   */
  public setUnread(val: boolean): void {
    this.messagesAreUnread = val;
    this.tray?.setImage(this.getIconPath());
  }

  public setRecentConversations(data: Conversation[]): void {
    this.recentConversations = data;
    this.refreshTrayMenu();
  }

  public refreshTrayMenu() {
    const showIcons = settings.get("showIconsInRecentConversationTrayEnabled");
    const conversationMenuItems: MenuItemConstructorOptions[] =
      this.recentConversations.map(({ name, image, recentMessage, i }) => {
        let icon: NativeImage | undefined;
        if (
          showIcons &&
          typeof image === "string" &&
          image.startsWith("data:image/") &&
          image !== INITIAL_ICON_IMAGE
        ) {
          try {
            const parsed = nativeImage.createFromDataURL(image);
            if (!parsed.isEmpty()) {
              icon = parsed.resize({
                width: TRAY_AVATAR_SIZE,
                height: TRAY_AVATAR_SIZE,
              });
            }
          } catch {
            icon = undefined;
          }
        }

        return {
          label: name || "Name not Found",
          sublabel: recentMessage || undefined,
          icon,
          click: () => {
            const mainWindow = getMainWindow();
            if (mainWindow && !mainWindow.isDestroyed()) {
              showMacDock();
              if (mainWindow.isMinimized()) {
                mainWindow.restore();
              }
              if (!mainWindow.isVisible()) {
                mainWindow.show();
              }
              mainWindow.focus();
              mainWindow.webContents.send("focus-conversation", i);
            }
          },
        };
      });
    this.tray?.setContextMenu(
      Menu.buildFromTemplate([
        ...conversationMenuItems,
        separator,
        ...trayMenuTemplate,
      ])
    );
  }

  /**
   * Gets the icon path taking into account all possible states and situations.
   */
  private getIconPath(): string {
    let filename: string;
    if (IS_MAC) {
      filename = "icon_macTemplate.png";
    } else {
      const unread =
        this.messagesAreUnread && settings.get("trayIconRedDotEnabled")
          ? "unread_"
          : "";
      const mono = settings.get("monochromeIconEnabled") ? "_mono" : "";
      filename = `${unread}icon${mono}.png`;
    }

    return path.resolve(RESOURCES_PATH, "tray", filename);
  }

  private setupEventListeners() {
    this.tray?.on("click", this.handleTrayClick);
  }

  private destroyEventListeners() {
    this.tray?.removeListener("click", this.handleTrayClick);
    this.tray?.removeListener("double-click", this.handleTrayClick);
  }

  private handleTrayClick() {
    const mainWindow = getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) return;

    if (mainWindow.isVisible() && !mainWindow.isMinimized()) {
      mainWindow.hide();
    } else {
      showMacDock();
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      if (!mainWindow.isVisible()) {
        mainWindow.show();
      }
      mainWindow.focus();
    }
  }

  private destroy(): void {
    this.destroyEventListeners();
    this.tray?.destroy();
    this.tray = null;
  }

  public showMinimizeToTrayWarning(): void {
    if (IS_WINDOWS && settings.get("trayEnabled")) {
      if (!settings.get("seenMinimizeToTrayWarning") && this.tray != null) {
        this.tray.displayBalloon({
          title: "Android Messages",
          content:
            "Android Messages is still running in the background. To close it, use the File menu or right-click on the tray icon.",
        });
        settings.set("seenMinimizeToTrayWarning", true);
      }
    }
  }

  public handleTrayEnabledToggle(newValue: boolean): void {
    this.enabled = newValue;
    const menuItemIds = [
      "startInTrayMenuItem",
      "hideFromTaskbarMenuItem",
      "monochromeIconEnabledMenuItem",
      "showIconsInRecentConversationTrayEnabledMenuItem",
      "trayIconRedDotEnabledMenuItem",
    ];

    if (newValue) {
      this.startIfEnabled();
      this.refreshTrayMenu();
    } else {
      this.destroy();
      showMacDock();
      const mainWindow = getMainWindow();
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) {
          mainWindow.restore();
        }
        if (!mainWindow.isVisible()) {
          mainWindow.show();
        }
      }
    }

    for (const id of menuItemIds) {
      const item = Menu.getApplicationMenu()?.getMenuItemById(id);
      if (item != null) {
        item.enabled = newValue;
      }
    }
  }
}
