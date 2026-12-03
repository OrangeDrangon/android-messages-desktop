import { app, MenuItemConstructorOptions } from "electron";
import { IS_MAC } from "../helpers/constants";
import { getMainWindow } from "../helpers/getMainWindow";
import { showMacDock } from "../helpers/macDock";
import { separator } from "./items/separator";

export const trayMenuTemplate: MenuItemConstructorOptions[] = [
  {
    label: "Show/Hide Android Messages",
    click: (): void => {
      const mainWindow = getMainWindow();
      if (mainWindow != null && !mainWindow.isDestroyed()) {
        if (mainWindow.isVisible()) {
          if (IS_MAC) {
            app.hide();
          } else {
            mainWindow.hide();
          }
        } else {
          showMacDock();
          mainWindow.show();
          mainWindow.focus();
        }
      }
    },
  },
  separator,
  {
    label: "Quit Android Messages",
    click: (): void => {
      app.quit();
    },
  },
];
