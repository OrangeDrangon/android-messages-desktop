import { MenuItemConstructorOptions } from "electron";
import { checkForUpdate } from "../../helpers/autoUpdate";
import { IS_DEV, IS_FLATPAK } from "../../helpers/constants";

export const checkForUpdatesMenuItem: MenuItemConstructorOptions = {
  label: "Check for Updates…",
  click: () => {
    if (!IS_DEV && !IS_FLATPAK) {
      checkForUpdate(true);
    }
  },
};
