import {
  ContextMenuParams,
  Event as ElectronEvent,
  Menu,
  MenuItemConstructorOptions,
  WebContents,
} from "electron";
import { getMainWindow } from "../helpers/getMainWindow";
import { separator } from "./items/separator";

const standardMenuTemplate: MenuItemConstructorOptions[] = [
  {
    label: "Copy",
    role: "copy",
  },
  separator,
  {
    label: "Select All",
    role: "selectAll",
  },
];

const textMenuTemplate: MenuItemConstructorOptions[] = [
  {
    label: "Undo",
    role: "undo",
  },
  {
    label: "Redo",
    role: "redo",
  },
  separator,
  {
    label: "Cut",
    role: "cut",
  },
  {
    label: "Copy",
    role: "copy",
  },
  {
    label: "Paste",
    role: "paste",
  },
  separator,
  {
    label: "Select All",
    role: "selectAll",
  },
];

const getActiveWebContents = (): WebContents | null => {
  const mainWindow = getMainWindow();
  if (!mainWindow || mainWindow.isDestroyed()) {
    return null;
  }

  const { webContents } = mainWindow;
  return webContents.isDestroyed() ? null : webContents;
};

const buildImageMenuTemplate = (
  params: ContextMenuParams
): MenuItemConstructorOptions[] => {
  const template: MenuItemConstructorOptions[] = [
    {
      label: "Copy Image",
      click: () => {
        getActiveWebContents()?.copyImageAt(params.x, params.y);
      },
    },
  ];

  if (params.selectionText.trim().length > 0) {
    template.push({
      label: "Copy",
      role: "copy",
    });
  }

  template.push(separator, {
    label: "Select All",
    role: "selectAll",
  });

  return template;
};

export const popupContextMenu = (
  _event: ElectronEvent,
  params: ContextMenuParams
): void => {
  let menu: Menu;
  if (params.mediaType === "none" && params.isEditable) {
    const textMenuTemplateCopy = [...textMenuTemplate];
    if (params.misspelledWord) {
      textMenuTemplateCopy.unshift(
        separator,
        {
          label: "Add to Dictionary",
          click: () => {
            getActiveWebContents()?.session.addWordToSpellCheckerDictionary(
              params.misspelledWord
            );
          },
        },
        separator
      );
      for (const suggestion of [...params.dictionarySuggestions].reverse()) {
        textMenuTemplateCopy.unshift({
          label: suggestion,
          click: () => {
            getActiveWebContents()?.replaceMisspelling(suggestion);
          },
        });
      }
    }
    menu = Menu.buildFromTemplate(textMenuTemplateCopy);
  } else if (params.mediaType === "image") {
    menu = Menu.buildFromTemplate(buildImageMenuTemplate(params));
  } else {
    menu = Menu.buildFromTemplate(standardMenuTemplate);
  }

  menu.popup();
};
