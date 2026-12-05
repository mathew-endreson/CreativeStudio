Use the bluxstudio-skill: read `.claude/skills/bluxstudio-skill/SKILL.md` and `.claude/skills/bluxstudio-skill/references/remix.md` first.

# Stage E: revise `{{id}}` ({{name}})

The user watched the finished ad (`{{ad}}`) and asks for this change:

{{feedback}}

The mix:
{{mix}}

## Do

- Make the change through the app's own edit commands, the same moves as its timeline editor, so the app checks and saves it and the other mixes keep their plan. First `python .claude/skills/bluxstudio-skill/scripts/studio_edit.py {{slug}} {{id}} show` (the ad in its own time: clips, pictures, what he says; `show --words <clip>` lists a clip's words and silences to pick a cut), then one command per change, each printing the ad again:
  `trim <clip> --start <s> | --end <s>` (source time; `--ad` for the ad's time) · `split <s>` · `cut-out <a> <b>` · `delete-clip <clip>` · `move-clip <clip> <to>` · `set-role <clip> hook|body|cta` · `hold <clip> --from <s> --until <s>` · `add-picture <lib> --at <s> [--side L|R] [--bottom <px>] [--motion breathe|shake]` · `set-picture <n> [--start <s>] [--end <s>] [--lib <id>] [--side C|L|R] [--bottom <px>] [--size <px>] [--mirror on] [--pop a,b]` · `move-picture <n> --at <s>` · `remove-picture <n>`.
  A refused command says why (a picture outside its clip, two at once, a clip past its source's end): change the command, never the files, to get around it. Keep the mix id and its `file_name`: the app rebuilds, checks and re-renders it under the same name afterwards. Do not run `batch.py build`, `check`, `render` or `studio_edit.py build` yourself.
- You decide; `worker` runs. Run `show` yourself and decide the changes; then hand the edit commands to `worker` in one request, with their exact arguments, and read its report (a refused command says why: change the command, never the files). `frame-reader` reads frame strips for you. `{{output}}` you write yourself.
- Only what the commands cannot express goes into `{{beats}}` (schema at the end) or `{{src}}/mixes.json` by hand. Other mixes share that beats file: change only what this mix uses, or copy a shared beat under a new time if the change must not reach the others.
- The assets are the product's own pictures, in `{{img}}` and indexed in `{{lib}}`:
{{pictures}}
  A beat is `{"src", "kind": "asset", "lib", "side", "in", "out", "keys" | "breathe" | "shake", optional "bottom"}` in source time, one asset at a time, on the word that names it, never over a burned-in caption (`bottom` above it, or `side: "L"` / `"R"`). The default bottom edge is {{bottom}} px. A new picture the user dropped into the folder needs `python .claude/skills/bluxstudio-skill/scripts/asset_lib.py index {{img}}` and its keywords (`setmany`). If the feedback wants a picture the library lacks, say so in `notes` so the user can upload it. GPT draws one {{gpt_rule}}.
- If the feedback asks for something the footage does not have (words he does not say, a picture of an organ he does not name), do what the footage supports and say so in `notes`.
- Need to see a frame? `python .claude/skills/bluxstudio-skill/scripts/batch.py frames {{src}} <k> <first>-<last>` writes a strip to `{{src}}/work/look/`. The mix's own timeline is in `{{proj}}/.work/beats.json` (read it, do not edit it: build rewrites it).
- Times stay frame-exact (a frame number divided by 30, 4 decimals).

## Output

`{{output}}` (UTF-8 JSON): `{"changed": ["one line per change, for the user"], "notes": "what you could not do, or were unsure of"}`.

Then reply in a few lines.

```json
{{schema}}
```

The beats file keeps this shape:

```json
{{beats_schema}}
```
