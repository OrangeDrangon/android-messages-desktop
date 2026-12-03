import { MenuItemConstructorOptions } from "electron";
import { IS_MAC } from "../helpers/constants";
import { createAppMenuTemplate } from "./appMenu";
import { editMenuTemplate } from "./editMenu";
import { fileMenuTemplate } from "./fileMenu";
import { createSettingsMenu } from "./settingsMenu";
import { viewMenuTemplate } from "./viewMenu";
import { windowMenuTemplate } from "./windowMenu";

export function createBaseMenuTemplate(): MenuItemConstructorOptions[] {
  const menus: MenuItemConstructorOptions[] = [
    editMenuTemplate,
    viewMenuTemplate,
    windowMenuTemplate,
  ];

  if (IS_MAC) {
    menus.unshift(createAppMenuTemplate());
  } else {
    menus.unshift(fileMenuTemplate);
    menus.push(createSettingsMenu());
  }

  return menus;
}
