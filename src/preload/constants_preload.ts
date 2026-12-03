// Can't use constants.ts in bridge.ts because of context isolation

export const IS_MAC = window.navigator.userAgent.indexOf("Macintosh") > -1;

// Max characters of a conversation snippet shown in the tray before it is
// truncated with an ellipsis.
export const RECENT_CONVERSATION_SNIPPET_LENGTH = 30;

export {
  INITIAL_ICON_IMAGE,
  RECENT_CONVERSATION_TRAY_COUNT,
} from "../helpers/constants_shared";
