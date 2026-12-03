import { app, MenuItemConstructorOptions } from "electron";
import { aboutMenuItem } from "./items/about";
import { separator } from "./items/separator";
import { checkForUpdatesMenuItem } from "./items/updates";
import { createSettingsMenu } from "./settingsMenu";

// This is the "Application" menu, which is only used on macOS
export function createAppMenuTemplate(): MenuItemConstructorOptions {
  return {
    label: "Android Messages",
    submenu: [
      aboutMenuItem,
      checkForUpdatesMenuItem,
      separator,
      {
        role: "close",
      },
      createSettingsMenu(),
      separator,
      {
        label: "Hide Android Messages Desktop",
        accelerator: "Command+H",
        click: (): void => app.hide(),
      },
      separator,
      {
        label: "Quit",
        accelerator: "Command+Q",
        click: (): void => app.quit(),
      },
    ],
  };
}
