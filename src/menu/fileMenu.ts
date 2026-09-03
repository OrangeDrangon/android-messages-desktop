import { app, MenuItemConstructorOptions } from "electron";
import { IS_FLATPAK } from "../helpers/constants";
import { checkForUpdatesMenuItem } from "./items/updates";
import { separator } from "./items/separator";

const submenu: MenuItemConstructorOptions[] = [];

if (!IS_FLATPAK) {
  submenu.push(checkForUpdatesMenuItem, separator);
}

submenu.push({
  label: "Quit Android Messages",
  click: (): void => app.quit(),
});

export const fileMenuTemplate: MenuItemConstructorOptions = {
  label: "&File",
  submenu,
};
