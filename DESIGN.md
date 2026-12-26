# Desenho do Joca Studio

Os valores vivem no código; esta página diz onde estão e as regras para os usar.

## Onde estão os tokens

| O quê                             | Ficheiro                                                                       |
| --------------------------------- | ------------------------------------------------------------------------------ |
| Cores do tema (escuro e claro)    | [joca/theme/joca.json](joca/theme/joca.json)                                   |
| Forma, raios, letra e casca (web) | [apps/web/src/joca/design.css](apps/web/src/joca/design.css)                   |
| Tipos de letra                    | `apps/web/src/joca/fonts/`                                                     |
| Tema no telemóvel                 | `apps/mobile/src/joca/theme.ts`                                                |
| Componentes de base (web)         | `apps/web/src/components/ui/`, ver [10_web-ui.md](docs/internals/10_web-ui.md) |
| Marca e ícones                    | [joca/marca/LEIA-ME.md](joca/marca/LEIA-ME.md)                                 |

## Base

- Destaque: `#ff4500`. Sobre ele, texto e ícones são sempre brancos.
- Fundo escuro: vazio `#080808`, cartão `#171717`, superfície `#222222`. Há variante clara.
- Letra: Inter no texto, JetBrains Mono no código, Playfair Display nos títulos.
- Raios: 8, 10, 16, 20 e 24 px.
- A casca são cartões lado a lado sobre o fundo: barra, conversa, painel e terminal.

## Regras

- Reutilizar os componentes e os tokens que existem antes de criar outros.
- Sem barras de acento à esquerda, sem emojis, sem ícones em círculos, sem cartões dentro de cartões.
- Sem animações que repintam sem parar.
- Cada ecrã serve o computador e o telemóvel, em claro e escuro.
- Textos curtos, para quem não é técnico, em português de Portugal (com o AO90) e inglês.
