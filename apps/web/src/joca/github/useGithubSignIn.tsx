import { connectGithub, JOCA_GITHUB_DEVICE_URL } from "@t3tools/client-runtime/state/joca-github";
import type { EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CheckIcon, CopyIcon, ExternalLinkIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { toastManager } from "~/components/ui/toast";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { ensureLocalApi } from "~/localApi";
import { changeGithubAccount } from "./rpc";

type SignIn =
  | { readonly step: "starting" }
  | { readonly step: "code"; readonly userCode: string; readonly attemptId: string }
  | { readonly step: "failed"; readonly error: string };

export function useGithubSignIn(environmentId: EnvironmentId, onConnected: () => void) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const [signIn, setSignIn] = useState<SignIn | null>(null);
  // Counts attempts, so an answer that lands after a close or a restart changes nothing.
  const attempt = useRef(0);

  const close = () => {
    attempt.current += 1;
    if (signIn?.step === "code") {
      void changeGithubAccount(environmentId, { action: "cancel", attemptId: signIn.attemptId });
    }
    setSignIn(null);
  };

  const start = async () => {
    const mine = ++attempt.current;
    setSignIn({ step: "starting" });
    const result = await connectGithub({
      change: (input) => changeGithubAccount(environmentId, input),
      onCode: (code) => setSignIn({ step: "code", ...code }),
      isCurrent: () => attempt.current === mine,
    });
    if (result === null) return;
    if (result._tag === "Failure") {
      setSignIn({ step: "failed", error: result.error });
      return;
    }
    setSignIn(null);
    onConnected();
    toastManager.add({ type: "success", title: gt`GitHub is connected` });
  };

  const dialog = (
    <Dialog
      open={signIn !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{gt`Connect GitHub`}</DialogTitle>
          <DialogDescription>
            <T>
              Open the GitHub page here, on your phone or on another computer, type this code and
              approve. This window closes by itself.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {signIn?.step === "starting" ? (
            <p className="text-sm text-muted-foreground">
              <T>Asking GitHub for a code…</T>
            </p>
          ) : null}
          {signIn?.step === "code" ? (
            <div className="grid gap-4">
              <div className="flex items-center gap-2">
                <code
                  className="rounded-md border px-3 py-1.5 font-mono text-lg tracking-widest"
                  data-joca-sem-traducao
                >
                  {signIn.userCode}
                </code>
                <Button variant="ghost" size="sm" onClick={() => copyToClipboard(signIn.userCode)}>
                  {isCopied ? <CheckIcon aria-hidden /> : <CopyIcon aria-hidden />}
                  <T>Copy code</T>
                </Button>
              </div>
              <code className="break-all font-mono text-xs" data-joca-sem-traducao>
                {JOCA_GITHUB_DEVICE_URL}
              </code>
              <p role="status" className="text-sm text-muted-foreground">
                <T>Waiting for you to approve on GitHub…</T>
              </p>
            </div>
          ) : null}
          {signIn?.step === "failed" ? (
            <p role="alert" className="text-sm text-destructive-foreground">
              {signIn.error}
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" onClick={close}>
            <T>Cancel</T>
          </Button>
          {signIn?.step === "failed" ? (
            <Button onClick={() => void start()}>
              <T>Try again</T>
            </Button>
          ) : (
            <Button
              disabled={signIn?.step !== "code"}
              onClick={() => void ensureLocalApi().shell.openExternal(JOCA_GITHUB_DEVICE_URL)}
            >
              <ExternalLinkIcon aria-hidden />
              <T>Open the GitHub page</T>
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );

  return { start, dialog };
}
