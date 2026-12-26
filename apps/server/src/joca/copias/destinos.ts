// oxlint-disable effecttsgo/node-builtin-import -- Copies files of any size between disks.
// Joca Studio — onde uma cópia se guarda: uma pasta deste computador (um disco, a pasta do Google Drive)
// ou outra máquina ligada, que a recebe aos pedaços (`recebidas.ts`). Uma cópia só fica com o seu nome
// depois de estar lá inteira.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { exigirEspaco, EXTENSAO, nomeSeguro } from "./formato.ts";
import {
  type CopiaListada,
  listarPasta,
  PEDACO,
  type PedidoDeCopia,
  type RespostaDeCopia,
  resumoDoFicheiro,
} from "./recebidas.ts";
import { ErroDeCopia } from "./seccoes.ts";

export interface Destino {
  readonly guardar: (ficheiro: string, nome: string) => Promise<void>;
  readonly listar: () => Promise<ReadonlyArray<CopiaListada>>;
  readonly apagar: (nome: string) => Promise<void>;
  /** A path to read it from: its own, or `para` after bringing it over. */
  readonly obter: (nome: string, para: string) => Promise<string>;
}

const semAcesso = () => new ErroDeCopia("destino", "The backup folder cannot be used.");

export const destinoPasta = (pasta: string): Destino => {
  const dentro = (nome: string) => {
    if (!nomeSeguro(nome) || nome.includes("/") || !nome.endsWith(EXTENSAO)) throw semAcesso();
    return NodePath.join(pasta, nome);
  };
  /** The folder has to exist: a disk that is not plugged in must not become a new folder. */
  const exigirPasta = async () => {
    if (!NodePath.isAbsolute(pasta)) throw semAcesso();
    const info = await NodeFSP.stat(pasta).catch(() => null);
    if (info?.isDirectory() !== true) throw semAcesso();
  };
  return {
    guardar: async (ficheiro, nome) => {
      await exigirPasta();
      const destino = dentro(nome);
      const parcial = `${destino}.${NodeCrypto.randomUUID()}.parcial`;
      const { size } = await NodeFSP.stat(ficheiro);
      await exigirEspaco(pasta, size);
      try {
        await NodeFSP.copyFile(ficheiro, parcial);
        const aberto = await NodeFSP.open(parcial, "r+");
        await aberto.sync().finally(() => aberto.close());
        if ((await resumoDoFicheiro(parcial)) !== (await resumoDoFicheiro(ficheiro))) {
          throw semAcesso();
        }
        await NodeFSP.rename(parcial, destino);
      } catch (cause) {
        await NodeFSP.rm(parcial, { force: true }).catch(() => {});
        throw cause;
      }
    },
    listar: async () => {
      // One copy's own path is a place with that copy.
      if (pasta.endsWith(EXTENSAO)) {
        const nome = NodePath.basename(pasta);
        return (
          await listarPasta(NodePath.dirname(pasta)).catch(() => {
            throw semAcesso();
          })
        ).filter((copia) => copia.nome === nome);
      }
      await exigirPasta();
      return listarPasta(pasta);
    },
    apagar: (nome) => NodeFSP.rm(dentro(nome), { force: true }),
    obter: async (nome) =>
      pasta.endsWith(EXTENSAO) && NodePath.basename(pasta) === nome ? pasta : dentro(nome),
  };
};

export const destinoMaquina = (
  pedir: (pedido: PedidoDeCopia) => Promise<RespostaDeCopia | null>,
): Destino => {
  const exigir = async (pedido: PedidoDeCopia) => {
    const resposta = await pedir(pedido);
    if (resposta === null) throw new ErroDeCopia("destino", "The other machine did not answer.");
    if (resposta.erro !== undefined) {
      throw new ErroDeCopia(resposta.erro, "The other machine could not keep the backup.");
    }
    return resposta;
  };
  return {
    guardar: async (ficheiro, nome) => {
      const id = NodeCrypto.randomUUID();
      const { size } = await NodeFSP.stat(ficheiro);
      await exigir({ op: "comecar", id, tamanho: size });
      const aberto = await NodeFSP.open(ficheiro, "r");
      try {
        const pedaco = Buffer.alloc(PEDACO);
        for (let posicao = 0; posicao < size;) {
          const { bytesRead } = await aberto.read(pedaco, 0, PEDACO, posicao);
          if (bytesRead === 0) break;
          const dados = pedaco.toString("base64", 0, bytesRead);
          const juntar = { op: "juntar", id, posicao, dados } as const;
          // A piece at the same place twice is harmless, so a lost answer is asked once more.
          if ((await pedir(juntar)) === null) await exigir(juntar);
          posicao += bytesRead;
        }
        await exigir({ op: "acabar", id, nome, resumo: await resumoDoFicheiro(ficheiro) });
      } catch (cause) {
        await pedir({ op: "largar", id });
        throw cause;
      } finally {
        await aberto.close();
      }
    },
    listar: async () => (await exigir({ op: "listar" })).copias ?? [],
    apagar: async (nome) => void (await exigir({ op: "apagar", nome })),
    obter: async (nome, para) => {
      const copia = (await exigir({ op: "listar" })).copias?.find((c) => c.nome === nome);
      if (copia === undefined) throw new ErroDeCopia("destino", "That backup is no longer there.");
      await exigirEspaco(NodePath.dirname(para), copia.tamanho);
      const aberto = await NodeFSP.open(para, "wx", 0o600);
      try {
        for (let posicao = 0; posicao < copia.tamanho;) {
          const { dados = "" } = await exigir({ op: "ler", nome, posicao });
          const bytes = Buffer.from(dados, "base64");
          if (bytes.length === 0) break;
          await aberto.write(bytes);
          posicao += bytes.length;
        }
      } finally {
        await aberto.close();
      }
      return para;
    },
  };
};
