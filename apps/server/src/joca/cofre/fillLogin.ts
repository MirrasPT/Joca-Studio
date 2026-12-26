// Joca Studio — U3: o que o agente lê quando `preview_fill_login` não preenche. Nunca leva a
// palavra-passe: o desktop só devolve o utilizador preenchido ou o motivo.
import type { DesktopFillLoginResult } from "@t3tools/contracts";

type Failure = Extract<DesktopFillLoginResult, { readonly ok: false }>;

export const fillLoginFailureMessage = (failure: Failure): string => {
  switch (failure.reason) {
    case "unavailable":
      return "The desktop app's password store is unavailable, so nothing was filled. Ask the user to sign in.";
    case "noTab":
      return "This tab is not open in the desktop app. Saved logins fill only desktop browser tabs.";
    case "noPage":
      return "The page is not an http(s) page, or it is navigating. Wait for it, then try again.";
    case "noLogin":
      return "The user has no saved login for this page's site. Ask the user to sign in in the browser panel.";
    case "ambiguous":
      return `Several logins are saved for this site. Pass \`username\`: ${(failure.usernames ?? []).join(", ")}.`;
    case "noField":
      return "No password field is on this page. Open the sign-in form first.";
    case "timeout":
      return "The page did not answer the fill in time. Take a snapshot and try again.";
  }
};
