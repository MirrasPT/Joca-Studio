import type { ModelFile } from "../../../speech/SpeechModelStore.ts";

// Tiny Voca PT-PT 2.1 (José Rui, Apache-2.0), in the ONNX build. The tables are pronuncia-pt's,
// derived from the Natura dictionaries (MPL 1.1); both notices are in the app's credits.
const HF = "joserui/tiny-voca-pt-pt";
const HF_REVISION = "faba20309ed835125782d9fd72f70de0c0da9a63";
const GITHUB_REVISION = "5595cba4ff79a5c3587bc225bb9356b48d509e30";

const fromHub = (filename: string, size: number, sha256: string): ModelFile => ({
  id: HF,
  revision: HF_REVISION,
  filename,
  size,
  sha256,
});

// Stored under a name of their own: the store keeps every model file in one folder.
const table = (name: string, size: number, sha256: string): ModelFile => ({
  id: "joseruimemory/tiny-voca-pt-pt",
  revision: GITHUB_REVISION,
  filename: `tiny-voca-${name}`,
  url: `https://raw.githubusercontent.com/joseruimemory/tiny-voca-pt-pt/${GITHUB_REVISION}/docs/assets/${name}`,
  size,
  sha256,
});

export const TINY_VOCA_MODEL = fromHub(
  "onnx/tiny-voca-pt-pt-2.1.onnx",
  41_277_639,
  "5e535a01cd7690cd7525e408257f6e304b9f0506705ba201f92c4331f584209a",
);

export const TINY_VOCA_CONFIG = fromHub(
  "onnx/tiny-voca-pt-pt-2.1.json",
  1_945,
  "1582809ad7c34321a9452a33fcaf743c1b9117e61fc0f82d6934a3a258b6413a",
);

export const TINY_VOCA_TABLES = {
  abertas: table(
    "abertas.txt",
    4_803,
    "2c838f303a36af7a49972fc02553bcb9a385186d03b036af5960dbaf46dd37d6",
  ),
  ao90: table(
    "ao90.tsv",
    248_607,
    "8324ca2457bfa3d519299a403d0eec65697de079cbc15850b508ab9d8ab905cb",
  ),
  acentos: table(
    "ao90-acentos.tsv",
    6_566,
    "ac7fe0989e6a516d2b619a0712f6aafa697ee3e6dcd4add7e2b46312e606090a",
  ),
  brpt: table(
    "br-pt.tsv",
    1_655,
    "840afd60fc8c3b91edf624db9d13699be011840ca6cf8519288d299b7c9e3cef",
  ),
  pronunciadas: table(
    "pronunciadas.txt",
    25_286,
    "cd47136d89837ebd02739c9e5852f2090d8eeb95a99e0932488fa824acf01ddc",
  ),
  trema: table(
    "trema.tsv",
    11_984,
    "c2ece9e53011841fd658f2924c39b46f5d55381984a57233fa0349c91419eacf",
  ),
};

/** Everything an install needs besides the model. */
export const TINY_VOCA_EXTRA_FILES: ReadonlyArray<ModelFile> = [
  TINY_VOCA_CONFIG,
  ...Object.values(TINY_VOCA_TABLES),
];
