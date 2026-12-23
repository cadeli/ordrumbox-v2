# orDrumbox - Free Online Drum Machine

orDrumbox is a browser-based beat maker and step sequencer. It provides a creative environment to build drum patterns using acoustic, vintage, and 8-bit kits without any software installation.

## Core Features

### Step Sequencer

- Programmable grid for note entry and track looping
- Support for complex polyrhythm and per-track swing settings
- Precision controls for pitch, volume, and panning per note
- Retrigger and Euclidean Fill with visual ghost notes (white for retrigger, lighter white for euclidean)
- Real-time visual feedback with step-by-step playback

### Track Variation

- Per-track variation slider (0–100%) for automatic beat randomization

### Synthesis & Automation

- Integrated Soft Synth with 3 VCOs (sine, triangle, sawtooth, square, random sample & hold), ADSR envelope, and filters
- FM synthesis: 5 selectable algorithms (2→1, 3→1, 3→2→1, 2+3→1, 2↔1) with a 0–1 amount
- Filter: TPT SVF with Lowpass, Highpass and Bandpass modes; track Q 0.707–18.707, synth Q 0.1–24 with a 12 or 24 dB slope
- Filter envelope modulation (sweeps cutoff from base frequency toward 20 kHz)
- White noise generator with mix and its own filter
- 2 LFOs with target routing: filter freq, per-VCO detune/octave/gain, master volume, noise mix, filter Q, filter envelope amount, FM amount/algo, envelope params, mod envelope params
- LFO sync to tempo (off/free, 1/1, 1/2, 1/4, 1/8, 1/16, 1/8T, 1/16T)
- AudioWorklet-based synthesis (requires AudioWorklet support)
- Per-track effects: Reverb, Delay, and Saturation

### Audio & Export

- High-quality WAV export for use in other DAWs
- MIDI import/export with track and program change support
- Real-time audio analysis and visualization
- Multiple drumkits with authentic sounds

### AI Generation

- Automatic Bass Line Generator
- Pattern Generator with style detection

### MCP Server

- Programmatic control via Model Context Protocol (MCP)
- Create and modify patterns and song arrangements, browse instruments and samples
- Setup: [MCP_SETUP.md](MCP_SETUP.md), tools: [MCP_TOOLS.md](MCP_TOOLS.md)

### MIDI Support

- Compatible with external MIDI controllers
- General MIDI (GM) standard support
- Import MIDI files into patterns (auto-maps instruments and drums)
- Export patterns to MIDI files

## Getting Started

1. Click **Start** on the waiting screen.
2. Choose a pattern and a drumkit with the **Pattern** and **Drumkit** dropdowns of the toolbar.
3. Press **▶** (or Space) to play.
4. Click an empty cell of the grid to add a note. Click a note to select and edit it, and click it again to delete it.
5. Click a track name to edit its sound, effects and loop.

The keys **Q–P** play the first 10 tracks and **1–9** mute tracks 1–9.

The [User Guide](https://www.ordrumbox.com/userguide-ordrumbox-v2.html) covers every panel, control and keyboard shortcut.

## Development

Requires Node.js 20.19+, 22.13+ or 24+.

```bash
npm install
npm run dev          # Vite dev server (port 3000)
npm test             # Run all unit tests (Vitest)
npm run test:watch   # Watch mode
npm run test:coverage # Test coverage (v8)
npm run build        # Production build
npm run typecheck    # Type check (JSDoc, tsc)
npm run lint         # ESLint
npm run format       # Prettier
```

The architecture, code conventions and test setup are described in [AGENTS.md](AGENTS.md).

### Desktop App (Electron)

The desktop wrapper is experimental. Electron is not part of the project's dependencies, so install it first, then build the app before starting it:

```bash
npm install --no-save electron electron-builder
npm run build
npm run electron:dev   # Run the desktop app
npm run electron:build # Build the installer (release/)
```

### End-to-End Tests (Playwright)

```bash
npx playwright test                         # Run all e2e tests
npx playwright test e2e/cold-start.spec.js  # Run a single spec
```

The dev server starts automatically. Projects, helpers and test conventions are in [AGENTS.md](AGENTS.md#e2e-tests-playwright).

### Dev Tools

- **`tools/live-vs-export.html`** — Compares real-time engine playback against offline WAV export. Open directly via `http://localhost:3000/tools/live-vs-export.html`.
- **`scripts/gm_to_ordrumbox_mapping.mjs`** — Dumps the full GM→orDrumbox auto-assign mapping for all 128 drums + 128 programs. Run with `node scripts/gm_to_ordrumbox_mapping.mjs`.

## Technical Details

- Framework: Vanilla JavaScript with ES6 modules
- Build Tool: Vite
- Test Framework: Vitest + Playwright
- Audio: Web Audio API with AudioWorklet synthesis
- Node Pool: Recycling of GainNode, BiquadFilterNode, and StereoPannerNode for reduced GC pressure
- Storage: IndexedDB for caching and settings, JSON for import/export
- Desktop: Electron wrapper
- PWA: Service Worker for offline support
- MCP Server: Model Context Protocol server for programmatic control

Global sound processing:

Compressor: threshold -18dB, ratio 8:1, attack 2ms, release 80ms, knee 3dB, makeup 8dB
Pre-Gain: 0 dB (input gain before compressor)
HighPass: 35 Hz (removes unwanted low frequencies)
LowPass: 18500 Hz (anti-aliasing)
MasterGain: 1.0

## Resources

- Detailed User Guide: https://www.ordrumbox.com/userguide-ordrumbox-v2.html
- File formats: [patterns](docs/pattern-json-format.md), [library, songs, kits and presets](docs/file-formats.md)
- MCP server: [setup](MCP_SETUP.md), [tools reference](MCP_TOOLS.md)
- Contributing: [AGENTS.md](AGENTS.md)
- GitHub Repository: https://github.com/cadeli/ordrumbox-v2
- Official Website: https://www.ordrumbox.com

## Screenshot

![ordrumbox-v2-online-screenshot ](https://www.ordrumbox.com/assets/images/ordrumbox-online-screenshot-small.png 'ordrumbox v2 online screenshot')

## License

orDrumbox is maintained by the community under the [MIT License](LICENSE).

The bundled UI display font **Press Start 2P** by CodeMan38 is not covered by
that licence: © 2012 The Press Start 2P Project Authors (cody@zone38.net), with
Reserved Font Name "Press Start 2P", licensed under the **SIL Open Font License
1.1**. The full license text ships with the font binary in
[`src/ui/fonts/OFL-PressStart2P.txt`](src/ui/fonts/OFL-PressStart2P.txt).

---

Copyright 2026 OrDrumbox Team
