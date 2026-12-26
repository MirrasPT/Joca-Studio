export const channels = {
  stop: "joca:control-stop",
  resume: "joca:control-resume",
  state: "joca:control-state",
  shortcutChanged: "joca:control-shortcut-changed",
  voice: "joca:control-voice",
  /** Electron → the page: «Talk» was pressed in the small window, with the chat to talk to. */
  talk: "joca:control-talk",
} as const;
