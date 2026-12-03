import { app, MenuItemConstructorOptions } from "electron";
import path from "path";
import { IS_LINUX, RESOURCES_PATH } from "../../helpers/constants";

const productName = "Android Messages Desktop";
const copyright = "Copyright (c) 2020 Kyle Rosenberg";
const website = "https://github.com/OrangeDrangon/android-messages-desktop";

export const aboutMenuItem: MenuItemConstructorOptions = {
  label: `About ${productName}`,
  click: (): void => {
    const details = [
      "Messages for web, as a desktop app.",
      "Not affiliated with Google in any way.",
      "Android is a trademark of Google LLC.",
      `${productName} is released under the MIT License.`,
      `Locale: ${app.getLocale()}`,
    ].join("\n");

    app.setAboutPanelOptions({
      applicationName: productName,
      applicationVersion: app.getVersion(),
      copyright: IS_LINUX ? `${copyright}\n\n${details}` : copyright,
      credits: `${details}\n${website}`,
      website,
      iconPath: path.resolve(RESOURCES_PATH, "icons", "512x512.png"),
    });
    app.showAboutPanel();
  },
};
