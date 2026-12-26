// Joca Studio — antes de fazer uma cópia à mão no telemóvel: o que leva, quanto pesa e o que fica de fora.
import { JOCA_BACKUP_LEFT_OUT } from "@t3tools/client-runtime/state/joca-passar";
import type { EnvironmentId, JocaBackupPreview } from "@t3tools/contracts";
import { formatBytes } from "@t3tools/shared/formatBytes";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { jocaTexto_t } from "../i18n/texto";
import { nomeDaSeccao } from "./rotulos";
import { medirCopia } from "./rpc";

export function FolhaTamanho(props: {
  readonly ambiente: EnvironmentId;
  readonly onFechar: () => void;
  readonly onFazer: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { ambiente } = props;
  const [medida, setMedida] = useState<JocaBackupPreview | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures on the vault machine when the sheet opens
  useEffect(() => {
    let atual = true;
    void medirCopia(ambiente).then((resultado) => {
      if (!atual) return;
      if (resultado._tag === "Success") setMedida(resultado.value);
      else setErro(resultado.error);
    });
    return () => {
      atual = false;
    };
  }, [ambiente]);

  return (
    <Sheet
      title={gt`Make a backup`}
      fullHeight
      onClose={props.onFechar}
      confirm={{
        label: gt`Back up`,
        disabled: medida === null && erro === null,
        onPress: props.onFazer,
      }}
    >
      <SheetScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, gap: 20 }}>
        <Text textRole="body" className="text-foreground">
          {medida === null
            ? (erro ?? gt`Measuring…`)
            : gt`About ${{ size: formatBytes(medida.sizeBytes) }} before compression.`}
        </Text>
        {medida === null ? null : (
          <>
            <ListSection separated>
              {medida.sections.map((seccao) => {
                const nome = nomeDaSeccao(seccao.id);
                return (
                  <ListRowLayout
                    key={seccao.id}
                    label={nome === null ? seccao.id : messages(nome)}
                    detail={`${seccao.items === 1 ? gt`1 item` : gt`${{ count: seccao.items }} items`} · ${formatBytes(seccao.sizeBytes)}`}
                  />
                );
              })}
            </ListSection>
            <View className="gap-1">
              <Text textRole="body" className="text-foreground">{gt`Not in the backup`}</Text>
              {medida.leftOut.map((fora) => (
                <Text key={fora} className="text-sm text-foreground-muted">
                  {jocaTexto_t(messages(JOCA_BACKUP_LEFT_OUT[fora]))}
                </Text>
              ))}
              {medida.skippedLinks > 0 ? (
                <Text className="text-sm text-foreground-muted">
                  {gt`${{ count: medida.skippedLinks }} shortcuts are not followed, so they are not copied.`}
                </Text>
              ) : null}
            </View>
          </>
        )}
      </SheetScrollView>
    </Sheet>
  );
}
