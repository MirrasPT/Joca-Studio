import { EnvironmentId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { machineToLeave } from "./esteComputador";

const here = EnvironmentId.make("this-computer");
const server = EnvironmentId.make("server");
const chose = (environmentId: EnvironmentId) =>
  ({ id: "grant", destination: { kind: "environment", environmentId } }) as const;

it("leaves another machine for this computer, and nothing else", () => {
  expect(machineToLeave(chose(server), here)).toBe(server);
  expect(machineToLeave(chose(here), here)).toBeNull();
  expect(machineToLeave("off", here)).toBeNull();
  expect(machineToLeave(null, here)).toBeNull();
});
