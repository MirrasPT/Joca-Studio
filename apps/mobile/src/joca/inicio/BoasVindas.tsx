// Joca Studio (app de telemóvel): a primeira vez. Sem computador ligado, a app abre aqui em vez de num
// início vazio. Ligado o computador, pede os avisos no Android; o microfone pede-se onde é usado.
import { useAtomValue } from "@effect/atom-react";
import { useIsFocused, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef } from "react";
import { Linking, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { environmentCatalog } from "../../connection/catalog";
import { holdLaunchSplashForWelcome, releaseLaunchSplashForWelcome } from "../../lib/launch-splash";
import { rootNavigationRef, whenRootNavigationReady } from "../../lib/rootNavigation";
import { convidarParaOsAvisos, ecraDasBoasVindas } from "../avisos/logica";
import { jaConvidado, marcarConvidado, usePedirAvisos } from "../avisos/permissao";

/** Abre as boas-vindas uma vez no arranque. Devolve `true` enquanto não se sabe se há computador. */
export function useBoasVindasNoArranque(): boolean {
  const vazio = useAtomValue(environmentCatalog.catalogValueAtom, (catalogo) =>
    catalogo.isReady ? catalogo.entries.size === 0 : undefined,
  );
  const decidido = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Choose the first route once, before the native splash hides.
  useLayoutEffect(() => {
    if (decidido.current || vazio === undefined) return;
    decidido.current = true;
    if (!vazio) return;
    whenRootNavigationReady(() => {
      // Um aviso ou uma ligação já escolheram o seu destino.
      const rotas = rootNavigationRef.getRootState()?.routes;
      if (rotas?.length !== 1 || rotas[0]?.name !== "Home") return;
      holdLaunchSplashForWelcome();
      rootNavigationRef.navigate("JocaBoasVindas");
    });
  }, [vazio]);

  return vazio === undefined;
}

/** Quem liga o computador fora do guia também é convidado a ligar os avisos, uma vez, no início. */
export function useConviteDosAvisos(): void {
  const ligado = useAtomValue(
    environmentCatalog.catalogValueAtom,
    (catalogo) => catalogo.entries.size > 0,
  );
  const { passo } = usePedirAvisos();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits for the navigator to be back home, which only its own events say
  useEffect(() => {
    const convidar = () => {
      const rotas = rootNavigationRef.isReady()
        ? rootNavigationRef.getRootState()?.routes
        : undefined;
      const noInicio = rotas?.length === 1 && rotas[0]?.name === "Home";
      if (!convidarParaOsAvisos({ ligado, passo, noInicio, convidado: jaConvidado() })) return;
      marcarConvidado();
      rootNavigationRef.navigate("JocaBoasVindas");
    };
    whenRootNavigationReady(convidar);
    return rootNavigationRef.addListener("state", convidar);
  }, [ligado, passo]);
}

export function BoasVindasRouteScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const focado = useIsFocused();
  const ligado = useAtomValue(
    environmentCatalog.catalogValueAtom,
    (catalogo) => catalogo.entries.size > 0,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the native splash stays until this screen is on it
  useEffect(
    () =>
      navigation.addListener(
        "transitionEnd" as never,
        ((event: { readonly data?: { readonly closing?: boolean } }) => {
          // Leaving the screen is a transition too: the splash is not for that one.
          if (event.data?.closing !== true) releaseLaunchSplashForWelcome();
        }) as never,
      ),
    [navigation],
  );

  // Android 13+ shows no notice until it is asked for, so the guide ends by asking.
  const { permissao, passo, pedir } = usePedirAvisos();
  const ecra = ecraDasBoasVindas(ligado, passo);
  const nosAvisos = ecra === "avisos";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records that this phone was offered the notices, so it is never offered again
  useEffect(() => {
    if (nosAvisos) marcarConvidado();
  }, [nosAvisos]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pairing finishes on the screen above this one; leave once it is back in front
  useEffect(() => {
    if (focado && ligado && passo === "nenhum") navigation.goBack();
  }, [focado, ligado, passo, navigation]);

  const comoLigar = [
    gt`Open Settings → Machines and phone → Sharing & access.`,
    gt`Turn on Network access.`,
    gt`Under Authorized clients, choose Create link.`,
  ];

  return (
    <ScreenScrollView
      className="flex-1 bg-screen"
      contentInsetAdjustmentBehavior="never"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{
        flexGrow: 1,
        paddingHorizontal: 24,
        paddingTop: insets.top + 48,
        paddingBottom: Math.max(insets.bottom, 20) + 16,
      }}
    >
      <View className="grow gap-7">
        <View className="gap-3">
          <Text accessibilityRole="header" className="text-3xl font-t3-bold text-foreground">
            {nosAvisos ? gt`Get notices on this phone` : gt`Welcome to Joca Studio`}
          </Text>
          {/* Already connected with nothing to ask: it must not tell them to connect again. */}
          {ecra === "espera" ? null : (
            <Text className="text-base leading-6 text-foreground-muted">
              {nosAvisos
                ? gt`Your assistants warn you here when they need you or finish something.`
                : gt`Your assistants run on your computer. Connect this phone to it once.`}
            </Text>
          )}
          {nosAvisos && passo === "explicar" ? (
            <Text className="text-base leading-6 text-foreground">
              {gt`To allow them, open Settings, choose Notifications and turn them on.`}
            </Text>
          ) : null}
        </View>
        {ecra !== "ligar" ? null : (
          <View className="gap-3">
            <Text className="text-base font-t3-medium text-foreground">{gt`On the computer`}</Text>
            {comoLigar.map((linha, indice) => (
              <View key={linha} className="flex-row gap-3">
                <Text className="w-4 text-base leading-6 text-foreground-muted">{indice + 1}</Text>
                <Text className="flex-1 text-base leading-6 text-foreground">{linha}</Text>
              </View>
            ))}
            <Text className="text-sm leading-5 text-foreground-muted">
              {gt`Keep the phone on the same Wi-Fi as the computer.`}
            </Text>
          </View>
        )}
      </View>
      <View className="gap-2 pt-8">
        {ecra === "ligar" ? (
          <Button
            fullWidth
            tone="primary"
            label={gt`Connect to my computer`}
            onPress={() => navigation.navigate("ConnectionsNew", { mode: "direct" })}
          />
        ) : ecra === "espera" ? null : (
          <>
            {permissao === "porPedir" ? (
              <Button fullWidth tone="primary" label={gt`Turn on notices`} onPress={pedir} />
            ) : null}
            {passo === "explicar" ? (
              <Button
                fullWidth
                tone={permissao === "porPedir" ? "secondary" : "primary"}
                label={gt`Open Settings`}
                onPress={() => void Linking.openSettings()}
              />
            ) : null}
          </>
        )}
        <Button fullWidth tone="text" label={gt`Not now`} onPress={() => navigation.goBack()} />
      </View>
    </ScreenScrollView>
  );
}
