import { MenuItemConstructorOptions } from "electron";
import { IS_MAC } from "../helpers/constants";
import { createAppMenuTemplate } from "./appMenu";
import { editMenuTemplate } from "./editMenu";
import { fileMenuTemplate } from "./fileMenu";
import { createSettingsMenu } from "./settingsMenu";
import { viewMenuTemplate } from "./viewMenu";
import { windowMenuTemplate } from "./windowMenu";

export function createBaseMenuTemplate(): MenuItemConstructorOptions[] {
  const baseMenuTemplate: MenuItemConstructorOptions[] = [
    editMenuTemplate,
    viewMenuTemplate,
    windowMenuTemplate,
  ];

  if (IS_MAC) {
    baseMenuTemplate.unshift(createAppMenuTemplate());
  } else {
    baseMenuTemplate.unshift(fileMenuTemplate);
    baseMenuTemplate.push(createSettingsMenu());
  }

  return baseMenuTemplate;
}
