import type { ClientSettings, ClientSettingsPatch, KeybindingShortcut } from "@t3tools/contracts";
import { encodeSpeechWav } from "@t3tools/shared/speech";
import { useGT } from "gt-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { SettingsRow, SettingsSection } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { toastManager } from "../../components/ui/toast";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { formatShortcutLabel } from "../../keybindings";
import { ensureLocalApi } from "../../localApi";
import { EscolherAtalho } from "../atalhos/EscolherAtalho";
import { ponteDosAtalhos } from "../atalhos/ponte";
import type { JocaSettingsRenderer } from "../definicoes/tipos";
import { readRegistration, watchRegistration } from "./arranque";
import { historyMachine, repeatCleanup } from "./fila";
import {
  changeEntry,
  countLost,
  type Entry,
  onlyCopy,
  readHistory,
  readSound,
  removeAll,
  removeEntry,
  removeSounds,
  subscribeHistory,
} from "./historico";
import { desktop } from "./ponte";

function useSave() {
  const gt = useGT();
  return (patch: ClientSettingsPatch) =>
    void updateClientSettings(patch).catch(() =>
      toastManager.add({ type: "error", title: gt`Could not save dictation settings.` }),
    );
}

/** Says what the change deletes before it happens. A history it cannot read is left as it was. */
function useSaveAfterWarning() {
  const gt = useGT();
  const save = useSave();
  return async (
    patch: Partial<Pick<ClientSettings, "jocaVoiceHistoryDays" | "jocaVoiceHistoryLimitMb">>,
  ) => {
    const days = patch.jocaVoiceHistoryDays;
    const limitMb = patch.jocaVoiceHistoryLimitMb;
    try {
      const { dictations, recordings } = await countLost({
        ...(days === undefined ? {} : { days }),
        ...(limitMb === undefined ? {} : { limitMb }),
      });
      const lines = [
        dictations === 1 ? gt`1 dictation will be deleted.` : null,
        dictations > 1 ? gt`${{ count: dictations }} dictations will be deleted.` : null,
        recordings === 1 ? gt`The audio of 1 dictation will be deleted. Its text stays.` : null,
        recordings > 1
          ? gt`The audio of ${{ count: recordings }} dictations will be deleted. The text stays.`
          : null,
        days === 0 ? gt`New dictations stop being kept.` : null,
      ].filter((line) => line !== null);
      if (
        lines.length > 0 &&
        !(await ensureLocalApi().dialogs.confirm([...lines, gt`Change it anyway?`].join("\n")))
      ) {
        return;
      }
      save(patch);
    } catch {
      toastManager.add({
        type: "error",
        title: gt`Could not check what would be deleted, so nothing changed.`,
      });
    }
  };
}

function Shortcut() {
  const gt = useGT();
  const save = useSave();
  const shortcut = useClientSettings((s) => s.jocaGlobalVoiceShortcut);
  const state = useSyncExternalStore(watchRegistration, readRegistration);
  const [pastes, setPastes] = useState(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only the desktop shell knows whether its helper is installed
  useEffect(() => {
    void desktop()
      ?.vozFora.pastes()
      .then(setPastes, () => undefined);
  }, []);
  const choose = async (key: KeybindingShortcut) => {
    const result = await ponteDosAtalhos()?.set({ command: "joca.voice.global", shortcut: key });
    if (result?.registered) save({ jocaGlobalVoiceShortcut: key });
    else toastManager.add({ type: "error", title: gt`That shortcut is unavailable.` });
  };
  return (
    <SettingsRow
      id="voice-global"
      devicePreference
      title={gt`Global dictation shortcut`}
      description={gt`Hold to talk or tap twice to start and stop. Esc cancels. Only on this computer.`}
      control={
        <EscolherAtalho
          command="joca.voice.global"
          label={gt`Global dictation shortcut`}
          value={shortcut}
          onChange={(value) => save({ jocaGlobalVoiceShortcut: value })}
        />
      }
    >
      {pastes ? null : (
        <p
          role="alert"
          className="text-sm"
        >{gt`Dictation only copies: this installation is missing the part that pastes. Reinstall the app.`}</p>
      )}
      {shortcut && state && !state.registered ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          {state.reason === "busy"
            ? gt`Another program already uses this shortcut.`
            : gt`That shortcut is unavailable.`}
          {state.suggestions.map((key) => (
            <Button
              key={formatShortcutLabel(key)}
              size="xs"
              variant="outline"
              onClick={() => void choose(key)}
            >
              {formatShortcutLabel(key)}
            </Button>
          ))}
        </div>
      ) : null}
    </SettingsRow>
  );
}

function Pictures() {
  const gt = useGT();
  const save = useSave();
  const s = useClientSettings();
  const names: Record<ClientSettings["jocaVoiceScreenshots"], string> = {
    ask: gt`Choose before capturing`,
    none: gt`No screenshots`,
    one: gt`One screenshot`,
    interval: gt`At regular intervals`,
    change: gt`When the screen changes (recommended)`,
  };
  const mode = s.jocaVoiceScreenshots;
  return (
    <>
      <SettingsRow
        id="voice-pictures"
        devicePreference
        title={gt`Window screenshots for cleanup`}
        description={gt`Only with cleanup enabled. Images go to the selected cleanup service and are discarded afterwards. Password fields are skipped.`}
        control={
          <Select
            value={mode}
            onValueChange={(value) => {
              if (value === "none" || value === "one" || value === "interval" || value === "change")
                save({ jocaVoiceScreenshots: value });
            }}
          >
            <SelectTrigger aria-label={gt`Window screenshots for cleanup`} size="sm">
              <SelectValue>{names[mode]}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {(["none", "one", "interval", "change"] as const).map((key) => (
                <SelectItem value={key} key={key}>
                  {names[key]}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      {mode === "interval" ? (
        <SettingsRow
          devicePreference
          title={gt`Seconds between screenshots`}
          control={
            <NumberField
              label={gt`Seconds between screenshots`}
              value={s.jocaVoiceScreenshotIntervalSec}
              max={3600}
              onSave={(value) => save({ jocaVoiceScreenshotIntervalSec: value })}
            />
          }
        />
      ) : null}
      {mode === "change" || mode === "interval" ? (
        <SettingsRow
          devicePreference
          title={gt`Maximum screenshots per recording`}
          control={
            <NumberField
              label={gt`Maximum screenshots per recording`}
              value={s.jocaVoiceScreenshotMax}
              max={24}
              onSave={(value) => save({ jocaVoiceScreenshotMax: value })}
            />
          }
        />
      ) : null}
      <SettingsRow
        devicePreference
        title={gt`Never capture these programs`}
        description={gt`Enter program names separated by commas.`}
        control={
          <Input
            key={s.jocaVoiceExcludedApps.join(",")}
            aria-label={gt`Never capture these programs`}
            defaultValue={s.jocaVoiceExcludedApps.join(", ")}
            onBlur={(event) =>
              save({
                jocaVoiceExcludedApps: event.target.value
                  .split(",")
                  .map((x) => x.trim())
                  .filter(Boolean),
              })
            }
          />
        }
      />
    </>
  );
}

function NumberField({
  value,
  label,
  max,
  onSave,
}: {
  value: number;
  label: string;
  max: number;
  onSave: (n: number) => void;
}) {
  return (
    <div className="w-24">
      <Input
        type="number"
        key={value}
        aria-label={label}
        defaultValue={value}
        min={1}
        max={max}
        onBlur={(event) => {
          const n = event.target.valueAsNumber;
          if (Number.isInteger(n) && n >= 1 && n <= max) onSave(n);
          else event.target.value = String(value);
        }}
      />
    </div>
  );
}

function Styles() {
  const gt = useGT();
  const styles = useClientSettings((s) => s.jocaVoiceStyles);
  const save = useSave();
  const [app, setApp] = useState("");
  const [style, setStyle] = useState("");
  const key = app
    .trim()
    .replace(/\.exe$/i, "")
    .toLowerCase();
  return (
    <SettingsRow
      id="voice-styles"
      devicePreference
      title={gt`Writing style by program`}
      description={gt`Only with cleanup enabled. Use the program name shown in history. The request translator stays off.`}
    >
      {Object.entries(styles).map(([name, value]) => (
        <div key={name} className="flex items-center justify-between gap-2 text-sm">
          <span className="min-w-0 wrap-anywhere" dir="auto">
            {name} · {value}
          </span>
          <Button
            variant="ghost"
            size="xs"
            onClick={() =>
              save({
                jocaVoiceStyles: Object.fromEntries(
                  Object.entries(styles).filter(([k]) => k !== name),
                ),
              })
            }
          >{gt`Remove style`}</Button>
        </div>
      ))}
      <form
        className="flex flex-col gap-2 pt-2 pb-3 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();
          if (!key || !style.trim()) return;
          save({ jocaVoiceStyles: { ...styles, [key]: style.trim() } });
          setApp("");
          setStyle("");
        }}
      >
        <Input
          aria-label={gt`Program name`}
          placeholder={gt`Program name`}
          maxLength={100}
          value={app}
          onChange={(e) => setApp(e.target.value)}
        />
        <Input
          aria-label={gt`Writing instructions`}
          placeholder={gt`Writing instructions`}
          maxLength={1000}
          value={style}
          onChange={(e) => setStyle(e.target.value)}
        />
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={!key || !style.trim()}
        >{gt`Save style`}</Button>
      </form>
    </SettingsRow>
  );
}

function HistoryItem({ entry }: { entry: Entry }) {
  const gt = useGT();
  const [sound, setSound] = useState<string>();
  const [busy, setBusy] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release the audio URL when the row leaves the list
  useEffect(
    () => () => {
      if (sound) URL.revokeObjectURL(sound);
    },
    [sound],
  );
  const act = async (operation: () => Promise<void>) => {
    setBusy(true);
    try {
      await operation();
    } catch {
      toastManager.add({
        type: "error",
        title: gt`Could not complete the action. Check voice settings.`,
      });
    }
    setBusy(false);
  };
  const play = async () => {
    const bytes = await readSound(entry.id);
    if (!bytes) throw new Error("missing");
    setSound(
      URL.createObjectURL(new Blob([encodeSpeechWav({ s16le: bytes })], { type: "audio/wav" })),
    );
  };
  return (
    <li className="space-y-2 py-3 text-sm">
      <div className="text-xs text-muted-foreground">
        {new Date(entry.time).toLocaleString(document.documentElement.lang || undefined)} ·{" "}
        {entry.app || gt`Unknown program`} ·{" "}
        {entry.outcome === "pasted"
          ? gt`Pasted`
          : entry.outcome === "copied"
            ? gt`Copied`
            : gt`Not delivered`}
      </div>
      <p
        dir="auto"
        translate={entry.text ? "no" : undefined}
        className="whitespace-pre-wrap wrap-anywhere"
      >
        {entry.text ||
          (entry.silent
            ? gt`No speech heard`
            : entry.forChat
              ? gt`The app closed during this recording.`
              : gt`No text. The recording was not transcribed.`)}
      </p>
      <div className="flex flex-wrap gap-1">
        <Button
          size="xs"
          variant="outline"
          disabled={busy || !entry.text}
          onClick={() =>
            void act(async () => {
              await navigator.clipboard.writeText(entry.text);
              if (entry.outcome === "blocked") await changeEntry(entry.id, { outcome: "copied" });
              toastManager.add({ type: "success", title: gt`Copied` });
            })
          }
        >{gt`Copy again`}</Button>
        <Button
          size="xs"
          variant="ghost"
          disabled={busy || !entry.bytes}
          onClick={() => (sound ? setSound(undefined) : void act(play))}
        >
          {sound ? gt`Close player` : gt`Listen`}
        </Button>
        {historyMachine() ? (
          <Button
            size="xs"
            variant="ghost"
            disabled={busy || (!entry.original && !entry.bytes)}
            onClick={() => void act(() => repeatCleanup(entry))}
          >
            {entry.original
              ? gt`Clean up again`
              : entry.forChat
                ? gt`Transcribe`
                : gt`Transcribe again`}
          </Button>
        ) : null}
        <Button
          size="xs"
          variant="ghost"
          disabled={busy}
          onClick={() => void act(() => removeEntry(entry.id))}
        >{gt`Delete dictation`}</Button>
      </div>
      {sound ? (
        <audio
          controls
          preload="metadata"
          className="max-w-full"
          src={sound}
          aria-label={gt`Listen`}
        />
      ) : null}
    </li>
  );
}

function Space({ entries }: { entries: ReadonlyArray<Entry> }) {
  const gt = useGT();
  const saveAfterWarning = useSaveAfterWarning();
  const limit = useClientSettings((s) => s.jocaVoiceHistoryLimitMb);
  const [busy, setBusy] = useState(false);
  const used = entries.reduce((sum, { bytes }) => sum + (bytes || 0), 0) / 1024 / 1024;
  const size = used.toLocaleString(document.documentElement.lang || undefined, {
    maximumFractionDigits: used < 10 ? 1 : 0,
  });
  const clear = async (remove: () => Promise<void>) => {
    setBusy(true);
    await remove().catch(() =>
      toastManager.add({
        type: "error",
        title: gt`Could not complete the action. Check voice settings.`,
      }),
    );
    setBusy(false);
  };
  const clearAll = async () => {
    const question = gt`Delete every dictation and recording in the history?`;
    const warning = gt`This includes the ones that have not reached you. This action cannot be undone.`;
    const confirmed = await ensureLocalApi().dialogs.confirm(`${question}\n${warning}`, {
      variant: "destructive",
    });
    if (confirmed) await clear(removeAll);
  };
  return (
    <SettingsRow
      id="voice-space"
      devicePreference
      title={gt`Space for recordings, in MB`}
      description={gt`Using ${{ size }} MB. At the limit, the oldest audio is deleted and its text stays. Recordings with no text yet are never deleted by themselves.`}
      control={
        <div className="flex flex-wrap gap-2">
          <NumberField
            label={gt`Space for recordings, in MB`}
            value={limit}
            max={1024 * 1024}
            onSave={(value) => void saveAfterWarning({ jocaVoiceHistoryLimitMb: value })}
          />
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !entries.some((entry) => entry.bytes && !onlyCopy(entry))}
            onClick={() => void clear(removeSounds)}
          >{gt`Delete audio, keep text`}</Button>
          <Button
            size="sm"
            variant="destructive-outline"
            disabled={busy || !entries.length}
            onClick={() => void clearAll()}
          >{gt`Delete everything`}</Button>
        </div>
      }
    />
  );
}

const HISTORY_PAGE = 30;
/** «reuniao» finds «Reunião». */
const searchable = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function History() {
  const gt = useGT();
  const saveAfterWarning = useSaveAfterWarning();
  const days = useClientSettings((s) => s.jocaVoiceHistoryDays);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [next, setNext] = useState(days);
  const [shown, setShown] = useState(HISTORY_PAGE);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- IndexedDB changes outside React and is read only while the list is open
  useEffect(() => {
    let revision = 0;
    const load = () => {
      revision += 1;
      const count = revision;
      void readHistory()
        .then((rows) => {
          if (count === revision) {
            setEntries(rows);
            setFailed(false);
          }
        })
        .catch(() => setFailed(true));
    };
    const off = subscribeHistory(load);
    load();
    return () => {
      revision += 1;
      off();
    };
  }, []);
  const wanted = searchable(query.trim());
  const found = entries.filter((item) => searchable(item.app + " " + item.text).includes(wanted));
  return (
    <>
      <SettingsRow
        devicePreference
        id="voice-keep"
        title={gt`Keep dictations for`}
        description={gt`Days on this computer. Zero deletes the history and stops saving. What did not reach you stays until you copy or delete it.`}
        control={
          <div className="flex flex-wrap gap-2">
            <div className="w-24">
              <Input
                type="number"
                aria-label={gt`Days to keep`}
                min={0}
                value={Number.isNaN(next) ? "" : next}
                onChange={(e) => setNext(e.target.valueAsNumber)}
              />
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={!Number.isSafeInteger(next) || next < 0 || next === days}
              onClick={() => void saveAfterWarning({ jocaVoiceHistoryDays: next })}
            >
              {next === 0 ? gt`Delete and turn off` : gt`Apply period`}
            </Button>
          </div>
        }
      />
      <Space entries={entries} />
      {days > 0 || entries.length > 0 || failed ? (
        <SettingsRow id="voice-history" devicePreference title={gt`Dictation history`}>
          <Input
            type="search"
            aria-label={gt`Search dictations`}
            placeholder={gt`Search dictations`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {failed ? (
            <p role="alert">{gt`History unavailable`}</p>
          ) : found.length ? (
            <>
              <ul className="divide-y divide-border">
                {found.slice(0, shown).map((item) => (
                  <HistoryItem key={item.id} entry={item} />
                ))}
              </ul>
              {found.length > shown ? (
                <Button size="sm" variant="ghost" onClick={() => setShown(shown + HISTORY_PAGE)}>
                  {gt`Show older dictations`}
                </Button>
              ) : null}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{gt`No matching dictations`}</p>
          )}
        </SettingsRow>
      ) : null}
    </>
  );
}
function Settings() {
  const gt = useGT();
  if (!desktop())
    return (
      <SettingsSection title={<>{gt`Your dictations`}</>}>
        <History />
      </SettingsSection>
    );
  return (
    // As a node: a plain string title is marked as something a person wrote and stays in English.
    <SettingsSection title={<>{gt`Dictate in any program`}</>}>
      <Shortcut />
      <Pictures />
      <Styles />
      <History />
    </SettingsSection>
  );
}
export const renderSection: JocaSettingsRenderer = () => <Settings />;
