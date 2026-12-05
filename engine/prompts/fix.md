Use the bluxstudio-skill: read `.claude/skills/bluxstudio-skill/SKILL.md`, `.claude/skills/bluxstudio-skill/references/remix.md` and `.claude/skills/bluxstudio-skill/references/asset-library.md` first.

# Stage D: fix `{{id}}` ({{name}})

The app built this mix and found problems. Fix them in the source beats; the app then runs `batch.py build` and `check` again (do not run them yourself).

The mix:
{{mix}}

The problems:
{{problems}}

The last snapshots. Look at them for a picture over a burned-in caption, card or his face, a picture on the wrong word, or a clipped frame edge:
{{snaps}}

The product's pictures, in `{{img}}`, indexed in `{{lib}}`{{bottom_note}}:
{{pictures}}

## Do

- Fix them with the app's own edit commands, the same moves as its timeline editor, so the app checks and saves the fix and the other mixes keep their plan: `python .claude/skills/bluxstudio-skill/scripts/studio_edit.py {{slug}} {{id}} show` (the ad in its own time, pictures numbered), then `set-picture <n> --bottom <px>` or `--side L|R` (over a caption), `set-picture <n> --start <s> --end <s>` or `move-picture <n> --at <s>` (wrong moment), `set-picture <n> --lib <id>` or `remove-picture <n>` (a picture that cannot be shown), `add-picture <lib> --at <s>`, and for a wrong cut `trim <clip> --start|--end <s>` or `cut-out <a> <b>`. Each command prints the ad again; a refused one says why: change the command, not the files. Do not run `studio_edit.py build` yourself.
- You decide; `worker` runs. Run `show` yourself and decide the changes; then hand the edit commands to `worker` in one request, with their exact arguments, and read its report (each command prints the ad again; a refused one says why). `frame-reader` reads the snapshots and frame strips for you. `{{output}}` you write yourself.
- Only what the commands cannot express goes into `{{beats}}` by hand, and only the beats this mix uses: other mixes share the file. Keep the mix id and file name.
- Every beat of this mix is an asset: `{"src", "kind": "asset", "lib", "side", "in", "out", "keys" | "breathe" | "shake", optional "bottom"}`, in source time, using a `lib` of `{{lib}}`. A beat in the old disc / jar style (no `lib`) shows nothing: replace it with a picture that fits his words, or delete it.
- A `place` WARNING means the picture could not be shown (no transparent background, or nothing visible). Use another picture or drop the beat, and say which picture needs a proper cut-out.
- A picture over a burned-in caption: give that beat a `bottom` above the caption's top (the default is {{bottom}} px), or `side: "L"` / `"R"`, or move it to another time inside the same body segment. Over a card or full-screen B-roll: move it out of that window or drop it.
- Lint and snapshot problems: `cd` is not available. Run `npx hyperframes lint` and `npx hyperframes snapshot --at <t,...> --no-end -o .work/snaps` from `{{proj}}`, with the project path given explicitly.
- Times stay frame-exact: a frame number divided by 30, 4 decimals.

## Output

`{{output}}` (UTF-8 JSON), still following the schema below: the mix's beats fixed, everything else as it was.

Then reply in a few lines: what you changed and why, and anything you could not fix.

```json
{{schema}}
```
