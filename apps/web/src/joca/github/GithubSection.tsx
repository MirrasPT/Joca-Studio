/** The one GitHub screen: the account, the projects and where each stands, and Advanced, closed. */
import { useAtomValue } from "@effect/atom-react";
import {
  checkGithubProjects,
  githubProjectSummary,
} from "@t3tools/client-runtime/state/joca-github";
import {
  AuthSettingsWriteScope,
  type EnvironmentId,
  type JocaGithubOverview,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { ChevronDownIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useEffectEvent, useRef, useState } from "react";

import {
  SettingsLoadingNotice,
  SettingsRow,
  SettingsSection,
  useSettingsSearchTargetId,
} from "~/components/settings/settingsLayout";
import { useOptionalSettingsScope } from "~/components/settings/SettingsScopeContext";
import { Button } from "~/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "~/components/ui/collapsible";
import { toastManager } from "~/components/ui/toast";
import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import {
  useClientSettings,
  useEnvironmentSettings,
  useUpdateEnvironmentSettings,
} from "~/hooks/useSettings";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { useEnvironmentScope } from "~/state/session";
import { formatShortTimestamp } from "~/timestampFormat";
import { GithubGuide } from "./GithubGuide";
import {
  changeGithubAccount,
  readGithub,
  readGithubProject,
  useCanChangeGithubAccount,
} from "./rpc";
import { useGithubSignIn } from "./useGithubSignIn";
import { textoDoEcra } from "~/joca/i18n/texto";

// Its panels ask every hosting program on the machine, so they wait for Advanced to open.
const AdvancedSettings = lazy(() =>
  import("~/components/settings/SourceControlSettings").then((module) => ({
    default: module.SourceControlAdvancedSettings,
  })),
);

const OWN_TARGETS = ["joca-github", "joca-github-account", "joca-github-projects"];

/** `semAvancado`: the account and the projects alone, as the first-run guide shows them. */
export function GithubSection(props: { readonly semAvancado?: boolean }) {
  const gt = useGT();
  const scope = useOptionalSettingsScope();
  const local = useAtomValue(localEnvironmentIdAtom);
  const environmentId =
    scope?.environment?.connection.phase === "connected" ? scope.environment.environmentId : local;
  return (
    <>
      {environmentId === null ? (
        <SettingsSection id="joca-github" title={gt`GitHub`}>
          <SettingsRow title={gt`No server is connected.`} />
        </SettingsSection>
      ) : (
        <Connected key={environmentId} environmentId={environmentId} />
      )}
      {props.semAvancado ? null : <Advanced />}
    </>
  );
}

function Connected({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const [overview, setOverview] = useState<JocaGithubOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideClosed, setGuideClosed] = useState(false);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const canConnect = useCanChangeGithubAccount(environmentId);
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const guideSeen = useEnvironmentSettings(environmentId, (s) => s.jocaGithubGuideSeen);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);

  // Counts readings, so the answers of an older one never cover those of a newer one.
  const reading = useRef(0);
  const reload = async (at = environmentId) => {
    const mine = ++reading.current;
    const isCurrent = () => reading.current === mine;
    const result = await readGithub(at);
    if (!isCurrent()) return;
    if (result._tag === "Failure") return setError(result.error);
    setOverview(result.value);
    setError(null);
    await checkGithubProjects({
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
  };
  const readFirst = useEffectEvent((at: EnvironmentId) => void reload(at));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the account and the projects from the server when the screen opens
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- every state it sets comes after the server answers
    readFirst(environmentId);
    return () => {
      reading.current += 1;
    };
  }, [environmentId]);
  // Work done in a terminal or by an agent shows when the person comes back to the window.
  useLiveRefresh(() => void reload(), {
    enabled: true,
    key: `joca-github:${environmentId}`,
    intervalMs: null,
  });
  const signIn = useGithubSignIn(environmentId, () => void reload());

  const disconnect = async () => {
    setDisconnecting(true);
    const result = await changeGithubAccount(environmentId, { action: "disconnect" });
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`GitHub is still connected`,
        description: textoDoEcra(result.error),
      });
    } else {
      toastManager.add({
        type: "info",
        title: gt`GitHub is disconnected`,
        description: gt`Your projects stay as they are. Agents stop sending them through Joca Studio, whatever the address. You can still use Git in your own terminal.`,
      });
    }
    await reload();
    setDisconnecting(false);
  };

  const account = overview?.account ?? null;
  const showGuide = guideOpen || (!guideSeen && !guideClosed);
  return (
    <>
      <SettingsSection
        id="joca-github"
        title={gt`GitHub`}
        description={gt`Your projects, kept safe with every version and ready on your other machines. The agents save and send for you.`}
        headerAction={
          showGuide ? null : (
            <Button size="xs" variant="ghost-muted" onClick={() => setGuideOpen(true)}>
              <T>What the words mean</T>
            </Button>
          )
        }
      >
        {showGuide ? (
          <GithubGuide
            onClose={() => {
              setGuideOpen(false);
              setGuideClosed(true);
              if (!guideSeen && canWrite) updateSettings({ jocaGithubGuideSeen: true });
            }}
          />
        ) : null}
        <SettingsRow
          id="joca-github-account"
          title={
            account === null ? gt`GitHub account` : <span data-joca-sem-traducao>{account}</span>
          }
          description={
            error ??
            (overview === null
              ? gt`Loading…`
              : account === null
                ? gt`Not connected. You confirm a code on the GitHub site, on this or another device.`
                : gt`Connected on this machine.`)
          }
          control={
            error !== null ? (
              <Button size="sm" variant="outline" onClick={() => void reload()}>
                <T>Try again</T>
              </Button>
            ) : overview === null ? null : account === null ? (
              <Button size="sm" disabled={!canConnect} onClick={() => void signIn.start()}>
                <T>Connect GitHub</T>
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                disabled={!canConnect || disconnecting}
                onClick={() => void disconnect()}
              >
                <T>Disconnect</T>
              </Button>
            )
          }
        />
      </SettingsSection>
      {overview === null || overview.projects.length === 0 ? null : (
        <SettingsSection id="joca-github-projects" title={gt`Projects`}>
          {overview.projects.map((project) => (
            <SettingsRow
              key={project.projectId}
              title={<span data-joca-sem-traducao>{project.title}</span>}
              // One element per sentence: each is translated on its own.
              description={githubProjectSummary(project, (iso) =>
                formatShortTimestamp(iso, timestampFormat),
              ).map((sentence, index) => (
                // oxlint-disable-next-line react/no-array-index-key -- the sentences keep no state
                <span key={index} className="block">
                  {m(sentence)}
                </span>
              ))}
            />
          ))}
        </SettingsSection>
      )}
      {signIn.dialog}
    </>
  );
}

function Advanced() {
  const gt = useGT();
  const target = useSettingsSearchTargetId();
  // A link to one of the settings inside opens it; nothing else does.
  const [open, setOpen] = useState(target !== null && !OWN_TARGETS.includes(target));
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger
        render={
          <Button variant="ghost-muted" size="sm" aria-label={gt`Advanced GitHub settings`} />
        }
      >
        <ChevronDownIcon
          aria-hidden
          className={open ? "transition-transform" : "-rotate-90 transition-transform"}
        />
        <T>Advanced</T>
      </CollapsibleTrigger>
      <CollapsibleContent animate={false}>
        {open ? (
          <Suspense fallback={<SettingsLoadingNotice />}>
            <div className="flex flex-col gap-8 pt-4">
              <AdvancedSettings />
            </div>
          </Suspense>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
}
