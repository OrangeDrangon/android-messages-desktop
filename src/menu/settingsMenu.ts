import { BaseWindow, MenuItem, MenuItemConstructorOptions } from "electron";
import { IS_FLATPAK, IS_MAC, IS_WINDOWS } from "../helpers/constants";
import { openCustomCssFile, reloadCustomCss } from "../helpers/customCss";
import { settings } from "../helpers/settings";
import { separator } from "./items/separator";

export function createSettingsMenu(): MenuItemConstructorOptions {
  const trayEnabled = settings.get("trayEnabled");

  return {
    label: IS_MAC ? "&Preferences" : "&Settings",
    submenu: [
      {
        // This option doesn't apply to Mac, so this hides it but keeps the order of menu items
        // to make updating based on array indices easier.
        visible: !IS_MAC,
        id: "autoHideMenuBarMenuItem",
        label: "Auto Hide Menu Bar",
        type: "checkbox",
        checked: settings.get("autoHideMenuEnabled"),
        click: (item: MenuItem, window?: BaseWindow): void => {
          settings.set("autoHideMenuEnabled", item.checked);
          window?.setMenuBarVisibility(!item.checked);
          window?.setAutoHideMenuBar(item.checked);
        },
      },
      {
        ...separator,
        visible: !IS_MAC,
      },
      {
        id: "enableTrayIconMenuItem",
        label: IS_MAC ? "Enable Menu Bar Icon" : "Enable Tray Icon",
        type: "checkbox",
        checked: trayEnabled,
        click: (item: MenuItem): void => {
          settings.set("trayEnabled", item.checked);
        },
      },
      {
        id: "startInTrayMenuItem",
        label: IS_MAC ? "Start Hidden" : "Start In Tray",
        type: "checkbox",
        checked: settings.get("startInTrayEnabled"),
        enabled: trayEnabled,
        click: (item: MenuItem): void => {
          settings.set("startInTrayEnabled", item.checked);
        },
      },
      {
        // Electron's skipTaskbar / setSkipTaskbar only takes effect on Windows.
        visible: IS_WINDOWS,
        id: "hideFromTaskbarMenuItem",
        label: "Hide from Taskbar",
        type: "checkbox",
        checked: settings.get("hideFromTaskbarEnabled"),
        enabled: trayEnabled,
        click: (item: MenuItem): void => {
          settings.set("hideFromTaskbarEnabled", item.checked);
        },
      },
      {
        id: "monochromeIconEnabledMenuItem",
        label: "Use Monochrome Tray Icon",
        type: "checkbox",
        checked: settings.get("monochromeIconEnabled"),
        enabled: trayEnabled,
        click: (item: MenuItem): void => {
          settings.set("monochromeIconEnabled", item.checked);
        },
      },
      {
        id: "showIconsInRecentConversationTrayEnabledMenuItem",
        label: "Show Icons in Tray Menu",
        type: "checkbox",
        checked: settings.get("showIconsInRecentConversationTrayEnabled"),
        enabled: trayEnabled,
        click: (item: MenuItem): void => {
          settings.set(
            "showIconsInRecentConversationTrayEnabled",
            item.checked
          );
        },
      },
      {
        id: "trayIconRedDotEnabledMenuItem",
        label: "Show Red Dot for Unread Messages",
        type: "checkbox",
        checked: settings.get("trayIconRedDotEnabled"),
        enabled: trayEnabled,
        click: (item: MenuItem): void => {
          settings.set("trayIconRedDotEnabled", item.checked);
        },
      },
      separator,
      {
        id: "hideNotificationContentMenuItem",
        label: "Hide Notification Content",
        type: "checkbox",
        checked: settings.get("hideNotificationContentEnabled"),
        click: (item: MenuItem): void => {
          settings.set("hideNotificationContentEnabled", item.checked);
        },
      },
      {
        id: "taskbarFlashEnabledMenuItem",
        label: "Taskbar Flash on New Message",
        type: "checkbox",
        checked: settings.get("taskbarFlashEnabled"),
        click: (item: MenuItem): void => {
          settings.set("taskbarFlashEnabled", item.checked);
        },
      },
      {
        id: "spellCheckEnabledMenuItem",
        label: "Enable Spell Checking",
        type: "checkbox",
        checked: settings.get("spellCheckEnabled"),
        click: (item: MenuItem): void => {
          settings.set("spellCheckEnabled", item.checked);
        },
      },
      separator,
      {
        label: "Custom Stylesheet",
        submenu: [
          {
            id: "customCssEnabledMenuItem",
            label: "Enable Custom Stylesheet",
            type: "checkbox",
            checked: settings.get("customCssEnabled"),
            click: (item: MenuItem): void => {
              settings.set("customCssEnabled", item.checked);
            },
          },
          separator,
          {
            id: "openCustomCssMenuItem",
            label: "Open Stylesheet",
            click: (): void => {
              void openCustomCssFile();
            },
          },
          {
            id: "reloadCustomCssMenuItem",
            label: "Reload Stylesheet",
            enabled: settings.get("customCssEnabled"),
            click: (): void => {
              void reloadCustomCss();
            },
          },
        ],
      },
      ...(IS_FLATPAK
        ? []
        : [
            separator,
            {
              id: "checkForUpdateOnLaunchEnabledMenuItem",
              label: "Check for Update on Launch",
              type: "checkbox" as const,
              checked: settings.get("checkForUpdateOnLaunchEnabled"),
              click: (item: MenuItem): void => {
                settings.set("checkForUpdateOnLaunchEnabled", item.checked);
              },
            },
          ]),
    ],
  };
}
