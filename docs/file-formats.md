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

One library file per style, the same files as in the Rust app. They are not read at startup: **Demos**, in the Song and Pattern Panels, reads `index.json` (the names of the songs and patterns of each file), then the file of the demo that is added. `index.json` is written by `scripts/sync_rust_assets.mjs`.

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
| `automations`  | same               | `Lane[]`  | —       | Automation lanes, when the song has some                      |

### Clip

| File key       | Runtime key | Type      | Default | Description                                      |
| -------------- | ----------- | --------- | ------- | ------------------------------------------------ |
| `patternId`    | `pattern`   | `string`  | —       | `id` of a pattern, never its name or its index   |
| `startMeasure` | same        | `integer` | `0`     | Measure where the clip starts, 0-based           |
| `measureCount` | same        | `number`  | `1`     | Length in measures of 4 beats, may be fractional |

A clip whose pattern is not in the file is dropped, with a warning.

### Automation lane

Source of truth: `src/model/automation_schema.js`. Lanes are written in the Rust app. This app plays and keeps them, but has no editor for them.

| File key     | Runtime key | Type      | Default | Description                                                      |
| ------------ | ----------- | --------- | ------- | ---------------------------------------------------------------- |
| `instrument` | same        | `string`  | —       | Name of the tracks it acts on, in every pattern of the song      |
| `target`     | same        | `string`  | —       | The control it sets, see below                                   |
| `points`     | same        | `Point[]` | `[]`    | `{step, value}`, `step` in sixteenths from the start of the song |
| `bypassed`   | same        | `boolean` | `false` | Kept but not played                                              |
| `rows`       | same        | `integer` | `1`     | Height of the lane in the Rust app                               |

A point holds until the next one. Its `value` is 0 to 1, or `null` to give the control back to the pattern. Three points or more on adjacent steps are a curve: the value glides between them. A lane replaces the track's own value and the LFO of the same control; the track itself never changes.

| Target                              | Effect of 0 to 1                                                         |
| ----------------------------------- | ------------------------------------------------------------------------ |
| `mute`, `solo`                      | On from 0.5. A `solo` silences the other instruments in every pattern    |
| `volume`                            | Silent at 0, then -60 dB to 0 dB                                         |
| `pan`                               | Left to right                                                            |
| `cutoff`                            | 20 Hz to 20 kHz, logarithmic. Turns on the filter of a track without one |
| `q`                                 | 0.707 to 18.707                                                          |
| `reverbMix`, `delayMix`             | Amount of the track's own reverb or delay                                |
| `delayFeedback`                     | 0 to 0.95                                                                |
| `saturation`                        | Amount                                                                   |
| `transpose`                         | -24 to 24 semitones, read as each note starts                            |
| `probability`                       | Chance that each note plays                                              |
| `groove` (formerly `swing`)         | Swing amount, in pairs of steps for a track without a swing              |
| `echoSend`, `reverbSend`, `compMix` | Kept, not played: this app has no such control                           |
| `bitcrush`, `hardClip`              | Kept, not played: this app has no such control                           |

A lane without an instrument or with another target is dropped.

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

| File key      | Runtime key | Type             | Default  | Description                                      |
| ------------- | ----------- | ---------------- | -------- | ------------------------------------------------ |
| `path`        | `url`       | `string`         | —        | Audio file, relative to `assets/kits/`. Required |
| `key`         | same        | `string`         | —        | Instrument id (`"KICK"`, `"CHH"`…). Required     |
| `displayName` | same        | `string`         | the path | Name shown in the app                            |
| `rootMidi`    | same        | `number \| null` | `null`   | MIDI note of the sample                          |
| `peakDb`      | same        | `number \| null` | `null`   | Peak level in dB                                 |
| `decay`       | same        | `number \| null` | `null`   | Decay in ms                                      |
| `gainDb`      | same        | `number`         | `0`      | Gain in dB                                       |
| `transpose`   | `tune`      | `number`         | `0`      | Tuning in semitones                              |

A kit export refers to its audio files; it does not contain them.

---

## Synth presets (`assets/data/synth_presets.json` and synth exports)

An object whose keys are the preset names (`"BASS_ANALOG"`…), the values a track stores in `synthPreset`. File and runtime names are identical. Missing groups and values take the values of `SYNTH_DEFAULTS` in `src/audio/synth_defaults.js`, and the ranges are in the Synth Editor chapter of the [user guide](../userguide-ordrumbox-v2.html).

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

Not shared with the Rust app. The settings themselves live in IndexedDB. The MCP tool `setColorScheme` adds a `colorScheme` key (1–4) here, applied at the next start of the app.
