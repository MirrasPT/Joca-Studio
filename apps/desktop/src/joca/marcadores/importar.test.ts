import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

import {
  importChromiumBookmarks,
  importFirefoxBookmarks,
  parseChromiumBookmarks,
} from "./importar.ts";

const fixtureProfile = NodeURL.fileURLToPath(
  new URL("./fixtures/chromium-perfil", import.meta.url),
);

const run = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Scope.Scope>) =>
  effect.pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe("importChromiumBookmarks", () => {
  it.effect("reads the bar and other roots from a profile's Bookmarks file", () =>
    run(
      Effect.gen(function* () {
        const result = yield* importChromiumBookmarks(fixtureProfile);
        expect(result.bar).toEqual([
          {
            type: "url",
            id: "aaaaaaaa-0000-4000-8000-000000000001",
            title: "Example",
            url: "https://example.com/",
          },
          {
            type: "folder",
            id: "aaaaaaaa-0000-4000-8000-000000000002",
            title: "Work",
            children: [
              {
                type: "url",
                id: "aaaaaaaa-0000-4000-8000-000000000003",
                title: "Docs",
                url: "https://example.org/docs",
              },
            ],
          },
        ]);
        expect(result.other.map((node) => node.title)).toEqual(["Later"]);
        expect(result.skipped).toBe(1);
      }),
    ),
  );

  it.effect("fails with not-found when the profile has no Bookmarks file", () =>
    run(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const empty = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-bookmarks-test-" });
        const error = yield* Effect.flip(importChromiumBookmarks(empty));
        expect(error.reason).toBe("not-found");
      }),
    ),
  );

  it("keeps mobile bookmarks in a folder under other", () => {
    const result = parseChromiumBookmarks({
      roots: {
        bookmark_bar: { children: [] },
        other: { children: [] },
        synced: { children: [{ type: "url", guid: "m", name: "Phone", url: "https://m.test/" }] },
      },
    });
    expect(result.other).toEqual([
      {
        type: "folder",
        id: "synced",
        title: "Mobile bookmarks",
        children: [{ type: "url", id: "m", title: "Phone", url: "https://m.test/" }],
      },
    ]);
  });
});

describe("importFirefoxBookmarks", () => {
  it.effect("maps the toolbar to the bar and menu and unfiled to other", () =>
    run(
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const directory = yield* fileSystem.makeTempDirectoryScoped({
          prefix: "joca-bookmarks-test-",
        });
        const database = new NodeSqlite.DatabaseSync(`${directory}/places.sqlite`);
        database.exec(`
          create table moz_places (id integer primary key, url text);
          create table moz_bookmarks (
            id integer primary key, type integer, fk integer, parent integer,
            position integer, title text, guid text
          );
          insert into moz_places values (1, 'https://toolbar.test/'), (2, 'https://menu.test/'),
            (3, 'place:sort=8&maxResults=10'), (4, 'https://unfiled.test/');
          insert into moz_bookmarks values
            (1, 2, null, 0, 0, '', 'root________'),
            (2, 2, null, 1, 0, 'menu', 'menu________'),
            (3, 2, null, 1, 1, 'toolbar', 'toolbar_____'),
            (5, 2, null, 1, 3, 'unfiled', 'unfiled_____'),
            (10, 1, 1, 3, 1, 'Toolbar link', 'b10'),
            (11, 1, 3, 3, 0, 'Most visited', 'b11'),
            (12, 3, null, 2, 1, null, 'b12'),
            (13, 1, 2, 2, 0, 'Menu link', 'b13'),
            (14, 1, 4, 5, 0, 'Unfiled link', 'b14');
        `);
        database.close();

        const result = yield* importFirefoxBookmarks(directory);
        expect(result.bar).toEqual([
          { type: "url", id: "b10", title: "Toolbar link", url: "https://toolbar.test/" },
        ]);
        expect(result.other).toEqual([
          { type: "url", id: "b14", title: "Unfiled link", url: "https://unfiled.test/" },
          {
            type: "folder",
            id: "menu________",
            title: "Bookmarks Menu",
            children: [{ type: "url", id: "b13", title: "Menu link", url: "https://menu.test/" }],
          },
        ]);
        expect(result.skipped).toBe(2);
      }),
    ),
  );
});
