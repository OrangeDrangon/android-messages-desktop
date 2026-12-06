import fs from "node:fs";
import path from "node:path";
import { SETTINGS_FILE } from "./constants";

export interface WindowSize {
  width: number;
  height: number;
}

export interface WindowPosition {
  x: number;
  y: number;
}

export interface JsonSettings {
  trayEnabled: boolean;
  hideNotificationContentEnabled: boolean;
  startInTrayEnabled: boolean;
  hideFromTaskbarEnabled: boolean;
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
  customCssEnabled: boolean;
}

export type SettingKey = keyof JsonSettings;
export type SettingChangeListener<K extends SettingKey> = (
  value: JsonSettings[K]
) => void;

const WRITE_DEBOUNCE_MS = 200;

const defaultSettings: JsonSettings = {
  trayEnabled: false,
  hideNotificationContentEnabled: false,
  startInTrayEnabled: false,
  hideFromTaskbarEnabled: false,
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
  customCssEnabled: false,
};

function cloneDefaults(): JsonSettings {
  return {
    ...defaultSettings,
    savedWindowSize: { ...defaultSettings.savedWindowSize },
    savedWindowPosition: null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function validateBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function validateWindowSize(value: unknown, fallback: WindowSize): WindowSize {
  if (
    isRecord(value) &&
    isFiniteNumber(value.width) &&
    value.width > 0 &&
    isFiniteNumber(value.height) &&
    value.height > 0
  ) {
    return { width: value.width, height: value.height };
  }
  return { ...fallback };
}

function validateWindowPosition(
  value: unknown,
  fallback: WindowPosition | null
): WindowPosition | null {
  if (value === null) {
    return null;
  }
  if (isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y)) {
    return { x: value.x, y: value.y };
  }
  return fallback ? { ...fallback } : null;
}

function validateSettings(raw: unknown): JsonSettings {
  if (!isRecord(raw)) {
    return cloneDefaults();
  }

  return {
    trayEnabled: validateBoolean(raw.trayEnabled, defaultSettings.trayEnabled),
    hideNotificationContentEnabled: validateBoolean(
      raw.hideNotificationContentEnabled,
      defaultSettings.hideNotificationContentEnabled
    ),
    startInTrayEnabled: validateBoolean(
      raw.startInTrayEnabled,
      defaultSettings.startInTrayEnabled
    ),
    hideFromTaskbarEnabled: validateBoolean(
      raw.hideFromTaskbarEnabled,
      defaultSettings.hideFromTaskbarEnabled
    ),
    autoHideMenuEnabled: validateBoolean(
      raw.autoHideMenuEnabled,
      defaultSettings.autoHideMenuEnabled
    ),
    seenMinimizeToTrayWarning: validateBoolean(
      raw.seenMinimizeToTrayWarning,
      defaultSettings.seenMinimizeToTrayWarning
    ),
    savedWindowSize: validateWindowSize(
      raw.savedWindowSize,
      defaultSettings.savedWindowSize
    ),
    savedWindowPosition: validateWindowPosition(
      raw.savedWindowPosition,
      defaultSettings.savedWindowPosition
    ),
    checkForUpdateOnLaunchEnabled: validateBoolean(
      raw.checkForUpdateOnLaunchEnabled,
      defaultSettings.checkForUpdateOnLaunchEnabled
    ),
    monochromeIconEnabled: validateBoolean(
      raw.monochromeIconEnabled,
      defaultSettings.monochromeIconEnabled
    ),
    showIconsInRecentConversationTrayEnabled: validateBoolean(
      raw.showIconsInRecentConversationTrayEnabled,
      defaultSettings.showIconsInRecentConversationTrayEnabled
    ),
    taskbarFlashEnabled: validateBoolean(
      raw.taskbarFlashEnabled,
      defaultSettings.taskbarFlashEnabled
    ),
    trayIconRedDotEnabled: validateBoolean(
      raw.trayIconRedDotEnabled,
      defaultSettings.trayIconRedDotEnabled
    ),
    spellCheckEnabled: validateBoolean(
      raw.spellCheckEnabled,
      defaultSettings.spellCheckEnabled
    ),
    customCssEnabled: validateBoolean(
      raw.customCssEnabled,
      defaultSettings.customCssEnabled
    ),
  };
}

function cloneValue<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    return { ...value };
  }
  return value;
}

function valuesEqual<K extends SettingKey>(
  a: JsonSettings[K],
  b: JsonSettings[K]
): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (isRecord(a) && isRecord(b)) {
    const aEntries = Object.entries(a);
    if (aEntries.length !== Object.keys(b).length) {
      return false;
    }
    return aEntries.every(([k, v]) => Object.is(v, b[k]));
  }
  return false;
}

export class SettingsStore {
  private data: JsonSettings = cloneDefaults();
  private initialized = false;
  private dirty = false;
  private writeTimer: ReturnType<typeof setTimeout> | null = null;
  private tmpCounter = 0;
  private readonly listeners = new Map<
    SettingKey,
    Set<(value: unknown) => void>
  >();

  public init(): void {
    if (this.initialized) {
      return;
    }

    const filePath = SETTINGS_FILE();
    let fileMissing = false;

    try {
      const rawContent = fs.readFileSync(filePath, "utf8");
      const parsed: unknown = JSON.parse(rawContent);
      this.data = validateSettings(parsed);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (code === "ENOENT") {
        fileMissing = true;
        this.data = cloneDefaults();
      } else {
        console.error("Failed to read or parse settings file:", err);
        this.data = cloneDefaults();
      }
    }

    this.initialized = true;
    this.dirty = false;

    if (fileMissing) {
      this.dirty = true;
      this.writeToDisk();
    }
  }

  public get<K extends SettingKey>(key: K): JsonSettings[K] {
    this.assertInitialized();
    return cloneValue(this.data[key]);
  }

  public set<K extends SettingKey>(key: K, value: JsonSettings[K]): void {
    this.assertInitialized();

    if (valuesEqual(this.data[key], value)) {
      return;
    }

    const stored = cloneValue(value);
    this.data[key] = stored;
    this.dirty = true;
    this.scheduleWrite();

    const keyListeners = this.listeners.get(key);
    if (keyListeners) {
      for (const listener of Array.from(keyListeners)) {
        listener(cloneValue(stored));
      }
    }
  }

  public onChange<K extends SettingKey>(
    key: K,
    listener: SettingChangeListener<K>
  ): () => void {
    let keyListeners = this.listeners.get(key);
    if (!keyListeners) {
      keyListeners = new Set();
      this.listeners.set(key, keyListeners);
    }

    const wrapped = listener as (value: unknown) => void;
    keyListeners.add(wrapped);

    return () => {
      keyListeners?.delete(wrapped);
      if (
        keyListeners?.size === 0 &&
        this.listeners.get(key) === keyListeners
      ) {
        this.listeners.delete(key);
      }
    };
  }

  public flush(): void {
    if (this.writeTimer !== null) {
      clearTimeout(this.writeTimer);
      this.writeTimer = null;
    }

    if (!this.initialized || !this.dirty) {
      return;
    }

    this.writeToDisk();
  }

  private assertInitialized(): void {
    if (!this.initialized) {
      throw new Error(
        "SettingsStore accessed before initSettings() was called"
      );
    }
  }

  private scheduleWrite(): void {
    if (this.writeTimer !== null) {
      clearTimeout(this.writeTimer);
    }
    this.writeTimer = setTimeout(() => {
      this.writeTimer = null;
      this.flush();
    }, WRITE_DEBOUNCE_MS);
  }

  private writeToDisk(): void {
    const filePath = SETTINGS_FILE();
    const dir = path.dirname(filePath);
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${++this.tmpCounter}.tmp`;

    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(tmpPath, JSON.stringify(this.data, null, 2), "utf8");
      fs.renameSync(tmpPath, filePath);
      this.dirty = false;
    } catch (err) {
      console.error("Failed to write settings file:", err);
      try {
        if (fs.existsSync(tmpPath)) {
          fs.unlinkSync(tmpPath);
        }
      } catch {
        // Ignore temp file cleanup errors
      }
    }
  }
}

export const settings = new SettingsStore();

export function initSettings(): void {
  settings.init();
}

export function flushSettings(): void {
  settings.flush();
}
