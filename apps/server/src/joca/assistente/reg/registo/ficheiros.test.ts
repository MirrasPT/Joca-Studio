// JOCA: REG
import { describe, expect, it } from "vite-plus/test";

import { diaDe, diaMenos, ficheirosAApagar } from "./ficheiros.ts";

describe("log files", () => {
  it("deletes only the days older than 90 days", () => {
    const nomes = [
      "2026-08-31.jsonl",
      "2026-09-01.jsonl",
      "2026-11-30.jsonl",
      "notas.txt",
      "2026-08-01.jsonl.tmp",
    ];
    expect(ficheirosAApagar(nomes, "2026-11-30", 90)).toEqual(["2026-08-31.jsonl"]);
  });

  it("reads UTC days", () => {
    expect(diaDe("2026-11-30T23:59:59.000Z")).toBe("2026-11-30");
    expect(diaDe("2026-12-01T00:30:00.000+01:00")).toBe("2026-11-30");
    expect(diaMenos("2026-03-01", 1)).toBe("2026-02-28");
  });
});
