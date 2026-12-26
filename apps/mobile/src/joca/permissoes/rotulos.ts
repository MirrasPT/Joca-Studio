import {
  permissionProgram,
  splitPermissionTarget,
} from "@t3tools/client-runtime/state/joca-permissoes";
import type { JocaCapability, JocaPermission } from "@t3tools/contracts";
import { msg, mSource } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export function permissionLabel(
  capability: JocaCapability,
  target: string,
  resolve: MessageResolver = mSource,
): string {
  const { kind, name } = splitPermissionTarget(target);
  switch (capability) {
    case "send":
      return kind === "mcp"
        ? resolve(msg`Send with ${{ name }}`)
        : kind === "web"
          ? resolve(msg`Send data to a site`)
          : resolve(msg`Send messages`);
    case "publish":
      return kind === "github"
        ? resolve(msg`Publish to GitHub`)
        : kind === "preview"
          ? resolve(msg`Put previews of this project online`)
          : resolve(msg`Publish online`);
    case "delete":
      return kind !== "files"
        ? resolve(msg`Delete things`)
        : name
          ? resolve(msg`Delete files in ${{ name }}`)
          : resolve(msg`Delete files`);
    case "pay":
      return resolve(msg`Make a payment`);
    case "buy":
      return resolve(msg`Buy something`);
    case "access":
      switch (kind) {
        case "screen":
          return name === "unread"
            ? resolve(msg`Press something it cannot read`)
            : resolve(msg`Use its own screen`);
        case "browser":
          return resolve(msg`Use the browser`);
        case "computer":
          return resolve(msg`Use the computer`);
        case "vault":
          return name ? resolve(msg`Use the vault on ${{ name }}`) : resolve(msg`Use the vault`);
        case "terminal":
          return resolve(msg`Work outside its folder`);
        case "files":
          return name
            ? resolve(msg`Write over files in ${{ name }}`)
            : resolve(msg`Change files that are not its own`);
        case "private":
          return resolve(msg`Read settings or a history that may have keys`);
        case "network":
          return name === "any"
            ? resolve(msg`Use the whole network`)
            : resolve(msg`Read files on another computer`);
        case "programs": {
          const named = permissionProgram(name);
          if (named === null) return resolve(msg`Run commands Joca Studio cannot follow`);
          const { program, folder } = named;
          return folder === null
            ? resolve(msg`Run ${{ program }}`)
            : resolve(msg`Run ${{ program }} in ${{ folder }}`);
        }
        case "project":
          return resolve(msg`Choose the folder of a project`);
        case "connection":
        case "mcp":
          return resolve(msg`Use ${{ name }}`);
        // JOCA: TAREFAS
        case "tasks-write":
          return resolve(msg`Change tasks in the connected service`);
        case "tools":
          return resolve(msg`Change what runs by itself later`);
        case "read": {
          const { program = name, folder = null } = permissionProgram(name) ?? {};
          return folder === null
            ? resolve(msg`Read with ${{ name: program }}`)
            : resolve(msg`Read with ${{ name: program }} in ${{ folder }}`);
        }
        case "later":
          return resolve(msg`Leave work for later with ${{ name }}`);
        case "domain":
          return resolve(msg`Open ${{ name }}`);
        default:
          return resolve(msg`Everything it can reach`);
      }
  }
}

export const permissionEffectLabel = (
  effect: JocaPermission["effect"],
  resolve: MessageResolver = mSource,
): string => (effect === "allow" ? resolve(msg`Always allowed`) : resolve(msg`Never allowed`));
