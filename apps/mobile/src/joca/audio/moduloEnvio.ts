export interface ModuloEnvio {
  porEnviar(ha: boolean): void;
}

// Só o Android tem o módulo nativo (`moduloEnvio.android.ts`). Fora dele não se importa o `expo`,
// para os testes correrem sem o ambiente do Metro.
export const moduloEnvio: ModuloEnvio | null = null;
