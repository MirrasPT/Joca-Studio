// JOCA: COFRE-SRV — a page as `guarda.ts` sees it: the address of each frame, the main one first.
import type { ValorDoCofre } from "./redigir.ts";
import type { Page } from "playwright-core";

export const paginaEm = (...enderecos: ReadonlyArray<string>) => {
  const molduras = enderecos.map((endereco) => ({ url: () => endereco }));
  return {
    mainFrame: () => molduras[0],
    frames: () => molduras,
  } as unknown as Pick<Page, "frames" | "mainFrame">;
};

/** One of each kind of thing a vault keeps, all invented. */
export const COFRE_INTEIRO: ReadonlyArray<ValorDoCofre> = [
  "1234",
  "2026",
  "482913",
  "654321",
  "Hunter2-Teste",
  "4111111111111111",
  { valor: "737", tipo: "cvc" },
  { valor: "12/2028", tipo: "expiry" },
  { valor: "Maria Teste Inventada", tipo: "name" },
  { valor: "maria@exemplo.test", tipo: "email" },
  { valor: "+351 912 345 678", tipo: "phone" },
  { valor: "PT245678901", tipo: "nif" },
  { valor: "Rua das Flores 12, 2.º Dto, 4700-123 Braga", tipo: "address" },
  { valor: "4700-123", tipo: "postalCode" },
];

/** Pages anyone opens, each element's text apart. None shows anything of `COFRE_INTEIRO`. */
export const PAGINAS_NORMAIS: Readonly<Record<string, ReadonlyArray<string>>> = {
  "loja: lista": ["Sapatos", "1.234 artigos", "Ténis azul", "49,90 €", "Botas", "1.234,00 €"],
  "loja: páginas": ["Resultados", "1", "2", "3", "4", "5", "Seguinte"],
  "loja: páginas em linha": ["Página 1 2 3 4 5 de 20", "1 234 resultados"],
  "loja: tamanhos": ["Tamanho", "34", "36", "38", "40", "42", "Cor", "Preto"],
  "loja: carrinho": ["Carrinho", "2 x 617,00 €", "Total 1 234,00 €", "IVA 230,74 €"],
  "loja: ficha": ["Portátil", "Ref. LX-12-34-A", "1,234 avaliações", "4,7 em 5", "16 GB"],
  "loja: rodapé": ["Copyright 2026 Loja Inventada", "Livro de reclamações", "Contactos"],
  "loja: entrega": ["Entrega em Braga", "Rua das Flores", "Chega a 29/12/2026", "Portes 3,99 €"],
  "banco: saldo": ["Conta à ordem", "Saldo 12.341,23 €", "Disponível 12 341,23 €"],
  "banco: movimentos": ["23/12/2026", "Supermercado", "-12,34 €", "22/12/2026", "Café", "-1,20 €"],
  "banco: cartão": ["Cartão", "•••• 4242", "Válido até 11/2029", "Limite 1.500,00 €"],
  "banco: IBAN de outra pessoa": ["PT50 0002 0123 9876 5432 1015 4", "João Outro"],
  "banco: câmbio": ["EUR/USD", "1.0826", "EUR/GBP", "0.8291", "EUR/JPY", "164.82"],
  "banco: crédito": ["Prestação 482,91 €", "TAEG 4,829 %", "Prazo 360 meses"],
  "notícias: capa": ["23 de dezembro de 2026", "Governo aprova medidas", "Há 12 minutos"],
  "notícias: Boeing": ["Boeing 737 aterra de emergência", "O voo levava 189 pessoas"],
  "notícias: eleições": ["Eleições 2026", "Lista A 48,29 %", "Lista B 13,2 %", "2.026.000 votos"],
  "notícias: tempo": ["Braga", "12 °", "8 °", "Vento 34 km/h", "Humidade 73 %"],
  "notícias: hora": ["Atualizado às 12:34", "Publicado às 20:26", "Lisboa"],
  "notícias: desporto": ["Maria Teste ganha", "7-3, 7-5", "Inventada a tática", "Volta 12"],
  "tabela: números": ["1", "2", "3", "4", "4", "8", "2", "9", "1", "3", "7", "3", "7"],
  "tabela: população": ["Braga 193.324", "Porto 231.800", "Faro 67.622", "Ano 2021"],
  "tabela: notas": ["Ana", "12", "34", "Rui", "14", "15", "Eva", "20", "26"],
  "tabela: horário": ["12:00", "12:34", "13:10", "20:20", "20:26", "20:32"],
  "tabela: medidas": ["12,34 cm", "7,37 cm", "482,913 kg", "65.4321 N", "41.234567"],
  "tabela: versões": ["v1.2.34", "v7.3.7", "v20.26", "build 12345", "2028.12.1"],
  "fatura de outra pessoa": ["Fatura FT 2026/1235", "João Outro", "NIF 298765432", "Rua Nova 8"],
  "fatura: mesma rua": ["Ana Outra", "Rua das Flores 125", "4700-124 Braga", "NIF 212345678"],
  "fatura: mesmo andar": ["Rui Outro", "Avenida Central 7, 2.º Dto", "4710-229 Braga"],
  "fatura: telefone": ["Tel. +351 912 345 687", "Fax +351 253 000 000", "geral@outra.test"],
  receita: ["Bolo", "1. Bater 4 ovos", "2. Juntar 200 g", "3. Levar a 180 °", "4. Servir"],
  índice: ["1 Introdução", "2 Método", "3 Resultados", "4 Discussão", "5 Notas"],
  calendário: Array.from({ length: 31 }, (_, dia) => String(dia + 1)),
  "calendário de 2028": ["Dezembro", "Sexta, 1", "Janeiro 2029", "Segunda, 1"],
  contador: ["Faltam", "12", "dias", "3", "horas", "45", "minutos"],
  fórum: ["maria deixou um comentário", "Há 3 anos", "1234567 visitas", "#12345"],
  código: ["const a = 12345;", "0x1234ab", "id=91234567", "a1234", "1234px"],
  mapa: ["41.5518, -8.4229", "N 41° 33'", "Rua das Flores, Braga", "2,1 km"],
  bilhetes: ["Voo TP 1235", "Lugar 12A", "Porta 34", "Embarque 20:25", "Boeing 737-800"],
  ajuda: ["Ligue 808 200 201", "Dias úteis, 9h-18h", "Resposta em 24 h", "© 2020-2026"],
};
