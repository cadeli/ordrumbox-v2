# Pattern JSON Format

The format of a pattern **file**: `assets/data/patterns/*.json`, pattern exports, and the entries of the `patterns` array in `library.json` and `.odbox` songs. The other files are described in [file-formats.md](file-formats.md).

## File names and runtime names

Files use the key names of the orDrumbox Rust app, so both apps share them. The running app, IndexedDB and the MCP tool arguments use other names for some keys. `src/patterns/file_format.js` converts between the two and is the only place that knows both.

In the tables below, **File key** is what a file contains and **Runtime key** is the name in the app and in the MCP tools ("same" when they are identical). A file written with runtime names is still read correctly; the exporter always writes file names.

Source of truth:

- `src/patterns/file_format.js`: file ↔ runtime names
- `src/model/pattern_schema.js`: `PATTERN_DEFAULTS`
- `src/model/track_schema.js`: `TRACK_DEFAULTS`, `TRACK_VALUE_RANGES`
- `src/core/note_schema.js`: `NOTE_DEFAULTS`, `NOTE_KEY_ORDER`, `NOTE_RECALCULATED`
- `src/patterns/exporter.js`: serialization and compaction
- `src/patterns/fixer.js`, `src/logic/commands/pattern_import.js`: validation and import

Every property is optional: a missing one takes its default, and the exporter omits values that are at their default. Unknown track and note keys are kept, so a file written by the Rust app does not lose its extra data.

---

## Pattern object

| File key        | Runtime key         | Type       | Default | Description                                                          |
| --------------- | ------------------- | ---------- | ------- | -------------------------------------------------------------------- |
| `id`            | same                | `string`   | `""`    | Stable id, assigned once. Songs refer to it. Always written when set |
| `name`          | same                | `string`   | `""`    | Pattern name                                                         |
| `beatCount`     | same                | `integer`  | `4`     | Beats in the pattern (1–16)                                          |
| `bpm`           | same                | `number`   | `120`   | Tempo                                                                |
| `description`   | same                | `string`   | `""`    | Free text                                                            |
| `tags`          | same                | `string[]` | `[]`    | Free tags. A runtime `{ style, type }` map is written as a list      |
| `tracks`        | same                | `Track[]`  | `[]`    | Tracks. An object with numeric keys is accepted too                  |
| `autoGenre`     | `_autoGenGenre`     | `string`   | —       | State of the auto generator                                          |
| `autoScale`     | `_autoGenScale`     | `string`   | —       | State of the auto generator                                          |
| `autoKeyOffset` | `_autoGenKeyOffset` | `number`   | —       | State of the auto generator                                          |

`application`, `url` and `_revision` are never written to a pattern file.

---

## Track object

This table is also the reference for track values: the ranges are `TRACK_VALUE_RANGES`, applied by `updateTrack()` in the app and by the MCP tools. Importing a file does not clamp.

| File key          | Runtime key          | Type              | Default         | Range / values                                        | Description                                                                    |
| ----------------- | -------------------- | ----------------- | --------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------ |
| `name`            | same                 | `string`          | `""`            | —                                                     | Instrument name (`"KICK"`, `"SNARE"`…)                                         |
| `samplePath`      | `sampleId`           | `string`          | `"NOT_DEFINED"` | —                                                     | Assigned sample                                                                |
| `autoAssign`      | `useAutoAssignSound` | `boolean`         | `true`          | —                                                     | Pick the sample from the track name. Forced to `false` when `useSynth` is true |
| `beatCount`       | same                 | `integer`         | `4`             | 1–16                                                  | Beats in this track, independent of the pattern                                |
| `stepsPerBeat`    | same                 | `integer`         | `4`             | 1–8                                                   | Steps in a beat                                                                |
| `loopLength`      | `loopAtStep`         | `integer \| null` | `null`          | 0–1024                                                | Loop point in steps. Missing = the whole track (`beatCount × stepsPerBeat`)    |
| `swingResolution` | same                 | `integer`         | `1`             | 1–8                                                   | Swing grid resolution                                                          |
| `swingAmount`     | same                 | `number`          | `0`             | 0–1                                                   | Swing intensity                                                                |
| `volume`          | `velocity`           | `number`          | `1`             | 0–1                                                   | Track volume                                                                   |
| `volumeLfo`       | `velocityLfo`        | `Lfo \| null`     | `null`          | —                                                     | LFO on the volume                                                              |
| `transpose`       | `pitch`              | `integer`         | `0`             | -24–24                                                | Track pitch offset in semitones                                                |
| `transposeLfo`    | `pitchLfo`           | `Lfo \| null`     | `null`          | —                                                     | LFO on the pitch                                                               |
| `pan`             | same                 | `number`          | `0`             | -1–1                                                  | Stereo pan. When missing, taken from the drum type of the track name           |
| `panLfo`          | same                 | `Lfo \| null`     | `null`          | —                                                     | LFO on the pan                                                                 |
| `solo`            | same                 | `boolean`         | `false`         | —                                                     | Solo                                                                           |
| `mute`            | same                 | `boolean`         | `false`         | —                                                     | Mute                                                                           |
| `mono`            | same                 | `boolean`         | `false`         | —                                                     | A new note cuts the previous one                                               |
| `useSynth`        | `useSoftSynth`       | `boolean`         | `false`         | —                                                     | Play a synth preset instead of a sample                                        |
| `synthPreset`     | `synthSoundKey`      | `string \| null`  | `null`          | —                                                     | Preset key (e.g. `"BASS_ANALOG"`)                                              |
| `filterType`      | same                 | `string`          | `"allpass"`     | `lowpass`, `highpass`, `bandpass`, `notch`, `allpass` | `allpass` = no filtering. The track editor does not offer `notch`              |
| `filterCutoff`    | `filterFreq`         | `number`          | `20`            | 20–20000                                              | Cutoff frequency in Hz                                                         |
| `filterCutoffLfo` | `filterFreqLfo`      | `Lfo \| null`     | `null`          | —                                                     | LFO on the cutoff                                                              |
| `filterQ`         | same                 | `number`          | `0.707`         | 0.707–18.707                                          | Resonance                                                                      |
| `filterQLfo`      | same                 | `Lfo \| null`     | `null`          | —                                                     | LFO on the resonance                                                           |
| `reverbType`      | same                 | `string`          | `"none"`        | `none`, `room`, `hall`, `plate`, `spring`, `gated`    | Reverb type                                                                    |
| `reverbMix`       | `reverbAmount`       | `number`          | `0`             | 0–1                                                   | Reverb mix                                                                     |
| `reverbOn`        | same                 | `boolean`         | `true`          | —                                                     | Reverb enabled                                                                 |
| `delayType`       | same                 | `string`          | `"tape"`        | `none`, `slap`, `tape`, `pingpong`                    | Delay type                                                                     |
| `delayBeats`      | `delayTime`          | `number`          | `1`             | 0–4                                                   | Delay time in beats                                                            |
| `delayMix`        | `delayDepth`         | `number`          | `0`             | 0–1                                                   | Delay mix                                                                      |
| `delayOn`         | same                 | `boolean`         | `true`          | —                                                     | Delay enabled                                                                  |
| `saturationType`  | same                 | `string`          | `"soft"`        | `soft`, `hard`, `tape`                                | Saturation type                                                                |
| `echoSend`        | `echoSend`           | `number`          | `0`             | 0–1                                                   | Level sent to the shared echo                                                  |
| `reverbSend`      | `reverbSend`         | `number`          | `0`             | 0–1                                                   | Level sent to the shared reverb                                                |
| `saturationSend`  | `saturationSend`     | `number`          | `0`             | 0–1                                                   | Level sent to the shared saturation                                            |
| `saturationMix`   | `saturationAmount`   | `number`          | `0`             | 0–1                                                   | Saturation drive                                                               |
| `saturationOn`    | `sat`                | `boolean`         | `true`          | —                                                     | Saturation enabled                                                             |
| `hitVariation`    | `variation`          | `number`          | `0`             | 0–100                                                 | Variation of position, velocity and pitch                                      |
| `noteVariation`   | `variation2`         | `number`          | `0`             | 0–100                                                 | Variation of the per-note properties                                           |
| `probability`     | same                 | `number`          | `1`             | 0–1                                                   | Base probability of every note                                                 |
| `noteKeys`        | same                 | `string[]`        | —               | —                                                     | Header of the compact note format                                              |
| `notes`           | same                 | `Note[]`          | `[]`            | —                                                     | Notes, as compact arrays or as objects                                         |

The runtime key `fxSelected` (the FX slot shown in the UI) is never written to a file.

### Auto-generation properties

| File key                    | Runtime key | Type      | Default | Range / values                                   | Description                                      |
| --------------------------- | ----------- | --------- | ------- | ------------------------------------------------ | ------------------------------------------------ |
| `autoMode`                  | `auto`      | `boolean` | `false` | —                                                | Regenerate the track at each loop                |
| `autoPitchChance`           | same        | `number`  | `50`    | 0–100                                            | Chance that the pitch is randomized              |
| `autoVelocityChance`        | same        | `number`  | `50`    | 0–100                                            | Chance that the velocity is randomized           |
| `autoSilenceChance`         | same        | `number`  | `50`    | 0–100                                            | Chance of a rest                                 |
| `autoFillChance`            | same        | `number`  | `50`    | 0–100                                            | Chance of a fill                                 |
| `autoGhostChance`           | same        | `number`  | `50`    | 0–100                                            | Chance of a ghost note                           |
| `autoRetriggerChance`       | same        | `number`  | `50`    | 0–100                                            | Chance of retriggers                             |
| `autoEuclideanChance`       | same        | `number`  | `50`    | 0–100                                            | Chance of a euclidean variant                    |
| `autoArpChance`             | same        | `number`  | `50`    | 0–100                                            | Chance of an arpeggio                            |
| `autoNoteProbabilityChance` | same        | `number`  | `50`    | 0–100                                            | Chance that the note probability is randomized   |
| `autoNoteProbabilityRange`  | same        | `number`  | `100`   | 0–100                                            | How far that draw goes (100 reaches down to 0.2) |
| `pitchRange`                | same        | `integer` | `12`    | 1–24                                             | Span of the pitch randomization, in semitones    |
| `pitchScaleLock`            | same        | `boolean` | `false` | —                                                | Keep randomized pitches in the scale             |
| `autoVariant`               | same        | `string`  | `""`    | `""`, `basic`, `fill`, `roll`, `sparse`, `dense` | Variation applied at each loop                   |
| `autoDensity`               | same        | `number`  | `-1`    | -1–1                                             | Density offset per loop, -1 = automatic          |
| `autoHitVariation`          | same        | `number`  | —       | —                                                | Written by the generator                         |
| `autoNoteVariation`         | same        | `number`  | —       | —                                                | Written by the generator                         |

---

## LFO object

Used by `volumeLfo`, `transposeLfo`, `panLfo`, `filterCutoffLfo` and `filterQLfo`. `null` disables the LFO.

| Key     | Type     | Default      | Description                                        |
| ------- | -------- | ------------ | -------------------------------------------------- |
| `type`  | `string` | `"sine"`     | `sine`, `triangle`, `sawtooth`, `square`, `random` |
| `freq`  | `number` | `1`          | Cycles per 4 beats, capped at 2                    |
| `min`   | `number` | target's min | Lowest value of the sweep                          |
| `max`   | `number` | target's max | Highest value of the sweep                         |
| `phase` | `number` | `0`          | Phase offset in cycles (0–1)                       |

---

## Note object

| File key               | Runtime key             | Type                                   | Default | Range     | Description                                                                                                      |
| ---------------------- | ----------------------- | -------------------------------------- | ------- | --------- | ---------------------------------------------------------------------------------------------------------------- |
| `velocity`             | same                    | `number`                               | `0.8`   | 0–1       | Note volume                                                                                                      |
| `beat`                 | same                    | `integer`                              | `0`     | ≥ 0       | Beat in the track, 0-based                                                                                       |
| `step`                 | `beatStep`              | `integer`                              | `0`     | ≥ 0       | Step **within the beat**, 0 to `stepsPerBeat - 1`                                                                |
| `pitch`                | same                    | `integer`                              | `0`     | —         | Pitch offset in semitones. Not renamed, unlike the track's                                                       |
| `pan`                  | same                    | `number`                               | `0`     | -1–1      | Stereo pan                                                                                                       |
| `cycle`                | `every`                 | `integer`                              | `1`     | 1–16      | Play once every N **passes of the pattern**: `(pass + cycleOffset) % cycle === 0`                                |
| `probability`          | `prob`                  | `number`                               | `1`     | 0–1       | Probability that the note plays                                                                                  |
| `retriggerRate`        | `rate`                  | `integer`                              | `1`     | 1–16      | Spacing of the hits: 1–7 = `rate/8` step, 8–16 = `rate - 7` steps (8 = 1 step)                                   |
| `retriggerCount`       | same                    | `integer`                              | `1`     | 1–16      | Number of hits, first one included. With `arp`, the number of arpeggio notes                                     |
| `arp`                  | same                    | `string \| number[] \| object \| null` | `null`  | —         | See below                                                                                                        |
| `retriggerProbability` | `arpTriggerProbability` | `number`                               | `1`     | 0–1       | Probability of each arpeggio note, retrigger and euclidean hit. The note itself is not affected                  |
| `euclideanPulses`      | `euclideanFill`         | `integer`                              | `0`     | 0–16      | Euclidean pulses up to the next note, 0 = off                                                                    |
| `euclideanRotation`    | same                    | `integer`                              | `0`     | 0–15      | Rotation of the euclidean hits, in steps                                                                         |
| `cycleOffset`          | `pos`                   | `integer`                              | `0`     | 0–15      | Which pass of the `cycle` plays. Not a timing offset                                                             |
| `arpScale`             | `_arpScale`             | `string`                               | —       | —         | Scale chosen in the Note Editor                                                                                  |
| `arpDirection`         | `_arpType`              | `string`                               | —       | —         | Direction chosen in the Note Editor                                                                              |
| `lengthSteps`          | same                    | `number`                               | `1`     | 0.25–1024 | How long the note is held, in steps of its track. A synth or MIDI note ends there, a sample plays to its own end |

`arp` takes one of these forms:

- an array of semitone intervals: `[0, 4, 7]`
- the same as text: `"0,4,7"`
- a direction, played on a default major-scale set: `"up"`, `"down"`, `"updown"`, `"random"`
- an object: `{ "intervals": [0, 4, 7], "direction": "up" }` (`direction` is `mode` at runtime)

Runtime notes also carry `stepPercent`, computed as `Math.round(beatStep * 100 / stepsPerBeat)`. Pattern files never contain it.

On import, a `step` beyond the end of its beat moves the note into the following beats.

---

## Compact notes

The exporter writes notes as arrays, which makes files about 40% smaller. `noteKeys` lists the properties used in the track, and position `i` of each note holds the value of `noteKeys[i]`. Default values at the end of a note are left out.

```json
{
    "noteKeys": ["velocity", "beat", "step", "pitch"],
    "notes": [[0.4], [0.9, 1], [0.35, 1, 2], [0.35, 2, 2, -3]]
}
```

| Note               | Meaning                                      |
| ------------------ | -------------------------------------------- |
| `[0.4]`            | velocity 0.4, everything else at its default |
| `[0.9, 1]`         | velocity 0.9, beat 1                         |
| `[0.35, 1, 2]`     | velocity 0.35, beat 1, step 2                |
| `[0.35, 2, 2, -3]` | velocity 0.35, beat 2, step 2, pitch -3      |

A note with only default values is an empty array, so a track may contain `"notes": [[]]`.

`noteKeys` must not repeat a key, and known keys must follow the order of the note table above. Unknown keys are allowed. If the header breaks these rules, the import reports an error and drops the notes of that track.

---

## Examples

The smallest valid pattern is `{}`.

A fuller one, mixing object and compact notes:

```json
{
    "id": "demo-beat",
    "name": "Demo Beat",
    "bpm": 128,
    "description": "A test pattern",
    "tags": ["test", "demo"],
    "tracks": [
        {
            "name": "KICK",
            "samplePath": "matt/KICK.wav",
            "autoAssign": false,
            "volume": 0.9,
            "transpose": -2,
            "pan": -0.3,
            "filterType": "lowpass",
            "filterCutoff": 800,
            "filterQ": 1.2,
            "saturationMix": 0.4,
            "volumeLfo": { "type": "sine", "freq": 2, "min": 0.3, "max": 1, "phase": 0 },
            "notes": [
                { "velocity": 1 },
                { "velocity": 0.7, "step": 2, "probability": 0.5 },
                { "velocity": 0.85, "beat": 1, "pitch": -3, "retriggerCount": 3, "retriggerRate": 4, "arp": [0, 7, 12] }
            ]
        },
        {
            "name": "SNARE",
            "noteKeys": ["velocity", "beat", "step", "cycle", "retriggerCount", "cycleOffset"],
            "notes": [
                [0.9, 1],
                [0.6, 3, 2, 4, 3, 1]
            ]
        },
        {
            "name": "BASS",
            "autoAssign": false,
            "useSynth": true,
            "synthPreset": "BASS_ANALOG",
            "stepsPerBeat": 8,
            "loopLength": 16,
            "noteKeys": ["beat", "step", "pitch"],
            "notes": [[], [0, 4, 7], [1, 0, 12]]
        }
    ]
}
```

---

## Import

`validatePatternJson()` rejects a file when:

- the top level is not an object
- `tracks` is present but is not an array or an object
- a track is not an object
- there are more than 64 tracks, or more than 10,000 notes in total

`importPatternFromJson()` then:

1. Converts file names to runtime names (`patternFromFile()`).
2. Copies the pattern, its tracks and its notes, expanding compact notes.
3. Runs `fixPattern()`, which makes sure the pattern has an `id`, fills a missing `pan` and every other missing default, forces `useAutoAssignSound` to `false` on synth tracks, and moves notes whose step overflows their beat.

## Export

`Exporter.export()`:

1. Drops the values at their default and the recalculated keys. It keeps `id`, and it keeps a `pan` that differs from the one the track name would give.
2. Rounds to 2 decimals. Tracks: volume, pan, swing amount, cutoff, Q, and the reverb, delay and saturation values. Notes: velocity, pan, probability and retrigger rate.
3. Writes the notes in compact form with their `noteKeys`.
4. Converts runtime names to file names (`patternToFile()`), dropping the runtime-only keys.
