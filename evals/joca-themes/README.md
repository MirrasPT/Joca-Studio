# Joca themes

Checks the «Create theme» prompt (`apps/server/src/joca/temas/themePrompt.ts`) and its validation on the Codex text generation path, with the owner's own kind of requests: a new theme from a short Portuguese description, and adjustments to a previous theme. Run from `evals/` with a configured Codex login:

```sh
pnpm joca-themes --model gpt-6-luna --out runs/joca-themes
```

Use `--case <id> --samples 1` for a smoke run. By default the four cases run three times each (twelve short model calls on the cheapest Codex model). Read `results.json` against each case's rubric. A row with `invalid` means the answer failed the theme schema; `adjustments` lists what the app had to fix. A case fails when half or more of its samples miss the rubric. Add a case when a real request produces a theme that does not match what was asked.
