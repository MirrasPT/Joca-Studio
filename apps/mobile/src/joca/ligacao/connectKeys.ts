// T3 Connect is gone; the account session and relay tokens it kept on the phone are credentials of
// another company's service. The DPoP key stays: the direct link signs with it.
const CONNECT_KEYS = ["__clerk_client_jwt", "t3code.cloud.relay-access-tokens"];

export function removeConnectKeys(deleteItem: (key: string) => Promise<void>): void {
  for (const key of CONNECT_KEYS) {
    void deleteItem(key).catch((error: unknown) =>
      console.warn("[joca-ligacao] could not remove a T3 Connect session", error),
    );
  }
}
