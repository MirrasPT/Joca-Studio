/** The one GitHub screen on the phone: the account, the projects and where each stands. */
import {
  branchesWritten,
  checkGithubProjects,
  connectGithub,
  GITHUB_WORDS,
  githubProjectSummary,
  JOCA_GITHUB_DEVICE_URL,
  machinesWithoutChoice,
  mainBranchesChange,
  mainBranchesEntry,
} from "@t3tools/client-runtime/state/joca-github";
import type {
  EnvironmentId,
  JocaGithubOverview,
  JocaGithubProjectStatus,
  JocaMainBranches,
} from "@t3tools/contracts";
import * as Clipboard from "expo-clipboard";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useServerConfigs } from "../../state/entities";
import {
  changeGithubAccount,
  readGithub,
  readGithubProject,
  saveGithubSettings,
  saveMainBranches,
  useCanChangeGithubAccount,
  useCanSaveGithubSettings,
  useGithubMachines,
} from "./rpc";
import { ChatPermissionsSection } from "../permissoes/ChatsPermitidos";
import { TrustedPushesSection } from "./TrustedPushesSection";

export function GithubSection(props: {
  readonly environmentId: EnvironmentId;
  /** Names the machine when the screen shows more than one. */
  readonly machine?: string;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { environmentId } = props;
  const settings = useServerConfigs().get(environmentId)?.settings;
  const canConnect = useCanChangeGithubAccount(environmentId);
  const canSave = useCanSaveGithubSettings(environmentId);
  const [overview, setOverview] = useState<JocaGithubOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideClosed, setGuideClosed] = useState(false);
  const [editing, setEditing] = useState<EditableProject | null>(null);
  const machines = useGithubMachines();
  // Counts attempts, so an answer that lands after a cancel changes nothing.
  const attempt = useRef(0);

  // Counts readings, so the answers of an older one never cover those of a newer one.
  const reading = useRef(0);
  const reload = async (at = environmentId) => {
    const mine = ++reading.current;
    const isCurrent = () => reading.current === mine;
    const result = await readGithub(at);
    if (result._tag === "Failure") {
      if (isCurrent()) setError(result.error);
      return null;
    }
    if (isCurrent()) {
      setOverview(result.value);
      setError(null);
      void checkGithubProjects({
        projects: result.value.projects,
        read: (projectId) => readGithubProject(at, projectId),
        isCurrent,
        onStatus: (status) =>
          setOverview(
            (current) =>
              current && {
                ...current,
                projects: current.projects.map((project) =>
                  project.projectId === status.projectId ? status : project,
                ),
              },
          ),
      });
    }
    return result.value.account;
  };
  const readFirst = useEffectEvent((at: EnvironmentId) => void reload(at));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the account and the projects from the machine when the screen opens
  useEffect(() => {
    readFirst(environmentId);
    return () => {
      reading.current += 1;
    };
  }, [environmentId]);

  const connect = async () => {
    const mine = ++attempt.current;
    setBusy(true);
    setError(null);
    const result = await connectGithub({
      change: (input) => changeGithubAccount(environmentId, input),
      isCurrent: () => attempt.current === mine,
      onCode: ({ userCode, attemptId }) => {
        void Clipboard.setStringAsync(userCode).catch(() => undefined);
        Dialog.alert(
          userCode,
          gt`Type this code on the GitHub page and approve. It is already copied, and any device works.`,
          [
            {
              text: gt`Cancel`,
              style: "cancel",
              onPress: () => {
                attempt.current += 1;
                setBusy(false);
                void changeGithubAccount(environmentId, { action: "cancel", attemptId });
              },
            },
            {
              text: gt`Open the GitHub page`,
              onPress: () => void tryOpenExternalUrl(JOCA_GITHUB_DEVICE_URL, "provider-auth"),
            },
          ],
        );
      },
    });
    if (result === null) return;
    // Approving happens in the browser, where the phone may drop the wait; the machine still knows.
    const account = await reload();
    if (result._tag === "Failure" && account === null) setError(result.error);
    setBusy(false);
  };
  const disconnect = () =>
    void Dialog.confirm({
      title: gt`Disconnect GitHub?`,
      message: gt`Your projects stay as they are. Agents stop sending them through Joca Studio, whatever the address. You can still use Git in your own terminal.`,
      confirmText: gt`Disconnect`,
      destructive: true,
      onConfirm: () => {
        setBusy(true);
        void changeGithubAccount(environmentId, { action: "disconnect" }).then(async (result) => {
          await reload();
          if (result._tag === "Failure") setError(result.error);
          setBusy(false);
        });
      },
    });

  const account = overview?.account ?? null;
  const firstTime = settings?.jocaGithubGuideSeen === false && !guideClosed;
  const pushCheckOff = overview?.pushCheckOff ?? null;
  const showGuide = guideOpen || firstTime;
  return (
    <>
      <ListSection
        title={props.machine === undefined ? "GitHub" : `GitHub · ${props.machine}`}
        separated
        problem={error ?? undefined}
        footer={gt`Your projects, kept safe with every version and ready on your other machines. The agents save and send for you.`}
      >
        {overview === null ? (
          <ListActionRow
            label={error === null ? gt`Loading…` : gt`Try again`}
            loading={error === null}
            onPress={() => void reload()}
          />
        ) : account === null ? (
          <ListActionRow
            label={gt`Connect GitHub`}
            description={gt`Not connected. You confirm a code on the GitHub site, on this or another device.`}
            loading={busy}
            disabled={!canConnect}
            onPress={() => void connect()}
          />
        ) : (
          <ListActionRow
            label={gt`Disconnect`}
            description={account}
            loading={busy}
            disabled={!canConnect}
            onPress={disconnect}
          />
        )}
        {showGuide ? null : (
          <ListActionRow label={gt`What the words mean`} onPress={() => setGuideOpen(true)} />
        )}
      </ListSection>
      {pushCheckOff === null ? null : (
        <ListSection title={gt`The check before sending is off`}>
          <View className="px-4 py-3">
            <Text textRole="footnote" className="text-foreground-muted">
              {pushCheckOff.gitVersion === null
                ? gt`It did not start with the app. Until it does, a script that sends to a main branch by itself is not stopped. Commands that name the branch still ask you.`
                : gt`This machine has Git ${{ version: pushCheckOff.gitVersion }} and it needs Git ${{ needed: pushCheckOff.neededVersion }} or newer. Until you update Git, a script that sends to a main branch by itself is not stopped. Commands that name the branch still ask you.`}
            </Text>
          </View>
        </ListSection>
      )}
      {showGuide ? (
        <ListSection title={gt`Four words worth knowing`} separated>
          {GITHUB_WORDS.map(({ word, meaning }) => (
            <View key={word} className="gap-0.5 px-4 py-3">
              <Text textRole="body" className="text-foreground">
                {messages(word)}
              </Text>
              <Text textRole="footnote" className="text-foreground-muted">
                {messages(meaning)}
              </Text>
            </View>
          ))}
          <ListActionRow
            label={gt`Got it`}
            onPress={() => {
              setGuideOpen(false);
              setGuideClosed(true);
              if (firstTime && canSave) {
                void saveGithubSettings(environmentId, { jocaGithubGuideSeen: true });
              }
            }}
          />
        </ListSection>
      ) : null}
      {overview === null || overview.projects.length === 0 ? null : (
        <ListSection
          title={gt`Projects`}
          separated
          footer={gt`On a main branch, agents ask you before they send or join anything.`}
        >
          {overview.projects.map((project) => {
            const { repositoryKey } = project;
            const older =
              repositoryKey === null ? [] : machinesWithoutChoice(repositoryKey, machines);
            const description = [
              ...githubProjectSummary(project, shortTime).map((sentence) => messages(sentence)),
              ...(project.protectedBranches.length === 0
                ? []
                : [`${gt`Main branches:`} ${project.protectedBranches.join(", ")}`]),
              ...(project.confirmed && !project.mainKnown
                ? [gt`GitHub did not say which is the main branch, so agents ask before they send.`]
                : []),
              ...(older.length === 0
                ? []
                : [gt`Still protecting the older list: ${{ machines: older.join(", ") }}.`]),
            ].join("\n");
            return (
              <ListRow
                key={project.projectId}
                label={project.title}
                description={description}
                disabled={!canSave || repositoryKey === null}
                onPress={() => {
                  if (repositoryKey !== null) setEditing({ ...project, repositoryKey });
                }}
              />
            );
          })}
        </ListSection>
      )}
      <ChatPermissionsSection environmentId={environmentId} />
      <TrustedPushesSection environmentId={environmentId} />
      {editing === null ? null : (
        <MainBranchesSheet
          project={editing}
          onClose={() => setEditing(null)}
          onSave={async (value) => {
            const result = await saveMainBranches(
              environmentId,
              mainBranchesEntry(editing.repositoryKey, value, machines, new Date().toISOString()),
            );
            if (result._tag === "Failure") return result.error;
            if (result.value.refused.length > 0) return gt`The list was not saved.`;
            setEditing(null);
            await reload();
            return null;
          }}
        />
      )}
    </>
  );
}

type EditableProject = JocaGithubProjectStatus & { readonly repositoryKey: string };

const shortTime = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

function MainBranchesSheet(props: {
  readonly project: EditableProject;
  readonly onClose: () => void;
  readonly onSave: (value: JocaMainBranches) => Promise<string | null>;
}) {
  const gt = useGT();
  const [text, setText] = useState(props.project.protectedBranches.join("\n"));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const branches = branchesWritten(text);

  const machines = useGithubMachines();
  const change = branches === null ? null : mainBranchesChange(props.project, branches, machines);

  const save = async (value: JocaMainBranches) => {
    setSaving(true);
    const failure = await props.onSave(value);
    if (failure === null) return;
    setError(failure);
    setSaving(false);
  };
  const askAndSave = () => {
    if (change === null) return;
    if (change.removed.length === 0) return void save(change.value);
    void Dialog.confirm({
      title: gt`Stop protecting these branches?`,
      message: gt`Agents will send or join to ${{ branches: change.removed.join(", ") }} without asking you.`,
      confirmText: gt`Stop protecting`,
      destructive: true,
      onConfirm: () => void save(change.value),
    });
  };

  return (
    <Sheet
      title={gt`Main branches`}
      onClose={props.onClose}
      dismissDisabled={saving}
      confirm={{
        label: gt`Save`,
        loading: saving,
        disabled: change === null,
        onPress: askAndSave,
      }}
    >
      <SheetScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, gap: 20 }}
      >
        <ListSection
          title={props.project.title}
          problem={
            error ??
            (branches === null
              ? gt`Write at least one branch name, exactly as it is on GitHub.`
              : undefined)
          }
          footer={gt`The versions that count, like the one your site runs on. Agents ask you before they send or join anything to them. More than one? Write one per line.`}
        >
          <ListInputRow
            accessibilityLabel={gt`Main branches`}
            value={text}
            keyboard="verbatim"
            multiline
            disabled={saving}
            onChangeText={(value) => {
              setText(value);
              setError(null);
            }}
          />
        </ListSection>
      </SheetScrollView>
    </Sheet>
  );
}

/** What almost nobody needs stays closed, and unread, until it is opened. */
export function GithubAdvanced(props: { readonly children: ReactNode }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <ListSection>
        <ListActionRow
          label={open ? gt`Hide advanced settings` : gt`Advanced`}
          onPress={() => setOpen(!open)}
        />
      </ListSection>
      {open ? props.children : null}
    </>
  );
}
