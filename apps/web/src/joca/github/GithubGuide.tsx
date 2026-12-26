import { GITHUB_WORDS } from "@t3tools/client-runtime/state/joca-github";
import { T, useGT, useMessages } from "gt-react";

import { SettingsRow } from "~/components/settings/settingsLayout";
import { Button } from "~/components/ui/button";

export function GithubGuide({ onClose }: { readonly onClose: () => void }) {
  const gt = useGT();
  const m = useMessages();
  return (
    <SettingsRow
      title={gt`Four words worth knowing`}
      description={gt`You don't have to use any of them: the agents do. It only helps to know what they are talking about.`}
      control={
        <Button size="sm" variant="outline" onClick={onClose}>
          <T>Got it</T>
        </Button>
      }
    >
      <dl className="mt-3 grid gap-x-6 gap-y-3 pb-1 sm:grid-cols-2">
        {GITHUB_WORDS.map(({ word, meaning }) => (
          <div key={word}>
            <dt className="text-sm font-medium text-foreground">{m(word)}</dt>
            <dd className="text-xs text-muted-foreground">{m(meaning)}</dd>
          </div>
        ))}
      </dl>
    </SettingsRow>
  );
}
