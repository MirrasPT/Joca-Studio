import type {
  ClientSettings,
  ClientSettingsPatch,
  JocaPersonSettings,
  ServerSettings,
  ServerSettingsPatch,
} from "@t3tools/contracts";

/** The last segment of the group's route, `/settings/<id>`. */
export type JocaSettingsGroupId =
  | "general"
  | "assistants"
  | "chats"
  | "voice"
  | "intelligence"
  | "vault"
  | "integrations-skills"
  | "machines"
  | "notifications"
  | "advanced";

export type JocaSettingsScope =
  | "person"
  | "device"
  | "machine"
  | "project"
  | "thread"
  | "assistant";

/** Both languages, since search looks in the two at once. */
export interface JocaSettingsText {
  readonly en: string;
  readonly pt: string;
}

export interface JocaSettingsAccess {
  readonly client: ClientSettings;
  /** `null` while the machine is not connected. */
  readonly server: ServerSettings | null;
  /** What follows the person between machines. Known with nothing connected too. */
  readonly person: JocaPersonSettings;
  readonly updateClient: (patch: ClientSettingsPatch) => Promise<void>;
  readonly updateServer: (patch: ServerSettingsPatch) => Promise<void>;
  /** Saved here at once; machines that are off take it when they connect. */
  readonly updatePerson: (patch: Partial<JocaPersonSettings>) => Promise<void>;
}

interface JocaSettingsEntry {
  readonly key: string;
  /** The anchor in `/settings/<group>#<targetId>`. */
  readonly targetId: string;
  readonly title: JocaSettingsText;
  /** Other words that find it. */
  readonly terms: ReadonlyArray<string>;
  readonly scope: JocaSettingsScope;
  readonly availability: (access: JocaSettingsAccess) => "available" | "needs-setup" | "hidden";
}

export interface JocaSettingsValue<Value = unknown> extends JocaSettingsEntry {
  readonly kind: "value";
  readonly defaultValue: Value;
  /**
   * What "Restore defaults" of the whole group does with it. `on-its-own` is for any choice whose
   * change can delete something of the person's, or start keeping it again: it only changes in its own
   * row, which says first what goes. Every option answers this, so a new one cannot slip through.
   */
  readonly restore: "with-group" | "on-its-own";
  readonly read: (access: JocaSettingsAccess) => Value;
  // Methods, so a list can hold options of different value types.
  write(access: JocaSettingsAccess, value: Value): Promise<void>;
  reset(access: JocaSettingsAccess): Promise<void>;
}

export interface JocaSettingsLink extends JocaSettingsEntry {
  /** An action or a reading: nothing to restore. */
  readonly kind: "action" | "data";
}

export type JocaSettingsOption = JocaSettingsValue | JocaSettingsLink;

export interface JocaSettingsSection {
  readonly id: string;
  readonly groupId: JocaSettingsGroupId;
  readonly order: number;
  readonly title: JocaSettingsText;
  readonly help: JocaSettingsText;
  readonly options: ReadonlyArray<JocaSettingsOption>;
}
