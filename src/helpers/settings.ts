import { BehaviorSubject, skip } from "rxjs";
import jetpack from "fs-jetpack";
import { SETTINGS_FILE } from "./constants";

// base types in json
type primative = null | boolean | number | string;
// expression of json arrays
type jsonArr = validJson[];
// recursive interface with all valid expressions of json inside of an object
interface json {
  [key: string]: json | primative | jsonArr;
}

// a complete expression of json including root arrays, primatives, and objects
type validJson = primative | jsonArr | json;

export type Setting<T extends validJson> = BehaviorSubject<T>;

export interface JsonSettings {
  trayEnabled: boolean;
  hideNotificationContentEnabled: boolean;
  startInTrayEnabled: boolean;
  autoHideMenuEnabled: boolean;
  seenMinimizeToTrayWarning: boolean;
  savedWindowSize: WindowSize;
  savedWindowPosition: WindowPosition | null;
  checkForUpdateOnLaunchEnabled: boolean;
  monochromeIconEnabled: boolean;
  showIconsInRecentConversationTrayEnabled: boolean;
  taskbarFlashEnabled: boolean;
  trayIconRedDotEnabled: boolean;
  spellCheckEnabled: boolean;
}

// wraps json settings in the setting type for export
export type Settings = {
  [P in keyof JsonSettings]: Setting<JsonSettings[P]>;
};

type WindowSize = {
  width: number;
  height: number;
};

type WindowPosition = {
  x: number;
  y: number;
};

// default settings for the app
const defaultSettings: JsonSettings = {
  trayEnabled: false,
  hideNotificationContentEnabled: false,
  startInTrayEnabled: false,
  autoHideMenuEnabled: false,
  seenMinimizeToTrayWarning: false,
  savedWindowSize: { width: 1100, height: 800 },
  savedWindowPosition: null,
  checkForUpdateOnLaunchEnabled: true,
  monochromeIconEnabled: true,
  showIconsInRecentConversationTrayEnabled: true,
  taskbarFlashEnabled: true,
  trayIconRedDotEnabled: true,
  spellCheckEnabled: true,
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function parseWindowSize(value: unknown): WindowSize | undefined {
  if (
    isPlainObject(value) &&
    typeof value.width === "number" &&
    Number.isFinite(value.width) &&
    value.width > 0 &&
    typeof value.height === "number" &&
    Number.isFinite(value.height) &&
    value.height > 0
  ) {
    return { width: value.width, height: value.height };
  }
  return undefined;
}

function parseWindowPosition(
  value: unknown
): WindowPosition | null | undefined {
  if (value === null) {
    return null;
  }
  if (
    isPlainObject(value) &&
    typeof value.x === "number" &&
    Number.isFinite(value.x) &&
    typeof value.y === "number" &&
    Number.isFinite(value.y)
  ) {
    return { x: value.x, y: value.y };
  }
  return undefined;
}

type SettingValidators = {
  [K in keyof JsonSettings]: (value: unknown) => JsonSettings[K] | undefined;
};

const settingValidators: SettingValidators = {
  trayEnabled: parseBoolean,
  hideNotificationContentEnabled: parseBoolean,
  startInTrayEnabled: parseBoolean,
  autoHideMenuEnabled: parseBoolean,
  seenMinimizeToTrayWarning: parseBoolean,
  savedWindowSize: parseWindowSize,
  savedWindowPosition: parseWindowPosition,
  checkForUpdateOnLaunchEnabled: parseBoolean,
  monochromeIconEnabled: parseBoolean,
  showIconsInRecentConversationTrayEnabled: parseBoolean,
  taskbarFlashEnabled: parseBoolean,
  trayIconRedDotEnabled: parseBoolean,
  spellCheckEnabled: parseBoolean,
};

export const settings: Settings = {
  trayEnabled: new BehaviorSubject<boolean>(defaultSettings.trayEnabled),
  hideNotificationContentEnabled: new BehaviorSubject<boolean>(
    defaultSettings.hideNotificationContentEnabled
  ),
  startInTrayEnabled: new BehaviorSubject<boolean>(
    defaultSettings.startInTrayEnabled
  ),
  autoHideMenuEnabled: new BehaviorSubject<boolean>(
    defaultSettings.autoHideMenuEnabled
  ),
  seenMinimizeToTrayWarning: new BehaviorSubject<boolean>(
    defaultSettings.seenMinimizeToTrayWarning
  ),
  savedWindowSize: new BehaviorSubject<WindowSize>({
    ...defaultSettings.savedWindowSize,
  }),
  savedWindowPosition: new BehaviorSubject<WindowPosition | null>(
    defaultSettings.savedWindowPosition
  ),
  checkForUpdateOnLaunchEnabled: new BehaviorSubject<boolean>(
    defaultSettings.checkForUpdateOnLaunchEnabled
  ),
  monochromeIconEnabled: new BehaviorSubject<boolean>(
    defaultSettings.monochromeIconEnabled
  ),
  showIconsInRecentConversationTrayEnabled: new BehaviorSubject<boolean>(
    defaultSettings.showIconsInRecentConversationTrayEnabled
  ),
  taskbarFlashEnabled: new BehaviorSubject<boolean>(
    defaultSettings.taskbarFlashEnabled
  ),
  trayIconRedDotEnabled: new BehaviorSubject<boolean>(
    defaultSettings.trayIconRedDotEnabled
  ),
  spellCheckEnabled: new BehaviorSubject<boolean>(
    defaultSettings.spellCheckEnabled
  ),
};

let settingsFlushEnabled = false;
let settingsInitialized = false;

export const setSettingsFlushEnabled = (val: boolean) => {
  settingsFlushEnabled = val;
};

function serializeSettings(): JsonSettings {
  return {
    trayEnabled: settings.trayEnabled.value,
    hideNotificationContentEnabled:
      settings.hideNotificationContentEnabled.value,
    startInTrayEnabled: settings.startInTrayEnabled.value,
    autoHideMenuEnabled: settings.autoHideMenuEnabled.value,
    seenMinimizeToTrayWarning: settings.seenMinimizeToTrayWarning.value,
    savedWindowSize: settings.savedWindowSize.value,
    savedWindowPosition: settings.savedWindowPosition.value,
    checkForUpdateOnLaunchEnabled: settings.checkForUpdateOnLaunchEnabled.value,
    monochromeIconEnabled: settings.monochromeIconEnabled.value,
    showIconsInRecentConversationTrayEnabled:
      settings.showIconsInRecentConversationTrayEnabled.value,
    taskbarFlashEnabled: settings.taskbarFlashEnabled.value,
    trayIconRedDotEnabled: settings.trayIconRedDotEnabled.value,
    spellCheckEnabled: settings.spellCheckEnabled.value,
  };
}

function writeSettingsFile(data: JsonSettings): void {
  try {
    jetpack.write(SETTINGS_FILE(), data, { atomic: true });
  } catch (err) {
    console.error("Failed to write settings file:", err);
  }
}

function applySetting<K extends keyof JsonSettings>(
  key: K,
  raw: Record<string, unknown>
): void {
  if (!Object.prototype.hasOwnProperty.call(raw, key)) {
    return;
  }
  const validated = settingValidators[key](raw[key]);
  if (validated !== undefined) {
    settings[key].next(validated);
  } else {
    console.warn(
      `Invalid value for setting "${key}" in settings file, using default.`
    );
  }
}

export function initSettings(): void {
  if (settingsInitialized) {
    return;
  }
  settingsInitialized = true;
  settingsFlushEnabled = false;

  const settingsFile = SETTINGS_FILE();
  let raw: unknown;
  let readFailed = false;

  try {
    raw = jetpack.read(settingsFile, "json");
  } catch (err) {
    readFailed = true;
    console.warn(
      `Failed to read settings file (${settingsFile}), using defaults:`,
      err
    );
  }

  if (!readFailed) {
    if (raw === undefined) {
      writeSettingsFile(serializeSettings());
    } else if (isPlainObject(raw)) {
      for (const key of Object.keys(defaultSettings) as Array<
        keyof JsonSettings
      >) {
        applySetting(key, raw);
      }
    } else {
      console.warn(
        `Settings file (${settingsFile}) does not contain a JSON object, using defaults.`
      );
    }
  }

  settingsFlushEnabled = true;
}

// Subscribe to setting updates after the initial value so startup does not flush.
for (const key of Object.keys(settings) as Array<keyof Settings>) {
  (settings[key] as BehaviorSubject<unknown>).pipe(skip(1)).subscribe(() => {
    if (settingsFlushEnabled) {
      writeSettingsFile(serializeSettings());
    }
  });
}
