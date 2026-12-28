// Joca Studio — the files an isolated page may have from disk. They go inside the page itself, so
// its box needs no opening: only what the page names, from its own folder down, by link nowhere.
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Base64 from "effect/encoding/Base64";

import { resolveCanonicalFile } from "../../assets/AssetAccess.ts";
import { mediaFileRevision, openMediaFile, readOpenFile } from "../../assets/MediaFile.ts";
import { fillCss, fillPage, type FindPart, type PartKind } from "./pageParts.ts";

const TYPES: Record<PartKind, Readonly<Record<string, string>>> = {
  image: {
    ".avif": "image/avif",
    ".gif": "image/gif",
    ".ico": "image/x-icon",
    ".jpeg": "image/jpeg",
    ".jpg": "image/jpeg",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
  },
  style: { ".css": "text/css" },
  font: {
    ".otf": "font/otf",
    ".ttf": "font/ttf",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
  },
};

const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** Characters all files add to a page. With the page itself, under what a phone loads unasked. */
const MAX_ADDED = 20 * 1024 * 1024;
/** Times a page may use a file, repeats included: sheets that import each other multiply. */
const MAX_USES = 1_000;
const MAX_SHEET_DEPTH = 5;

/**
 * The folders and name an address leads to from `folder`, both counted from the page's own folder.
 * Null when it would leave that folder, or names something hidden or that is no plain name.
 */
function partPath(address: string, folder: ReadonlyArray<string>): ReadonlyArray<string> | null {
  const written = address
    .replace(/[\t\n\r]/g, "")
    .trim()
    .split(/[?#]/, 1)[0]!;
  if (/^[\\/]|%(?:2f|5c)/i.test(written)) return null;
  let decoded = written;
  try {
    decoded = decodeURIComponent(written);
  } catch {
    // "100%.png": the name as it is.
  }
  const names = [...folder];
  for (const name of decoded.split(/[\\/]/)) {
    if (name === "" || name === ".") continue;
    if (name === "..") {
      if (names.pop() === undefined) return null;
      continue;
    }
    // A colon opens another drive or a file's hidden stream, and "GIT~1" is how Windows also
    // calls ".git".
    if (/^\.|[:\u0000-\u001f]|~\d|[. ]$/.test(name)) return null;
    names.push(name);
  }
  return names;
}

interface PagePart {
  readonly kind: PartKind;
  readonly names: ReadonlyArray<string>;
  /** What it adds to the page. */
  readonly size: number;
  readonly revision: string;
  /** A sheet's text, or a picture's or font's `data:` address once read. */
  readonly text: string | null;
}

/**
 * Puts into the page the files it uses. Without `read` it only learns which ones there are:
 * `html` is then not the page to serve. `revisions` moves when any of them changes or appears.
 * `online` is for a page whose box has internet, `room` for the characters it may still take.
 */
export const readPageFiles = Effect.fn("JocaConteudo.readPageFiles")(function* (
  pagePath: string,
  html: string,
  read: boolean,
  { online = false, room = MAX_ADDED }: { online?: boolean; room?: number } = {},
) {
  const maxAdded = Math.min(room, MAX_ADDED);
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.dirname(pagePath);

  let sheetBytes = 0;
  const open = Effect.fnUntraced(
    function* (kind: PartKind, names: ReadonlyArray<string>, whole: boolean) {
      const typeOf = (file: string) => TYPES[kind][path.extname(file).toLowerCase()];
      if (names.length === 0 || typeOf(names.at(-1)!) === undefined) return null;
      // No link is followed, not even to look: one to another computer would sign in there.
      let asked = root;
      for (const name of names) {
        asked = path.join(asked, name);
        const linked = yield* fileSystem.readLink(asked).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
        if (linked) return null;
      }
      const file = yield* resolveCanonicalFile(asked);
      if (file === null) return null;
      const below = path.relative(root, file);
      if (path.isAbsolute(below) || below.split(/[\\/]/).some((name) => name.startsWith("."))) {
        return null;
      }
      const type = typeOf(file);
      if (type === undefined) return null;
      const opened = yield* openMediaFile(file);
      if (opened === null || opened.info.size > BigInt(MAX_FILE_BYTES)) return null;
      const size = Number(opened.info.size);
      if (kind === "style" && (sheetBytes += size) > maxAdded) return null;
      const bytes = whole || kind === "style" ? yield* readOpenFile(file, opened, size) : null;
      if (bytes === null && (whole || kind === "style")) return null;
      return {
        kind,
        names,
        size: kind === "style" ? size : Math.ceil((size * 4) / 3),
        revision: mediaFileRevision(opened.info),
        text:
          bytes === null
            ? null
            : kind === "style"
              ? // Nothing in it may close the element it goes in.
                new TextDecoder().decode(bytes).replace(/<\/(?=style)/gi, "<\\/")
              : `data:${type};base64,${Base64.encode(bytes)}`,
      } satisfies PagePart;
    },
    Effect.scoped,
    // A file that cannot be read is one more that is missing.
    Effect.orElseSucceed((): PagePart | null => null),
  );

  const known = new Map<string, PagePart | null>();
  const pass = () => {
    const wanted = new Map<string, readonly [PartKind, ReadonlyArray<string>]>();
    const used = new Map<string, PagePart>();
    let uses = 0;
    let added = 0;
    let missingParts = false;
    const missing = new Set<string>();
    const findFrom =
      (folder: ReadonlyArray<string>, above: ReadonlyArray<string>): FindPart =>
      (kind, address) => {
        if (++uses > MAX_USES || above.length > MAX_SHEET_DEPTH) return null;
        const names = partPath(address, folder);
        if (names === null) return null;
        const key = `${kind}:${names.join("/")}`;
        // A sheet that imports itself, or one it came from.
        if (above.includes(key)) return null;
        const part = known.get(key);
        if (part === undefined) wanted.set(key, [kind, names]);
        if (!part || added + part.size > maxAdded) return null;
        added += part.size;
        used.set(key, part);
        if (kind !== "style") return part.text ?? "data:,";
        return fillCss(
          part.text ?? "",
          findFrom(names.slice(0, -1), [...above, key]),
          (address, lost) => {
            missing.add(address.trim());
            if (lost !== "font") missingParts = true;
          },
          online,
        );
      };
    const page = fillPage(html, findFrom([], []), online);
    return {
      page: {
        ...page,
        missingParts: page.missingParts || missingParts,
        missing: [...page.missing, ...missing],
      },
      wanted,
      used,
    };
  };

  let found = pass();
  // Each pass finds what the sheets of the one before name.
  while (found.wanted.size > 0) {
    yield* Effect.forEach(
      found.wanted,
      ([key, [kind, names]]) =>
        open(kind, names, false).pipe(Effect.map((part) => known.set(key, part))),
      { concurrency: 4, discard: true },
    );
    found = pass();
  }
  if (read) {
    // Only what fits in the page is read whole.
    yield* Effect.forEach(
      Array.from(found.used).filter(([, { text }]) => text === null),
      ([key, { kind, names }]) =>
        open(kind, names, true).pipe(Effect.map((part) => known.set(key, part))),
      { concurrency: 4, discard: true },
    );
    found = pass();
  }
  return {
    ...found.page,
    revisions: Array.from(known, ([key, part]) => `${key}=${part?.revision ?? ""}`).sort(),
  };
});
