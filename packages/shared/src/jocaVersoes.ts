// Joca Studio — U-ATUAL: o repo público (código e instaladores) onde as apps procuram versões.
// O endereço só se escreve aqui. O publicar-versao.sh e o compilar-linux.sh leem o dono e o nome deste
// ficheiro com `sed`: cada um fica numa linha `export const … = "…";`.
export const REPO_VERSOES_DONO = "MirrasPT";
export const REPO_VERSOES_NOME = "Joca-Studio";
export const REPO_VERSOES = `${REPO_VERSOES_DONO}/${REPO_VERSOES_NOME}`;

export const URL_REPOSITORIO = `https://github.com/${REPO_VERSOES}`;
export const URL_ULTIMA_VERSAO = `https://api.github.com/repos/${REPO_VERSOES}/releases/latest`;
export const URL_PAGINA_VERSOES = `${URL_REPOSITORIO}/releases/latest`;
export const URL_DESCARREGAR = `${URL_REPOSITORIO}/releases/download/`;
