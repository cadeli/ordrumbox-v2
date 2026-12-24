/**
 * Synth voice AudioWorkletProcessor, inlined as a string for WorkletLoader.
 *
 * A port of the Rust app's voice (`ordrumbox-dsp/src/synth.rs`): three oscillators with
 * FM, unison, ring modulation and hard sync, a sub-oscillator, filtered noise, drive, a
 * state-variable filter with its envelope, a second filter, an ADSR, a modulation and a
 * pitch envelope, and two LFOs, all routed by the modulation matrix.
 *
 * Messages:
 *   note    {time, releaseTime, serial, patch}  a note to play at `time` (audio clock).
 *           Notes wait in a queue; a "mono" or "legato" one plays over the one sounding.
 *   patch   {patch}        the sound edited while it plays
 *   release {time}         ends the note by then, and drops the notes that start later
 *   table   {index, cycles}  a wavetable (`audio/wavetables.js`), shared by every voice
 *   reset, setPooled       see SynthVoicePool
 *
 * `patch` is what `synthPatch()` (`audio/synth_patch.js`) returns: the numbers below that
 * index a list (waves, filter types, matrix slots) are places in that module's lists.
 */
const SYNTH_VOICE_PROCESSOR_SOURCE = `
const TAU = 2 * Math.PI;
const LN2_PER_CENT = Math.LN2 / 1200;
const SILENT = 0.001;
const MIN_FREQ = 20, MAX_FREQ = 20000;
const MIN_Q = 0.1, MAX_Q = 24;
const MAX_LAYERS = 8;

// Slots of the matrix, numbered as in synth_patch.js
const M_FILTER = 0, M_DETUNE = 1, M_VOLUME = 4, M_GAIN = 5, M_FILTER_ENV = 8, M_Q = 9, M_NOISE_MIX = 10,
    M_SUB = 11, M_DRIVE = 12, M_NOISE_FREQ = 13, M_NOISE_Q = 14, M_FM = 15, M_FM_ALGO = 16, M_ENV = 17,
    M_MOD_ENV = 21, M_WIDTH = 25, M_NOISE_RATE = 28, M_PITCH_ENV = 29, M_PITCH_DECAY = 30, M_RING = 31,
    M_FILTER2 = 32, M_BALANCE = 33, SLOT_COUNT = 34;
// Moved where they are used, from the sources of that very sample
const L_OPEN = 0, L_PITCH = 1, L_FM = 2, L_SHAPE = 3;
// Sources of the matrix
const S_LFO1 = 1, S_LFO2 = 2, S_ENV = 3, S_MOD_ENV = 4, S_VELOCITY = 5, S_KEY = 6, S_RANDOM = 7;

const SINE_SIZE = 4096;
const SINE = Float32Array.from({ length: SINE_SIZE }, (_, i) => Math.sin(TAU * i / SINE_SIZE));

const CYCLE_SIZE = 2048, FRAME_COUNT = 8, LEVEL_COUNT = 9;
const FIRST_TABLE_WAVE = 8;
/** The wavetables received, by wave less FIRST_TABLE_WAVE: shared by every voice of the context. */
const TABLES = [];

function within(x, lo, hi) {
    return x > lo ? (x < hi ? x : hi) : lo;
}

function wrap(x) {
    const r = x - Math.floor(x);
    return r === 1 ? 0 : r;
}

function centsRatio(cents) {
    return cents === 0 ? 1 : Math.exp(cents * LN2_PER_CENT);
}

function lookup(table, offset, size, phase) {
    const index = wrap(phase) * size;
    const i = Math.floor(index);
    const fraction = index - i;
    return table[offset + (i & (size - 1))] * (1 - fraction) + table[offset + ((i + 1) & (size - 1))] * fraction;
}

const sine = (phase) => lookup(SINE, 0, SINE_SIZE, phase);

function polyBlep(t, dt) {
    if (dt <= 0.00001 || dt >= 0.5) return 0;
    if (t < dt) {
        const n = t / dt;
        return n + n - n * n - 1;
    }
    if (t > 1 - dt) {
        const n = (t - 1) / dt;
        return n * n + n + n + 1;
    }
    return 0;
}

function triangle(phase) {
    if (phase < 0.25) return phase * 4;
    return phase < 0.75 ? 2 - phase * 4 : phase * 4 - 4;
}

function skew(phase, width) {
    const fromTrough = (phase + width * 0.5) % 1;
    return fromTrough < width ? fromTrough / width * 2 - 1 : 1 - (fromTrough - width) / (1 - width) * 2;
}

function warpPhase(phase, width) {
    return phase < width ? 0.5 * phase / width : 0.5 + 0.5 * (phase - width) / (1 - width);
}

// Same formula as getLfoWaveformValue(): one value a cycle
function sampleAndHold(cycle) {
    let rng = (cycle * 1234567 + 890123) | 0;
    rng ^= rng << 13;
    rng ^= rng >> 17;
    rng ^= rng << 5;
    return (rng | 0) / 2147483648;
}

function readTable(index, phase, dt, width) {
    const table = TABLES[index];
    if (!table) return sine(phase);
    const harmonics = within(Math.floor(0.5 / dt), 1, 256);
    const level = LEVEL_COUNT - 1 - (31 - Math.clz32(harmonics));
    const place = within((width - 0.02) / 0.96, 0, 1) * (FRAME_COUNT - 1);
    const frame = Math.min(Math.floor(place), FRAME_COUNT - 2);
    const at = (frame * LEVEL_COUNT + level) * CYCLE_SIZE;
    const before = lookup(table, at, CYCLE_SIZE, phase);
    const after = lookup(table, at + LEVEL_COUNT * CYCLE_SIZE, CYCLE_SIZE, phase);
    return before + (after - before) * (place - frame);
}

function oscillator(wave, phase, dt, cycle, width) {
    switch (wave) {
        case 0: return sine(phase);
        case 1: return triangle(phase);
        case 2: return phase * 2 - 1 - polyBlep(phase, dt);
        case 3: return (phase < width ? 1 : -1) + polyBlep(phase, dt) - polyBlep((phase + 1 - width) % 1, dt);
        case 4: return sampleAndHold(cycle);
        case 5: return sine(sine(phase) * (1 + 4 * width) * 0.25);
        case 6: return sine(warpPhase(phase, width));
        case 7: return skew(phase, width);
        default: return readTable(wave - FIRST_TABLE_WAVE, phase, dt, width);
    }
}

// An LFO starts at its lowest value
function lfoWave(phase, wave) {
    const p = wrap(phase - 0.25);
    if (wave === 0) return Math.sin(TAU * p);
    if (wave === 1) return triangle(p);
    if (wave === 2) return p * 2 - 1;
    if (wave === 3) return p < 0.5 ? 1 : -1;
    return sampleAndHold(Math.floor(phase));
}

const phaseStep = (frequency) => within(frequency / sampleRate, -0.49, 0.49);

function xorshift32(state) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
}

const NOISE_SEED = 54321;
const noiseSeed = (serial) => ((NOISE_SEED ^ Math.imul(serial - 1, 0x9E3779B1)) >>> 0) || NOISE_SEED;
const noiseSample = (state) => state / 2147483648 - 1;

// Share of an offset a sample keeps, 1 % being left after the decay
const fallPerSample = (seconds) => Math.pow(0.01, 1 / (Math.max(seconds, 0.001) * sampleRate));

// ── Filters ──────────────────────────────────────────────────────

const cutoffCoefficient = (freq) =>
    Math.tan(Math.PI * Math.min(within(freq, MIN_FREQ, MAX_FREQ), sampleRate * 0.45) / sampleRate);

const RESONANT_SHARE = Math.SQRT1_2 / 1.3065629648763765;
const FLAT_DAMPING = 1 / 0.541196100146197;

class Coefficients {
    set(g, k) {
        g = within(g, 0.0001, 10);
        this.k = within(k, RESONANT_SHARE / MAX_Q, 1 / MIN_Q);
        this.a1 = 1 / (1 + g * (g + this.k));
        this.a2 = g * this.a1;
        this.a3 = g * this.a2;
        return this;
    }
}

const settled = (z) => (Math.abs(z) < 1e-15 || !Number.isFinite(z) ? 0 : z);

class Svf {
    constructor() {
        this.z1 = 0;
        this.z2 = 0;
    }

    step(x, c, type) {
        const v3 = x - this.z2;
        const v1 = c.a1 * this.z1 + c.a2 * v3;
        const v2 = this.z2 + c.a2 * this.z1 + c.a3 * v3;
        this.z1 = settled(2 * v1 - this.z1);
        this.z2 = settled(2 * v2 - this.z2);
        if (type === 0) return v2;
        if (type === 2) return v1;
        const high = x - c.k * v1 - v2;
        return type === 1 ? high : v2 + high;
    }
}

// The one or two stages of the first filter: a steep one keeps a single resonance
class FilterStages {
    constructor() {
        this.first = new Coefficients();
        this.second = new Coefficients();
        this.gain = 1;
    }

    set(g, k, type, isSteep) {
        this.gain = 1;
        if (!isSteep) this.first.set(g, k);
        else if (type < 2) {
            this.first.set(g, FLAT_DAMPING);
            this.second.set(g, k * RESONANT_SHARE);
        } else {
            this.first.set(g, k);
            this.second.set(g, k);
            if (type === 2) this.gain = k;
        }
        return this;
    }
}

// ── Drive ────────────────────────────────────────────────────────

function softClip(x) {
    if (Math.abs(x) >= 3) return Math.sign(x);
    const square = x * x;
    return x * (27 + square) / (27 + 9 * square);
}

// Louder in, the same level out: a sample at 0.5 stays at 0.5
class DriveStage {
    constructor(gainMax, biasMax) {
        this.gainMax = gainMax;
        this.biasMax = biasMax;
    }

    set(drive) {
        this.gain = Math.pow(this.gainMax, drive);
        this.bias = drive * this.biasMax;
        this.offset = softClip(this.bias);
        const reached = softClip(this.gain * 0.5 + this.bias) - this.offset;
        this.level = reached > 0 ? 0.5 / reached : 1;
        this.wet = Math.min(1, drive / 0.2);
    }

    apply(x) {
        const clipped = (softClip(this.gain * x + this.bias) - this.offset) * this.level;
        return x + (clipped - x) * this.wet;
    }
}

const DC_POLE = within(1 - TAU * 10 / sampleRate, 0, 1);

class DcBlocker {
    constructor() {
        this.input = 0;
        this.output = 0;
    }

    apply(x) {
        this.output = settled(x - this.input + DC_POLE * this.output);
        this.input = x;
        return this.output;
    }
}

// ── Envelopes ────────────────────────────────────────────────────

const INSTANT = 0.0001;
const IDLE = 0, ATTACK = 1, DECAY = 2, SUSTAIN = 3, RELEASE = 4;

class Envelope {
    constructor() {
        this.segment = ATTACK;
        this.level = 0;
        this.start = 0;
        this.releaseLevel = 0;
        this.floor = 0;
    }

    // Again from where it is, for a note played over another
    restart(t) {
        this.floor = this.level;
        this.segment = ATTACK;
        this.start = t;
    }

    release(t) {
        if (this.segment === IDLE || this.segment === RELEASE) return;
        this.releaseLevel = this.level;
        this.segment = RELEASE;
        this.start = t;
    }

    // Level 0-1 at t; adsr holds the four stages
    step(t, adsr, isSquared) {
        if (this.segment === IDLE) return 0;
        let dt = t - this.start;
        if (this.segment === ATTACK) {
            const attack = adsr[0];
            if (attack <= INSTANT || dt >= attack) {
                this.level = 1;
                this.segment = DECAY;
                this.start = t;
                dt = 0;
            } else {
                const norm = Math.max(0, dt / attack);
                this.level = this.floor + (1 - this.floor) * (isSquared ? norm * norm : norm);
            }
        }
        if (this.segment === DECAY) {
            const decay = adsr[1];
            if (decay <= INSTANT || dt >= decay) this.segment = SUSTAIN;
            else {
                const norm = within(1 - dt / decay, 0, 1);
                this.level = adsr[2] + (1 - adsr[2]) * norm * norm * norm;
            }
        }
        if (this.segment === SUSTAIN) this.level = adsr[2];
        if (this.segment === RELEASE) {
            const release = adsr[3];
            if (release <= INSTANT || dt >= release) {
                this.level = 0;
                this.segment = IDLE;
            } else {
                const norm = within(1 - dt / release, 0, 1);
                this.level = this.releaseLevel * norm * norm * norm;
            }
        }
        return this.level > 0 ? this.level : 0;
    }
}

// The filter's rise and fall with the attack and decay of the amplitude
class SweepEnvelope {
    constructor() {
        this.segment = ATTACK;
        this.start = 0;
    }

    restart(t) {
        this.segment = ATTACK;
        this.start = t;
    }

    step(t, attack, decay) {
        t -= this.start;
        if (this.segment === ATTACK) {
            if (attack > INSTANT && t < attack) return t / attack;
            this.segment = DECAY;
        }
        const dt = Math.max(0, t - attack);
        if (decay > INSTANT && dt < decay) return 1 - dt / decay;
        this.segment = IDLE;
        return 0;
    }
}

// ── Voice ────────────────────────────────────────────────────────

const LFSR_SEED = 1;

class SynthVoiceProcessor extends AudioWorkletProcessor {
    #queue = [];
    #isPooled = false;
    #isActive = false;
    #hasStarted = false;
    #patch = null;

    #startTime = 0;
    #noteStart = 0;
    #releaseTime = Infinity;

    #phase = [new Float64Array(MAX_LAYERS), new Float64Array(MAX_LAYERS), new Float64Array(MAX_LAYERS)];
    #cycle = [new Float64Array(MAX_LAYERS), new Float64Array(MAX_LAYERS), new Float64Array(MAX_LAYERS)];
    #cycleBefore = new Float64Array(MAX_LAYERS);
    #layerRatio = new Float64Array(MAX_LAYERS);
    #layerLeft = new Float64Array(MAX_LAYERS);
    #layerRight = new Float64Array(MAX_LAYERS);
    #isStereo = false;

    // What the sources of the matrix read, by source
    #sources = new Float64Array(8);
    #mods = new Float64Array(SLOT_COUNT);
    #late = new Float64Array(4);
    #isRead = new Uint8Array(8);
    #isTargeted = new Uint8Array(SLOT_COUNT);
    #lfoPhase = new Float64Array(2);
    #isLfoSeeded = false;

    // The values of the sample being worked out
    #freq = new Float64Array(3);
    #gain = new Float64Array(3);
    #width = new Float64Array(3);
    #raw = new Float64Array(3);
    #detuneRatio = new Float64Array(3);
    #adsr = new Float64Array(4);
    #modAdsr = new Float64Array(4);
    #outLeft = 0;
    #outRight = 0;

    #stages = new FilterStages();
    #movedStages = new FilterStages();
    #noiseCoefficients = new Coefficients();
    #filter2Coefficients = new Coefficients();
    #moved = new Coefficients();
    #preDrive = new DriveStage(16, 0);
    #postDrive = new DriveStage(4, 0.25);
    #pitchFallShare = 0;
    #glideFallShare = 0;
    #panLeft = 1;
    #panRight = 1;

    constructor() {
        super();
        this.#clear(1);
        this.port.onmessage = ({ data }) => this.#receive(data);
    }

    // A voice with nothing left of the note before
    #clear(serial) {
        this.env = new Envelope();
        this.modEnv = new Envelope();
        this.filterAdsr = new Envelope();
        this.sweep = new SweepEnvelope();
        this.filters = Array.from({ length: 7 }, () => new Svf());
        this.dcBlockers = [new DcBlocker(), new DcBlocker()];
        this.rng = noiseSeed(serial);
        this.lfsr = LFSR_SEED;
        this.lfsrPhase = 0;
        this.noiseHeld = 0;
        this.pitchLeft = 1;
        this.glideLeft = 1;
        this.glideSemitones = 0;
        this.#isLfoSeeded = false;
        this.#sources.fill(0);
        for (let n = 0; n < 3; n++) {
            this.#phase[n].fill(0);
            this.#cycle[n].fill(0);
        }
    }

    #receive(data) {
        if (data.type === 'note') {
            this.#queue.push(data);
            this.#queue.sort((a, b) => a.time - b.time);
        } else if (data.type === 'patch') {
            if (this.#patch) this.#setPatch(data.patch);
        } else if (data.type === 'release') {
            this.#queue = this.#queue.filter(({ time }) => time < data.time);
            for (const note of this.#queue) note.releaseTime = Math.min(note.releaseTime, data.time);
            if (this.#queue.length === 0) this.#releaseTime = Math.min(this.#releaseTime, data.time);
        } else if (data.type === 'table') {
            TABLES[data.index] = data.cycles;
        } else if (data.type === 'reset') {
            this.#queue.length = 0;
            this.#isActive = false;
        } else if (data.type === 'setPooled') {
            this.#isPooled = data.value === true;
        }
    }

    // Everything of the patch that no sample changes, worked out once
    #setPatch(patch) {
        this.#patch = patch;
        const p = patch;
        this.#isRead.fill(0);
        this.#isTargeted.fill(0);
        for (const [source, slot] of p.routes) {
            this.#isRead[source] = 1;
            this.#isTargeted[slot] = 1;
        }
        for (const [source] of p.lateRoutes) this.#isRead[source] = 1;
        this.#mods.fill(0);
        this.#late.fill(0);
        this.isEnvMoved = this.#isAnyTargeted(M_ENV, 4);
        this.isModEnvMoved = this.#isAnyTargeted(M_MOD_ENV, 4);
        this.isWidthMoved = this.#isAnyTargeted(M_WIDTH, 3);
        this.#setAdsr(this.#adsr, p.envelope, M_ENV);
        this.#setAdsr(this.#modAdsr, p.modEnvelope, M_MOD_ENV);

        for (let n = 0; n < 3; n++) {
            this.#detuneRatio[n] = centsRatio(p.detune[n]);
            this.#width[n] = within(p.width[n], 0.02, 0.98);
        }
        this.#stages.set(cutoffCoefficient(p.filterFreq), 1 / within(p.filterQ, MIN_Q, MAX_Q), p.filterType, p.isSteep);
        this.#noiseCoefficients.set(cutoffCoefficient(p.noiseFilterFreq), 1 / within(p.noiseFilterQ, MIN_Q, MAX_Q));
        if (p.filter2) {
            this.#filter2Coefficients.set(cutoffCoefficient(p.filter2.freq), 1 / within(p.filter2.q, MIN_Q, MAX_Q));
        }
        this.#setDrive(within(p.drive, 0, 1));
        this.#pitchFallShare = fallPerSample(p.pitchEnv.decay);
        this.#glideFallShare = fallPerSample(p.glide);
        this.hasPitchEnv = !p.bypass.pitchEnv && (p.pitchEnv.amount !== 0 || this.#isTargeted[M_PITCH_ENV] === 1);
        this.hasRing = !p.oscOff[0] && (p.ring > 0 || this.#isTargeted[M_RING] === 1);
        const angle = (p.pan + 1) * Math.PI / 4;
        this.#panLeft = Math.cos(angle);
        this.#panRight = Math.sin(angle);
        this.#setLayers(p);
    }

    #isAnyTargeted(slot, count) {
        for (let i = slot; i < slot + count; i++) if (this.#isTargeted[i]) return true;
        return false;
    }

    #setDrive(amount) {
        this.#preDrive.set(amount);
        this.#postDrive.set(amount);
    }

    // The layers of each oscillator: the first on the pitch, the others in pairs around it
    #setLayers({ unisonCount: count, unisonDetune, unisonSpread }) {
        const level = 1 / Math.sqrt(count);
        this.#layerRatio.fill(1);
        this.#layerLeft.fill(level);
        this.#layerRight.fill(level);
        this.#isStereo = count > 1 && unisonSpread > SILENT;
        const outermost = Math.floor(count / 2);
        for (let i = 1; i < count; i++) {
            const rank = Math.ceil(i / 2);
            const position = (i % 2 === 1 ? rank : -rank) / outermost;
            const angle = (position * unisonSpread + 1) * Math.PI / 4;
            this.#layerRatio[i] = centsRatio(position * unisonDetune);
            this.#layerLeft[i] = Math.cos(angle) * Math.SQRT2 * level;
            this.#layerRight[i] = Math.sin(angle) * Math.SQRT2 * level;
        }
    }

    // ── Notes ────────────────────────────────────────────────────

    // Starts the next note of the queue. A late one starts now, for as long as it had to last.
    #startNote({ time: due, releaseTime, serial, patch }, now) {
        const time = now - due > 1 / sampleRate ? now : due;
        const isOver = this.#isActive && patch.voiceMode > 0;
        // Notes that touch end and start on samples rounded each its own way
        const isHeld = this.#releaseTime > time - 1 / sampleRate;
        const isLegato = isOver && patch.voiceMode === 2 && isHeld;
        const isRestart = isOver && patch.voiceMode === 2 && !isHeld;
        const offset = isOver && !isRestart ? this.#semitonesFrom(patch) : 0;
        const former = this.#patch;

        if (!isOver) {
            this.#clear(serial);
            this.#startTime = time;
            if (patch.unisonCount > 1) this.#scatterPhases(serial);
        }
        this.#setPatch(isLegato ? { ...patch, peak: former.peak, velocity: former.velocity } : patch);
        this.#sources[S_KEY] = patch.key;
        this.glideLeft = 1;
        this.glideSemitones = patch.glide > 0 ? offset : 0;
        this.#releaseTime = releaseTime + time - due;
        this.#isActive = true;
        this.#hasStarted = true;
        if (isLegato) return;

        this.#sources[S_VELOCITY] = patch.velocity;
        this.#sources[S_RANDOM] = noiseSample(xorshift32(noiseSeed(serial)));
        this.#noteStart = time;
        this.#isLfoSeeded = false;
        this.pitchLeft = 1;
        const t = time - this.#startTime;
        this.env.restart(t);
        // The level goes on from where the note before had it, whatever its velocity
        if (isOver && patch.peak > 0) this.env.floor *= former.peak / patch.peak;
        this.modEnv.restart(t);
        this.filterAdsr.restart(t);
        this.sweep.restart(t);
    }

    // How far the pitch sounding is from the next note's, in semitones
    #semitonesFrom(patch) {
        for (let n = 0; n < 3; n++) {
            const now = this.#patch.freq[n];
            const next = patch.freq[n];
            if (now > 0 && next > 0) return 12 * Math.log2(now / next) + this.glideSemitones * this.glideLeft;
        }
        return 0;
    }

    // Each oscillator's layers start apart: the saws of a supersaw do not rise together
    #scatterPhases(serial) {
        const seed = noiseSeed(serial);
        for (let n = 0; n < 3; n++) {
            const turn = 8 * n + 5;
            let state = (((seed << turn) | (seed >>> (32 - turn))) >>> 0) | 1;
            for (let i = 1; i < MAX_LAYERS; i++) {
                state = xorshift32(state);
                this.#phase[n][i] = state / 4294967296;
            }
        }
    }

    // ── Modulation ───────────────────────────────────────────────

    #stepLfos(time) {
        const p = this.#patch;
        const sinceNote = time - this.#noteStart;
        for (let i = 0; i < 2; i++) {
            const lfo = p.lfos[i];
            // On the audio clock, unless the LFO starts with each note
            if (this.#isLfoSeeded) this.#lfoPhase[i] += lfo.freq / sampleRate;
            else this.#lfoPhase[i] = (lfo.isRetriggered ? sinceNote : time) * lfo.freq;
            const source = S_LFO1 + i;
            if (!this.#isRead[source]) continue;
            let value = lfo.freq > 0 && !p.bypass.lfos[i] ? lfoWave(this.#lfoPhase[i], lfo.wave) : 0;
            if (lfo.delay > 0) value *= within(sinceNote / lfo.delay, 0, 1);
            this.#sources[source] = value;
        }
        this.#isLfoSeeded = true;
    }

    #applyRoutes() {
        const routes = this.#patch.routes;
        if (routes.length === 0) return;
        this.#mods.fill(0);
        for (let i = 0; i < routes.length; i++) {
            this.#mods[routes[i][1]] += this.#sources[routes[i][0]] * routes[i][2];
        }
    }

    #applyLateRoutes() {
        const routes = this.#patch.lateRoutes;
        if (routes.length === 0) return;
        this.#late.fill(0);
        for (let i = 0; i < routes.length; i++) {
            this.#late[routes[i][1]] += this.#sources[routes[i][0]] * routes[i][2];
        }
    }

    #setAdsr(target, stages, slot) {
        target[0] = Math.max(0, stages[0] + this.#mods[slot]);
        target[1] = Math.max(0, stages[1] + this.#mods[slot + 1]);
        target[2] = within(stages[2] + this.#mods[slot + 2], 0, 1);
        target[3] = Math.max(0, stages[3] + this.#mods[slot + 3]);
    }

    // ── Sources ──────────────────────────────────────────────────

    #pitchBend() {
        const p = this.#patch;
        const m = this.#mods;
        let bend = 1;
        if (this.hasPitchEnv) {
            const semitones = within(p.pitchEnv.amount + m[M_PITCH_ENV], -48, 48);
            bend = centsRatio(semitones * 100 * this.pitchLeft);
            const share = m[M_PITCH_DECAY] === 0 ? this.#pitchFallShare
                : fallPerSample(p.pitchEnv.decay + m[M_PITCH_DECAY]);
            this.pitchLeft = this.pitchLeft * share > 1e-6 ? this.pitchLeft * share : 0;
        }
        if (this.glideSemitones !== 0) {
            bend *= centsRatio(within(this.glideSemitones, -48, 48) * 100 * this.glideLeft);
            this.glideLeft *= this.#glideFallShare;
            if (this.glideLeft <= 1e-6) this.glideSemitones = 0;
        }
        return bend;
    }

    // FM through zero, of the first two oscillators by the others, in depth of their own frequency
    #addFm(amount, algorithm, f1, f2) {
        const [o1, o2, o3] = this.#raw;
        const d1 = f1 * amount * 2;
        const d2 = f2 * amount * 2;
        if (algorithm === 1) this.#freq[0] += o3 * d1;
        else this.#freq[0] += (algorithm === 3 ? o2 + o3 : o2) * d1;
        if (algorithm === 2) this.#freq[1] += o3 * d2;
        else if (algorithm === 4) this.#freq[1] += o1 * d2;
    }

    #setFrequencies(bend) {
        const p = this.#patch;
        const m = this.#mods;
        const late = this.#late;
        for (let n = 0; n < 3; n++) {
            const detune = m[M_DETUNE + n];
            this.#freq[n] = p.freq[n] * bend * (detune === 0 ? this.#detuneRatio[n] : centsRatio(p.detune[n] + detune));
        }
        const f1 = this.#freq[0];
        const f2 = this.#freq[1];
        const amount = p.bypass.fm ? 0 : within(p.fmAmount + m[M_FM], 0, 1);
        const boost = amount * late[L_FM];
        const algorithm = within(Math.round(p.fmAlgorithm + m[M_FM_ALGO]), 0, 4);
        if (amount > SILENT || boost > SILENT) {
            for (let n = 0; n < 3; n++) {
                this.#raw[n] = p.oscOff[n] ? 0 : oscillator(p.wave[n], this.#phase[n][0],
                    Math.abs(phaseStep(this.#freq[n])), this.#cycle[n][0], this.#width[n]);
            }
        }
        if (amount > SILENT) this.#addFm(amount, algorithm, f1, f2);
        if (Math.abs(late[L_PITCH]) > SILENT) {
            const ratio = centsRatio(late[L_PITCH] * 1200);
            for (let n = 0; n < 3; n++) this.#freq[n] *= ratio;
        }
        if (boost > SILENT) this.#addFm(boost, algorithm, f1, f2);
    }

    #setGains() {
        const p = this.#patch;
        const shape = this.#late[L_SHAPE];
        for (let n = 0; n < 3; n++) {
            let gain = within(p.gain[n] + this.#mods[M_GAIN + n], 0, 1);
            if (Math.abs(shape) > SILENT) gain = within(gain + shape * (1 - gain), 0, 1);
            this.#gain[n] = p.oscOff[n] ? 0 : gain;
        }
    }

    // One oscillator, all its layers, into #outLeft and #outRight
    #playLayers(n, count) {
        const phases = this.#phase[n];
        const cycles = this.#cycle[n];
        const wave = this.#patch.wave[n];
        const width = this.#width[n];
        const step = this.#freq[n] / sampleRate;
        let left = 0;
        let right = 0;
        for (let i = 0; i < count; i++) {
            const dt = within(step * this.#layerRatio[i], -0.49, 0.49);
            const advanced = phases[i] + dt;
            cycles[i] += Math.floor(advanced);
            phases[i] = wrap(advanced);
            const value = oscillator(wave, phases[i], Math.abs(dt), cycles[i], width);
            left += value * this.#layerLeft[i];
            right += value * this.#layerRight[i];
        }
        this.#outLeft = left;
        this.#outRight = right;
    }

    // Starts the cycle of oscillator 2 again where oscillator 1 started one
    #syncSecond(count) {
        const phases = this.#phase[0];
        const cycles = this.#cycle[0];
        for (let i = 0; i < count; i++) {
            if (cycles[i] === this.#cycleBefore[i]) continue;
            const dt1 = Math.abs(within(this.#freq[0] / sampleRate * this.#layerRatio[i], -0.49, 0.49));
            const since = cycles[i] > this.#cycleBefore[i] ? phases[i] : 1 - phases[i];
            const share = dt1 > 0 ? Math.min(1, since / dt1) : 0;
            const dt2 = within(this.#freq[1] / sampleRate * this.#layerRatio[i], -0.49, 0.49);
            this.#phase[1][i] = (share - 1) * dt2;
            this.#cycle[1][i] += 1;
        }
    }

    // The three oscillators and the sub, mixed into #outLeft and #outRight
    #oscillators() {
        const p = this.#patch;
        const m = this.#mods;
        const ring = this.hasRing ? within(p.ring + m[M_RING], 0, 1) : 0;
        const isRinging = ring > SILENT;
        const drivesSecond = isRinging || p.isSynced;
        let left = 0;
        let right = 0;
        let left1 = 0;
        let right1 = 0;
        if (p.isSynced) this.#cycleBefore.set(this.#cycle[0]);
        for (let n = 0; n < 3; n++) {
            const gain = this.#gain[n];
            const count = gain > 0 || (n === 0 && drivesSecond) ? p.unisonCount : 1;
            if (n === 1 && p.isSynced) this.#syncSecond(count);
            this.#playLayers(n, count);
            if (n === 0) {
                left1 = this.#outLeft;
                right1 = this.#outRight;
            } else if (n === 1 && isRinging) {
                this.#outLeft *= 1 - ring + ring * left1;
                this.#outRight *= 1 - ring + ring * right1;
            }
            left += this.#outLeft * gain;
            right += this.#outRight * gain;
        }
        // An octave below oscillator 1: one of its cycles spans two
        const subGain = p.oscOff[0] ? 0 : within(p.subGain + m[M_SUB], 0, 1);
        if (subGain > SILENT) {
            const cycle = this.#cycle[0][0];
            const phase = (cycle - 2 * Math.floor(cycle / 2) + this.#phase[0][0]) * 0.5;
            const dt = Math.abs(phaseStep(this.#freq[0])) * 0.5;
            const sub = oscillator(p.subWave, phase, dt, 0, 0.5) * subGain;
            left += sub;
            right += sub;
        }
        this.#outLeft = left;
        this.#outRight = right;
    }

    #noiseSource() {
        const p = this.#patch;
        if (p.noiseMode === 0) return noiseSample(this.rng);
        this.lfsrPhase += within((p.noiseRate + this.#mods[M_NOISE_RATE]) / sampleRate, 0, 1);
        if (this.lfsrPhase >= 1) {
            this.lfsrPhase -= 1;
            const feedback = (this.lfsr ^ (this.lfsr >> (p.noiseMode === 2 ? 6 : 1))) & 1;
            this.lfsr = (this.lfsr >> 1) | (feedback << 14);
            this.noiseHeld = (this.lfsr & 1) === 0 ? 1 : -1;
        }
        return this.noiseHeld;
    }

    // The generator advances even when the noise is bypassed
    #noise(mix) {
        this.rng = xorshift32(this.rng);
        const p = this.#patch;
        if (p.bypass.noise) return 0;
        const m = this.#mods;
        let coefficients = this.#noiseCoefficients;
        if (m[M_NOISE_FREQ] !== 0 || m[M_NOISE_Q] !== 0) {
            coefficients = this.#moved.set(cutoffCoefficient(p.noiseFilterFreq + m[M_NOISE_FREQ]),
                1 / within(p.noiseFilterQ + m[M_NOISE_Q], MIN_Q, MAX_Q));
        }
        return this.filters[0].step(this.#noiseSource() * mix, coefficients, p.noiseFilterType);
    }

    // ── Filters ──────────────────────────────────────────────────

    #filterEnvLevel(t, isReleased) {
        const own = this.#patch.filterAdsr;
        if (!own) return this.sweep.segment === IDLE ? 0 : this.sweep.step(t, this.#adsr[0], this.#adsr[1]);
        if (isReleased) this.filterAdsr.release(t);
        return this.filterAdsr.step(t, own, false);
    }

    #cutoff(depth) {
        const p = this.#patch;
        let cutoff = p.filterFreq + this.#mods[M_FILTER];
        if (depth > 0) {
            const end = p.isFilterEnvInverted ? MIN_FREQ : MAX_FREQ;
            if (p.isFilterEnvInOctaves) {
                const from = within(cutoff, MIN_FREQ, MAX_FREQ);
                cutoff = from * Math.exp(depth * Math.log(end / from));
            } else if (p.isFilterEnvInverted) cutoff -= Math.max(0, cutoff - end) * depth;
            else cutoff += (end - cutoff) * depth;
        }
        const open = this.#late[L_OPEN];
        return Math.abs(open) > SILENT ? cutoff + (MAX_FREQ - cutoff) * open : cutoff;
    }

    #filterChannel(x, stages, side) {
        const p = this.#patch;
        const first = this.filters[1 + side].step(x, stages.first, p.filterType);
        if (!p.isSteep) return first;
        return this.filters[3 + side].step(first, stages.second, p.filterType) * stages.gain;
    }

    // The two filters, from the mix in #outLeft and #outRight
    #filter(cutoff, isSwept) {
        const p = this.#patch;
        const m = this.#mods;
        const dryLeft = this.#outLeft;
        const dryRight = this.#outRight;
        if (!p.bypass.filter) {
            let stages = this.#stages;
            if (isSwept || m[M_FILTER] !== 0 || m[M_Q] !== 0) {
                const q = within(p.filterQ + m[M_Q], MIN_Q, MAX_Q);
                stages = this.#movedStages.set(cutoffCoefficient(cutoff), 1 / q, p.filterType, p.isSteep);
            }
            this.#outLeft = this.#filterChannel(dryLeft, stages, 0);
            this.#outRight = this.#isStereo ? this.#filterChannel(dryRight, stages, 1) : this.#outLeft;
        }
        const second = p.filter2;
        if (!second) return;
        const coefficients = m[M_FILTER2] === 0 ? this.#filter2Coefficients
            : this.#moved.set(cutoffCoefficient(second.freq + m[M_FILTER2]), 1 / within(second.q, MIN_Q, MAX_Q));
        const left = this.filters[5].step(second.isParallel ? dryLeft : this.#outLeft, coefficients, second.type);
        const right = this.#isStereo
            ? this.filters[6].step(second.isParallel ? dryRight : this.#outRight, coefficients, second.type) : left;
        if (!second.isParallel) {
            this.#outLeft = left;
            this.#outRight = right;
            return;
        }
        // Both at full in the middle, one of them alone at either end
        const balance = within(second.balance + m[M_BALANCE], 0, 1);
        const gain1 = Math.min(1, 2 * (1 - balance));
        const gain2 = Math.min(1, 2 * balance);
        this.#outLeft = this.#outLeft * gain1 + left * gain2;
        this.#outRight = this.#outRight * gain1 + right * gain2;
    }

    // ── Rendering ────────────────────────────────────────────────

    // One sample, t seconds after the voice started, into #outLeft and #outRight
    #renderSample(t, time) {
        const p = this.#patch;
        const m = this.#mods;
        const isReleased = time >= this.#releaseTime;
        this.#stepLfos(time);
        this.#applyRoutes();
        if (this.isEnvMoved) this.#setAdsr(this.#adsr, p.envelope, M_ENV);
        if (this.#isRead[S_MOD_ENV] && !p.bypass.modEnv) {
            if (isReleased) this.modEnv.release(t);
            if (this.isModEnvMoved) this.#setAdsr(this.#modAdsr, p.modEnvelope, M_MOD_ENV);
            this.#sources[S_MOD_ENV] = this.modEnv.step(t, this.#modAdsr, false);
        }
        this.#applyLateRoutes();

        const envAmount = p.bypass.filterEnv ? 0 : Math.max(0, p.filterEnvAmount + m[M_FILTER_ENV]);
        const sweep = envAmount > SILENT ? this.#filterEnvLevel(t, isReleased) : 0;
        const cutoff = this.#cutoff(envAmount * sweep);
        const isSwept = sweep > 0 || Math.abs(this.#late[L_OPEN]) > SILENT;

        if (this.isWidthMoved) {
            for (let n = 0; n < 3; n++) this.#width[n] = within(p.width[n] + m[M_WIDTH + n], 0.02, 0.98);
        }
        this.#setGains();
        this.#setFrequencies(this.#pitchBend());
        this.#oscillators();
        const noiseMix = p.bypass.noise ? 0 : within(p.noiseMix + m[M_NOISE_MIX], 0, 1);
        const noise = this.#noise(noiseMix);
        this.#outLeft = this.#outLeft * (1 - noiseMix) + noise;
        this.#outRight = this.#outRight * (1 - noiseMix) + noise;

        // The drive bites before the filter, then a little after it
        const drive = within(p.drive + m[M_DRIVE], 0, 1);
        if (m[M_DRIVE] !== 0) this.#setDrive(drive);
        if (drive > 0) {
            this.#outLeft = this.#preDrive.apply(this.#outLeft);
            this.#outRight = this.#isStereo ? this.#preDrive.apply(this.#outRight) : this.#outLeft;
        }
        this.#filter(cutoff, isSwept);
        if (drive > 0) {
            this.#outLeft = this.dcBlockers[0].apply(this.#postDrive.apply(this.#outLeft));
            this.#outRight = this.#isStereo
                ? this.dcBlockers[1].apply(this.#postDrive.apply(this.#outRight)) : this.#outLeft;
        }

        // Stepped even when bypassed: its end is what ends the voice
        if (isReleased) this.env.release(t);
        const level = this.env.step(t, this.#adsr, true);
        this.#sources[S_ENV] = level;
        const gain = (p.bypass.env ? 1 : level * p.peak) * Math.max(0, 1 + m[M_VOLUME]);
        this.#outLeft *= gain * this.#panLeft;
        this.#outRight *= gain * this.#panRight;
    }

    process(inputs, outputs) {
        const output = outputs[0];
        if (!output || output.length === 0) return true;
        const left = output[0];
        const right = output.length > 1 ? output[1] : null;
        if (!this.#isActive && this.#queue.length === 0) {
            left.fill(0);
            if (right) right.fill(0);
        } else {
            for (let i = 0; i < left.length; i++) {
                const time = (currentFrame + i) / sampleRate;
                while (this.#queue.length > 0 && this.#queue[0].time <= time) this.#startNote(this.#queue.shift(), time);
                if (!this.#isActive) {
                    left[i] = 0;
                    if (right) right[i] = 0;
                    continue;
                }
                this.#renderSample(Math.max(0, time - this.#startTime), time);
                left[i] = this.#outLeft;
                if (right) right[i] = this.#outRight;
                if (this.env.segment === IDLE) this.#isActive = false;
            }
        }
        // A pooled processor waits for its next note; any other ends with its last one,
        // so that an export frees it.
        return this.#isPooled || this.#isActive || this.#queue.length > 0 || !this.#hasStarted;
    }
}

registerProcessor('synth-voice', SynthVoiceProcessor);
`

export default SYNTH_VOICE_PROCESSOR_SOURCE
