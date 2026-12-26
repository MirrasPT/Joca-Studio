import { expect, it } from "vite-plus/test";

import { filesInAnswer } from "./ficheirosDaResposta.logica";

const refs = (text: string, root: string) =>
  filesInAnswer(text, root).map(({ resourceRef }) => resourceRef);

it("shows each linked document once and keeps files outside the project apart", () => {
  expect(
    refs(
      "[a](docs/plan.docx) [again](/work/app/docs/plan.docx) [b](/tmp/out.zip) [code](src/a.ts) [web](https://exemplo.pt/x.pdf)",
      "/work/app",
    ),
  ).toEqual([
    { _tag: "workspace-file", path: "docs/plan.docx" },
    { _tag: "media-file", path: "/tmp/out.zip" },
  ]);
});

it("reads Windows paths", () => {
  expect(refs("[a](<C:\\Users\\dev\\app\\out\\report.pdf>)", "C:\\Users\\dev\\app")).toEqual([
    { _tag: "workspace-file", path: "out/report.pdf" },
  ]);
});
