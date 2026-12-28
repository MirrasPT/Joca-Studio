/** The one GitHub screen on the phone: the account, the projects and where each stands. */
import {
  checkGithubProjects,
  connectGithub,
  GITHUB_WORDS,
  githubProjectSummary,
  JOCA_GITHUB_DEVICE_URL,
} from "@t3tools/client-runtime/state/joca-github";
import type { EnvironmentId, JocaGithubOverview } from "@t3tools/contracts";
import * as Clipboard from "expo-clipboard";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useServerConfigs } from "../../state/entities";
import {
  changeGithubAccount,
  readGithub,
  readGithubProject,
  saveGithubSettings,
  useCanChangeGithubAccount,
  useCanSaveGithubSettings,
} from "./rpc";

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
        <ListSection title={gt`Projects`} separated>
          {overview.projects.map((project) => (
            <View key={project.projectId} className="gap-0.5 px-4 py-3">
              <Text textRole="body" className="text-foreground">
                {project.title}
              </Text>
              <Text textRole="footnote" className="text-foreground-muted">
                {githubProjectSummary(project, shortTime)
                  .map((sentence) => messages(sentence))
                  .join("\n")}
              </Text>
            </View>
          ))}
        </ListSection>
      )}
    </>
  );
}

const shortTime = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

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
