// Joca Studio — COFRE-SRV: palavras-passe de teste que toda a gente conhece. Num endereço deste computador
// não são segredo, e tratá-las como tal fechava a app que o agente está a testar e tapava «admin» em todo o lado.
// Só para o tipo palavra-passe: um PIN «1234» continua a ser um segredo.
const BANAIS = new Set([
  "admin",
  "password",
  "passwd",
  "pass",
  "123456",
  "12345678",
  "123456789",
  "12345",
  "1234",
  "test",
  "teste",
  "demo",
  "guest",
  "root",
  "secret",
  "changeme",
]);

/** The address of this very computer, whatever the port. */
const DESTE_COMPUTADOR = /^(?:localhost|.+\.localhost|127\.0\.0\.1|\[::1\])$/;

export const desteComputador = (origem: string): boolean => {
  const lida = URL.parse(origem);
  return lida !== null && DESTE_COMPUTADOR.test(lida.hostname);
};

export const passwordBanal = (origem: string, password: string): boolean =>
  desteComputador(origem) && BANAIS.has(password);
