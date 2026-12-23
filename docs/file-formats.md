# Other File Formats

The JSON files other than patterns: the library, songs, drumkits, synth presets and settings. Patterns have their own page: [pattern-json-format.md](pattern-json-format.md).

As for patterns, the key names of the library, song and kit files are those of the orDrumbox Rust app, and `src/patterns/file_format.js` converts them to the names used at runtime. When a runtime name differs, it is given in the tables.

---

## Library (`assets/data/library.json`)

The patterns and arrangements the app starts with. The MCP server reads and writes this file.

| File key   | Runtime key | Type        | Description                                         |
| ---------- | ----------- | ----------- | --------------------------------------------------- |
| `info`     | `infos`     | `object`    | `name`, `description`, `date`, `application`, `url` |
| `bpm`      | same        | `number`    | Tempo of the library                                |
| `patterns` | same        | `Pattern[]` | Pattern library, shared by every arrangement        |
| `songs`    | same        | `Song[]`    | Arrangements                                        |

A bare array of patterns is accepted too.

### Demos (`assets/data/demos/`)

One library file per style, the same files as in the Rust app. They are not read at startup: **Demos** in the Song Panel reads `index.json` (the names of the songs and patterns of each file), then the file of the demo that is added. `index.json` is written by `scripts/sync_rust_assets.mjs`.

### Song (arrangement)

Source of truth: `src/model/song_schema.js`.

| File key       | Runtime key        | Type      | Default | Description                                                   |
| -------------- | ------------------ | --------- | ------- | ------------------------------------------------------------- |
| `id`           | same               | `string`  | —       | Stable id, derived from the name when missing                 |
| `name`         | same               | `string`  | `""`    | Arrangement name                                              |
| `description`  | same               | `string`  | `""`    | Free text                                                     |
| `bpm`          | same               | `number`  | `120`   | Tempo of the whole arrangement (20–300)                       |
| `loopMeasures` | `loopMeasureCount` | `integer` | —       | Loop length in measures. Missing or 0 = the whole arrangement |
| `clips`        | same               | `Clip[]`  | `[]`    | Clips, which may overlap                                      |

Song files may also contain `automations`, written by the Rust app. This app does not play them, and drops them when it loads a song.

### Clip

| File key       | Runtime key | Type      | Default | Description                                      |
| -------------- | ----------- | --------- | ------- | ------------------------------------------------ |
| `patternId`    | `pattern`   | `string`  | —       | `id` of a pattern, never its name or its index   |
| `startMeasure` | same        | `integer` | `0`     | Measure where the clip starts, 0-based           |
| `measureCount` | same        | `number`  | `1`     | Length in measures of 4 beats, may be fractional |

A clip whose pattern is not in the file is dropped, with a warning.

---

## Song export (`.odbox`)

JSON, written by **Export** in the Song Panel. It is the same structure as the library, flattened:

| File key          | Runtime key          | Type        | Description                       |
| ----------------- | -------------------- | ----------- | --------------------------------- |
| `name`            | same                 | `string`    | Song name                         |
| `description`     | same                 | `string`    | Free text                         |
| `date`            | same                 | `string`    | Date                              |
| `patterns`        | same                 | `Pattern[]` | Every pattern, required on import |
| `selectedPattern` | `selectedPatternIdx` | `integer`   | Index of the selected pattern     |
| `songs`           | same                 | `Song[]`    | Arrangements                      |
| `selectedSong`    | `selectedSongIdx`    | `integer`   | Index of the selected arrangement |
| `exportedAt`      | same                 | `number`    | Export time, in milliseconds      |

Unlike a pattern export, its patterns are written in full: defaults are kept, notes are objects, and they carry the recalculated `stepPercent`.

---

## Drumkits (`assets/data/kits.json` and kit exports)

`kits.json` is the list of the shipped kits. A kit export, written by **↓** in the Drumkit Manager, contains one kit.

| File key  | Runtime key   | Type       | Description                 |
| --------- | ------------- | ---------- | --------------------------- |
| `name`    | same          | `string`   | Kit name, required          |
| `info`    | `infos`       | `string`   | Short credit (shipped kits) |
| `desc`    | same          | `string`   | Description (shipped kits)  |
| `samples` | `instruments` | `Sample[]` | Samples, at least one valid |

| File key      | Runtime key    | Type             | Default  | Description                                      |
| ------------- | -------------- | ---------------- | -------- | ------------------------------------------------ |
| `path`        | `url`          | `string`         | —        | Audio file, relative to `assets/kits/`. Required |
| `key`         | same           | `string`         | —        | Instrument id (`"KICK"`, `"CHH"`…). Required     |
| `displayName` | `display_name` | `string`         | the path | Name shown in the app                            |
| `rootMidi`    | same           | `number \| null` | `null`   | MIDI note of the sample                          |
| `peakDb`      | same           | `number \| null` | `null`   | Peak level in dB                                 |
| `decay`       | same           | `number \| null` | `null`   | Decay in ms                                      |
| `gainDb`      | same           | `number`         | `0`      | Gain in dB                                       |
| `transpose`   | `tune`         | `number`         | `0`      | Tuning in semitones                              |

A kit export refers to its audio files; it does not contain them.

---

## Synth presets (`assets/data/synth_presets.json` and synth exports)

An object whose keys are the preset names (`"BASS_ANALOG"`…), the values a track stores in `synthPreset`. File and runtime names are identical. Missing groups and values take the defaults of `SYNTH_GROUP_DEFAULTS` in `src/ui/synth_editor/synth_editor_constants.js`, and the ranges are in the Synth Editor chapter of the [user guide](../userguide-ordrumbox-v2.html).

| Key                                     | Content                                                             |
| --------------------------------------- | ------------------------------------------------------------------- |
| `masterVolume`, `subGain`, `pitchPunch` | Numbers, 0–1                                                        |
| `vco1`, `vco2`, `vco3`                  | `gain`, `octave`, `detune`, `wave`                                  |
| `filter`                                | `type`, `freq`, `Q`, `drive`, `slope` (12 or 24 dB)                 |
| `filterEnv`                             | `filterEnvelopeAmount`                                              |
| `fm`                                    | `amount`, `algo`                                                    |
| `noise`                                 | `mix`, `filterType`, `filterFreq`, `filterQ`                        |
| `envelope`                              | `attack`, `decay`, `sustain`, `release`                             |
| `modEnvelope`                           | the same, plus `target`                                             |
| `lfo`, `lfo2`                           | `target`, `wave`, `freq`, `depth`, `sync` (`"off"` or a note value) |
| `instrument`, `style`                   | Classification of the shipped presets                               |

The shipped presets also contain groups such as `matrix`, `unison`, `voice`, `pitchEnv` and `filter2`. The synth voice of this app does not read them.

---

## Settings (`assets/data/settings.json`)

Not shared with the Rust app. The settings themselves live in IndexedDB. The MCP tool `setColorScheme` adds a `colorScheme` key (1–3) here, applied at the next start of the app.
