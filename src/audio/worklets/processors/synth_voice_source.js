/**
 * Synth Voice AudioWorkletProcessor source.
 *
 * Inlined as a string and loaded via Blob URL by WorkletLoader.
 * Implements a complete monophonic synth voice in DSP:
 *   - 3 VCOs (sine / triangle / saw / square / random) with per-osc gain, detune, octave
 *   - 1 white noise generator with mix
 *   - 1 LP/HP/BP/Notch filter (TPT SVF) with Q
 *   - 1 ADSR envelope (attack, decay, sustain, release)
 *   - 1 master gain
 *   - 1 stereo pan
 *   - 2 LFOs with target routing (all native targets supported)
 *   - Filter envelope modulation
 *
 * LFO target routing (per LFO):
 *   0 = NOT (disabled)
 *   1 = FLT  (filter frequency, ×1000)
 *   2 = VCO1 (osc1 detune, ×1000)
 *   3 = VCO2 (osc2 detune, ×1000)
 *   4 = VCO3 (osc3 detune, ×1000)
 *   5 = masterVolume (master gain, ×1)
 *   6 = vco1.gain (osc1 gain, ×1)
 *   7 = vco1.detune (osc1 detune, ×100)
 *   8 = vco1.octave (osc1 detune, ×1200)
 *   9 = vco2.gain (osc2 gain, ×1)
 *  10 = vco2.detune (osc2 detune, ×100)
 *  11 = vco2.octave (osc2 detune, ×1200)
 *  12 = vco3.gain (osc3 gain, ×1)
 *  13 = vco3.detune (osc3 detune, ×100)
 *  14 = vco3.octave (osc3 detune, ×1200)
 *  15 = filter.freq (filter frequency, ×1000)
 *  16 = filter.filterEnvelopeAmount (filter frequency, ×1000)
 *  17 = filter.Q (filter Q, ×24)
 *  18 = noise.mix (noise gain, ×1)
 *
 * LFO clock:
 *   LFO phase is free-running on the AudioContext clock:
 *   phase = currentTime * lfoFreq, seeded on the first audible sample of a
 *   note and then accumulated. It is NOT restarted at each note, so
 *   successive notes hear the LFO where it currently is, and the synth-editor
 *   knob animation (audioCtx.currentTime * freq) shows exactly what is heard.
 *   Waveforms come from getLfoWaveformValue() (src/audio/math.js): keep
 *   lfoWave() below in sync with it. Wave codes are 0=sine, 1=tri, 2=saw,
 *   3=square, 4=random (sample & hold, one value per LFO cycle; lfo1Wave /
 *   lfo2Wave declare maxValue 4). An LFO with freq <= 0 is inactive.
 *
 * Trigger model:
 *   The host sends messages via `port`:
 *     { type: 'trigger', startTime }
 *     { type: 'release', releaseTime }
 *     { type: 'update', ...overrides }
 *
 *   Inside `process()`, the envelope state is computed from
 *   (currentSample / sampleRate) - startTime, with ADSR segments.
 *
 * AudioParam layout (all k-rate, can be modulated via port messages too):
 *   - 0:  osc1Freq  (Hz, 20..20000)
 *   - 1:  osc2Freq  (Hz, 20..20000)
 *   - 2:  osc3Freq  (Hz, 20..20000)
 *   - 3:  osc1Gain  (linear, 0..1)
 *   - 4:  osc2Gain  (linear, 0..1)
 *   - 5:  osc3Gain  (linear, 0..1)
 *   - 6:  osc1Detune (cents, -1200..1200)
 *   - 7:  osc2Detune (cents, -1200..1200)
 *   - 8:  osc3Detune (cents, -1200..1200)
 *   - 9:  osc1Wave  (0=sine, 1=tri, 2=saw, 3=square, 4=random S&H per osc cycle)
 *   - 10: osc2Wave
 *   - 11: osc3Wave
 *   - 12: noiseMix  (0..1)
 *   - 13: filterType (0=LP, 1=HP, 2=BP, 3=Notch)
 *   - 14: filterFreq (Hz, 20..20000)
 *   - 15: filterQ    (0.1..20)
 *   - 16: attack     (s, 0..0.5)
 *   - 17: decay      (s, 0..1)
 *   - 18: sustain    (linear, 0..1)
 *   - 19: release    (s, 0..0.5)
 *   - 20: master     (linear, 0..2)
 *   - 21: pan        (-1..1)
 *   - 22: velocity   the note's PEAK amplitude (linear 0..1), already multiplied by
 *                    masterVolume, accent and NOTE_VELO_BALANCE by the host — not the
 *                    note velocity itself
 *   - 23: filterEnvAmt (linear, 0..1)
 */

const SYNTH_VOICE_PROCESSOR_SOURCE = `
const PI = Math.PI;
const TWO_PI = 2 * PI;
const LN2_OVER_1200 = 0.0005776226504666211; // Math.LN2 / 1200

// Sine lookup table (4096 entries)
const SINE_TABLE_SIZE = 4096;
const sineTable = new Float32Array(SINE_TABLE_SIZE);
for (let i = 0; i < SINE_TABLE_SIZE; i++) {
    sineTable[i] = Math.sin(TWO_PI * i / SINE_TABLE_SIZE);
}
function sinLookup(phase) {
    const p = ((phase % 1) + 1) % 1;
    const idx = p * SINE_TABLE_SIZE;
    const i = idx | 0;
    const f = idx - i;
    return sineTable[i & (SINE_TABLE_SIZE - 1)] * (1 - f) + sineTable[(i + 1) & (SINE_TABLE_SIZE - 1)] * f;
}

// PolyBLEP anti-aliasing: smooths discontinuities at waveform transition points
// t = current phase [0,1), dt = phase increment (freq / sampleRate)
function polyBLEP(t, dt) {
    if (dt <= 0.00001 || dt >= 0.5) return 0.0;
    if (t < dt) {
        const n = t / dt;
        return n + n - n * n - 1.0;
    }
    if (t > 1.0 - dt) {
        const n = (t - 1.0) / dt;
        return n * n + n + n + 1.0;
    }
    return 0.0;
}

// Deterministic sample & hold: one pseudo-random value in [-1, 1) per cycle
// index. Same formula as getLfoWaveformValue() (src/audio/math.js) so the
// synth-editor previews and the AudioWorklet render identical values.
function sampleAndHold(cycle) {
    let rng = ((cycle * 1234567 + 890123) | 0);
    rng ^= rng << 13;
    rng ^= rng >> 17;
    rng ^= rng << 5;
    return (rng | 0) / 2147483648;
}

// LFO waveform in [-1, 1]. Inlined copy of getLfoWaveformValue() (src/audio/math.js),
// the single source of truth also used by the synth-editor knob animation.
// 'phase' is NOT wrapped: S&H (wave 4) needs the integer cycle index.
function lfoWave(phase, wave) {
    const p = (phase - 0.25) - Math.floor(phase - 0.25);
    if (wave < 0.5) return Math.sin(TWO_PI * p);
    if (wave < 1.5) return p < 0.25 ? p * 4 - 1 : (p < 0.75 ? 3 - p * 4 : p * 4 - 5);
    if (wave < 2.5) return p * 2 - 1;
    if (wave < 3.5) return p < 0.5 ? 1 : -1;
    return sampleAndHold(Math.floor(phase));
}

// Cheap xorshift32 PRNG (replaces Math.random for noise)
function xorshift32(state) {
    state ^= state << 13;
    state ^= state >> 17;
    state ^= state << 5;
    return state | 0;
}

// Slots of the values an LFO can move. Each LFO fills its own array of LFO_SLOTS values.
const M_CUTOFF = 0, M_MASTER = 1, M_Q = 2, M_NOISE = 3, M_FILTER_ENV = 4, M_SUB = 5, M_PUNCH = 6;
const M_DRIVE = 7, M_NOISE_FREQ = 8, M_NOISE_Q = 9, M_FM = 10, M_FM_ALGO = 11;
const M_ENV_A = 12, M_ENV_D = 13, M_ENV_S = 14, M_ENV_R = 15;
const M_MOD_A = 16, M_MOD_D = 17, M_MOD_S = 18, M_MOD_R = 19;
const M_DET1 = 20, M_DET2 = 21, M_DET3 = 22, M_GAIN1 = 23, M_GAIN2 = 24, M_GAIN3 = 25;
const LFO_SLOTS = 26;

// LFO target id (LFO_TARGET_TO_INT in worklet_synth_voice.js) -> [slot, scale]
const LFO_ROUTES = [
    null,
    [M_CUTOFF, 1000], [M_DET1, 1000], [M_DET2, 1000], [M_DET3, 1000],
    [M_MASTER, 1],
    [M_GAIN1, 1], [M_DET1, 100], [M_DET1, 1200],
    [M_GAIN2, 1], [M_DET2, 100], [M_DET2, 1200],
    [M_GAIN3, 1], [M_DET3, 100], [M_DET3, 1200],
    [M_CUTOFF, 1000], [M_FILTER_ENV, 1], [M_Q, 24], [M_NOISE, 1],
    [M_SUB, 1], [M_PUNCH, 1], [M_DRIVE, 1], [M_NOISE_FREQ, 10000], [M_NOISE_Q, 24], [M_FM, 1], [M_FM_ALGO, 1],
    [M_ENV_A, 0.25], [M_ENV_D, 0.5], [M_ENV_S, 0.5], [M_ENV_R, 0.25],
    [M_MOD_A, 0.25], [M_MOD_D, 0.5], [M_MOD_S, 0.5], [M_MOD_R, 0.25],
];

// Mod envelope targets
const MOD_CUTOFF = 1, MOD_PITCH = 2, MOD_FM = 3, MOD_SHAPE = 4;

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

// 0 = lowpass, 1 = highpass, 2 = bandpass, 3 = notch
function filterMode(type) {
    if (type >= 0.5 && type < 1.5) return 1;
    if (type >= 1.5 && type < 2.5) return 2;
    return type >= 2.5 ? 3 : 0;
}

// Coefficient g of the TPT filter for a cutoff in Hz
function tptG(freq) {
    return Math.tan(PI * Math.min(freq, sampleRate * 0.25) / sampleRate);
}

function phaseStep(freq) {
    return Math.min(0.49, Math.max(0, freq / sampleRate));
}

class TptState {
    constructor() { this.z1 = 0; this.z2 = 0; }
}

class SynthVoiceProcessor extends AudioWorkletProcessor {
    #rngState;
    // What each LFO adds to every slot, for the current sample
    #lfo1 = new Float64Array(LFO_SLOTS);
    #lfo2 = new Float64Array(LFO_SLOTS);
    #lfoSeeded;
    // Parameters of the current block, and their values once modulated for the current
    // sample. Written in place: the audio thread must not allocate.
    #p = {};
    #m = {};
    // Oscillator frequencies of the current sample, FM included
    #f1 = 0; #f2 = 0;
    #filtLP;
    #filtHP;
    #filtBP;
    #envLevel;
    #envSegment;
    #envSegmentStart;
    #filtEnvLevel;
    #filtEnvSeg;
    #modEnvLevel;
    #modEnvSeg;
    #modEnvSegStart;
    #modEnvReleaseStartLevel;
    #overrides;
    #pooled;
    #noiseFilt;

    static get parameterDescriptors() {
        return [
            { name: 'osc1Freq',   defaultValue: 440,  minValue: 20,    maxValue: 20000, automationRate: 'k-rate' },
            { name: 'osc2Freq',   defaultValue: 440,  minValue: 20,    maxValue: 20000, automationRate: 'k-rate' },
            { name: 'osc3Freq',   defaultValue: 440,  minValue: 20,    maxValue: 20000, automationRate: 'k-rate' },
            { name: 'osc1Gain',   defaultValue: 0.5,  minValue: 0,     maxValue: 1,     automationRate: 'k-rate' },
            { name: 'osc2Gain',   defaultValue: 0.5,  minValue: 0,     maxValue: 1,     automationRate: 'k-rate' },
            { name: 'osc3Gain',   defaultValue: 0.5,  minValue: 0,     maxValue: 1,     automationRate: 'k-rate' },
            { name: 'osc1Detune', defaultValue: 0,    minValue: -1200, maxValue: 1200,  automationRate: 'k-rate' },
            { name: 'osc2Detune', defaultValue: 0,    minValue: -1200, maxValue: 1200,  automationRate: 'k-rate' },
            { name: 'osc3Detune', defaultValue: 0,    minValue: -1200, maxValue: 1200,  automationRate: 'k-rate' },
            { name: 'osc1Wave',   defaultValue: 0,    minValue: 0,     maxValue: 4,     automationRate: 'k-rate' },
            { name: 'osc2Wave',   defaultValue: 0,    minValue: 0,     maxValue: 4,     automationRate: 'k-rate' },
            { name: 'osc3Wave',   defaultValue: 0,    minValue: 0,     maxValue: 4,     automationRate: 'k-rate' },
            { name: 'noiseMix',   defaultValue: 0,    minValue: 0,     maxValue: 1,     automationRate: 'k-rate' },
            { name: 'noiseFilterType', defaultValue: 0, minValue: 0, maxValue: 3, automationRate: 'k-rate' },
            { name: 'noiseFilterFreq', defaultValue: 1000, minValue: 20, maxValue: 20000, automationRate: 'k-rate' },
            { name: 'noiseFilterQ',  defaultValue: 0.7, minValue: 0.1, maxValue: 20, automationRate: 'k-rate' },
            { name: 'filterType', defaultValue: 0,    minValue: 0,     maxValue: 3,     automationRate: 'k-rate' },
            { name: 'filterFreq', defaultValue: 1000, minValue: 20,    maxValue: 20000, automationRate: 'k-rate' },
            { name: 'filterQ',    defaultValue: 0.7,  minValue: 0.1,   maxValue: 20,    automationRate: 'k-rate' },
            { name: 'filterSlope', defaultValue: 12,   minValue: 12,    maxValue: 24,    automationRate: 'k-rate' },
            { name: 'attack',     defaultValue: 0.01, minValue: 0,     maxValue: 0.5,   automationRate: 'k-rate' },
            { name: 'decay',      defaultValue: 0.1,  minValue: 0,     maxValue: 1.0,   automationRate: 'k-rate' },
            { name: 'sustain',    defaultValue: 0.7,  minValue: 0,     maxValue: 1,     automationRate: 'k-rate' },
            { name: 'release',    defaultValue: 0.1,  minValue: 0,     maxValue: 0.5,   automationRate: 'k-rate' },
            { name: 'master',     defaultValue: 0.8,  minValue: 0,     maxValue: 2,     automationRate: 'k-rate' },
            { name: 'pan',        defaultValue: 0,    minValue: -1,    maxValue: 1,     automationRate: 'k-rate' },
            { name: 'velocity',   defaultValue: 0.8,  minValue: 0,     maxValue: 1,     automationRate: 'k-rate' },
            { name: 'lfo1Target', defaultValue: 0,    minValue: 0,     maxValue: 8,     automationRate: 'k-rate' },
            { name: 'lfo1Wave',   defaultValue: 0,    minValue: 0,     maxValue: 4,     automationRate: 'k-rate' },
            { name: 'lfo1Freq',   defaultValue: 1,    minValue: 0,     maxValue: 20,    automationRate: 'k-rate' },
            { name: 'lfo1Depth',  defaultValue: 0,    minValue: 0,     maxValue: 1,     automationRate: 'k-rate' },
            { name: 'lfo2Target', defaultValue: 0,    minValue: 0,     maxValue: 8,     automationRate: 'k-rate' },
            { name: 'lfo2Wave',   defaultValue: 0,    minValue: 0,     maxValue: 4,     automationRate: 'k-rate' },
            { name: 'lfo2Freq',   defaultValue: 1,    minValue: 0,     maxValue: 20,    automationRate: 'k-rate' },
            { name: 'lfo2Depth',  defaultValue: 0,    minValue: 0,     maxValue: 1,     automationRate: 'k-rate' },
            { name: 'filterEnvAmt', defaultValue: 0,  minValue: 0,     maxValue: 1,     automationRate: 'k-rate' },
            { name: 'fmAmount',   defaultValue: 0,    minValue: 0,     maxValue: 1,     automationRate: 'k-rate' },
            { name: 'modEnvAttack',  defaultValue: 0.01, minValue: 0,   maxValue: 0.5,   automationRate: 'k-rate' },
            { name: 'modEnvDecay',   defaultValue: 0.1,  minValue: 0,   maxValue: 1.0,   automationRate: 'k-rate' },
            { name: 'modEnvSustain', defaultValue: 0,    minValue: 0,   maxValue: 1,     automationRate: 'k-rate' },
            { name: 'modEnvRelease', defaultValue: 0.1,  minValue: 0,   maxValue: 0.5,   automationRate: 'k-rate' },
            { name: 'modEnvTarget',  defaultValue: 0,    minValue: 0,   maxValue: 4,     automationRate: 'k-rate' },
            { name: 'modEnvDepth',   defaultValue: 0,    minValue: 0,   maxValue: 1,     automationRate: 'k-rate' },
        ];
    }

    constructor() {
        super();
        this.filt = new TptState();
        this.filt2 = new TptState();
        this.startTime = -1;
        this.releaseTime = -1;
        this.releaseStartLevel = 0;
        this.phase1 = 0;
        this.phase2 = 0;
        this.phase3 = 0;
        this.oscCycle1 = 0;
        this.oscCycle2 = 0;
        this.oscCycle3 = 0;
        this.#rngState = 54321;
        this.lfoPhase1 = 0;
        this.lfoPhase2 = 0;
        this.#lfoSeeded = false;
        // Pre-allocated filter output (avoids object allocation per sample)
        this.#filtLP = 0;
        this.#filtHP = 0;
        this.#filtBP = 0;
        // Pre-allocated envelope state (incremental state machine)
        this.#envLevel = 0;
        this.#envSegment = 0; // 0=idle, 1=attack, 2=decay, 3=sustain, 4=release
        this.#envSegmentStart = 0;
        // Filter envelope state
        this.#filtEnvLevel = 0;
        this.#filtEnvSeg = 0; // 0=off, 1=attack, 2=decay
        // Modulation envelope state (full ADSR, independent target)
        this.#modEnvLevel = 0;
        this.#modEnvSeg = 0; // 0=idle, 1=attack, 2=decay, 3=sustain, 4=release
        this.#modEnvSegStart = 0;
        this.#modEnvReleaseStartLevel = 0;
        this.#overrides = undefined;
        this.#pooled = false;
        this.#noiseFilt = new TptState();
        this.port.onmessage = (e) => this.#onMessage(e.data);
    }

    #onMessage(msg) {
        if (!msg || typeof msg !== 'object') return
        if (msg.type === 'trigger') {
            this.startTime = msg.startTime ?? 0;
            this.releaseTime = -1;
            this.#lfoSeeded = false;
            this.#envSegment = 1;
            this.#envSegmentStart = 0;
            this.#envLevel = 0;
            // Filter envelope: start attack phase
            this.#filtEnvSeg = 1;
            this.#filtEnvLevel = 0;
            // Modulation envelope: start attack phase
            this.#modEnvSeg = 1;
            this.#modEnvSegStart = 0;
            this.#modEnvLevel = 0;
            this.#modEnvReleaseStartLevel = 0;
        } else if (msg.type === 'release') {
            this.releaseTime = msg.releaseTime ?? 0;
        } else if (msg.type === 'resetEnv') {
            this.#envSegment = 1;
            this.#envSegmentStart = 0;
            this.#envLevel = 0;
            this.releaseTime = -1;
        } else if (msg.type === 'reset') {
            this.startTime = -1;
            this.releaseTime = -1;
            this.releaseStartLevel = 0;
            this.#envSegment = 0;
            this.#envLevel = 0;
            this.#envSegmentStart = 0;
            this.#modEnvSeg = 0;
            this.#modEnvLevel = 0;
            this.#modEnvSegStart = 0;
            this.#modEnvReleaseStartLevel = 0;
            this.#filtEnvSeg = 0;
            this.#filtEnvLevel = 0;
            this.phase1 = 0;
            this.phase2 = 0;
            this.phase3 = 0;
            this.oscCycle1 = 0;
            this.oscCycle2 = 0;
            this.oscCycle3 = 0;
            this.lfoPhase1 = 0;
            this.lfoPhase2 = 0;
            this.#lfoSeeded = false;
            this.#rngState = 54321;
            this.filt.z1 = 0;
            this.filt.z2 = 0;
            this.filt2.z1 = 0;
            this.filt2.z2 = 0;
            this.#noiseFilt.z1 = 0;
            this.#noiseFilt.z2 = 0;
            this.#overrides = undefined;
        } else if (msg.type === 'setPooled') {
            this.#pooled = !!msg.value;
        } else if (msg.type === 'update') {
            for (const k of Object.keys(msg)) {
                if (k === 'type') continue;
                if (this.#overrides === undefined) this.#overrides = {};
                this.#overrides[k] = msg[k];
            }
        }
    }

    #v(shape, phase, dt, cycle) {
        if (shape < 0.5) return sinLookup(phase);
        if (shape < 1.5) {
            if (phase < 0.25) return phase * 4;
            if (phase < 0.75) return 2 - phase * 4;
            return phase * 4 - 4;
        }
        if (shape < 2.5) {
            const saw = phase * 2 - 1;
            return saw - polyBLEP(phase, dt);
        }
        if (shape < 3.5) {
            const sq = phase < 0.5 ? 1 : -1;
            return sq + polyBLEP(phase, dt) - polyBLEP((phase + 0.5) % 1, dt);
        }
        return sampleAndHold(cycle);
    }

    // Writes what one LFO adds to the slot of its target; every other slot stays 0
    #lfoValue(slots, target, depth, phase, wave) {
        const route = LFO_ROUTES[target];
        if (route) slots[route[0]] = lfoWave(phase, wave) * depth * route[1];
    }

    // A parameter with what both LFOs add to it
    #modulated(value, slot) {
        return value + this.#lfo1[slot] + this.#lfo2[slot];
    }

    #param(name, arr, fallback = 0) {
        if (this.#overrides && name in this.#overrides) {
            return this.#overrides[name];
        }
        return arr ? arr[0] : fallback;
    }

    // One step of the TPT state variable filter; #filterOutput() picks the result
    #tptFilt(state, x, g, k) {
        if (!Number.isFinite(state.z1)) state.z1 = 0;
        if (!Number.isFinite(state.z2)) state.z2 = 0;
        const gClamped = Math.max(0.0001, Math.min(10.0, g));
        const kClamped = Math.max(0.05, Math.min(10.0, k));
        const a1 = 1 / (1 + gClamped * (gClamped + kClamped));
        const a2 = gClamped * a1;
        const a3 = gClamped * a2;
        const v3 = x - state.z2;
        const v1 = a1 * state.z1 + a2 * v3;
        const v2 = state.z2 + a2 * state.z1 + a3 * v3;
        state.z1 = 2 * v1 - state.z1;
        state.z2 = 2 * v2 - state.z2;
        if (Math.abs(state.z1) < 1e-15 || !Number.isFinite(state.z1)) state.z1 = 0;
        if (Math.abs(state.z2) < 1e-15 || !Number.isFinite(state.z2)) state.z2 = 0;
        this.#filtLP = v2;
        this.#filtHP = x - v1 * kClamped - v2;
        this.#filtBP = v1;
    }

    #filterOutput(mode) {
        if (mode === 0) return this.#filtLP;
        if (mode === 1) return this.#filtHP;
        if (mode === 2) return this.#filtBP;
        return this.#filtLP + this.#filtHP;
    }

    // Incremental envelope (state machine, no per-sample re-evaluation)
    #envelopeStep(t, A, D, S, R, V) {
        if (t < 0) return 0;
        const peak = V;
        const seg = this.#envSegment;
        if (seg === 0) return 0;
        if (seg === 1) {
            // Attack — quadratic ease-in
            if (A <= 0.0001) {
                this.#envLevel = peak;
                this.#envSegment = 2;
                this.#envSegmentStart = t;
            } else {
                const dt = t - this.#envSegmentStart;
                if (dt >= A) {
                    this.#envLevel = peak;
                    this.#envSegment = 2;
                    this.#envSegmentStart = t;
                } else {
                    const norm = Math.max(0, dt / A);
                    this.#envLevel = peak * norm * norm;
                }
            }
        }
        if (this.#envSegment === 2) {
            // Decay — cubic ease-out
            const dt = t - this.#envSegmentStart;
            if (D <= 0.0001 || dt >= D) {
                this.#envLevel = peak * S;
                this.#envSegment = 3;
            } else {
                const norm = Math.max(0, Math.min(1, 1 - dt / D));
                const curve = norm * norm * norm;
                this.#envLevel = peak * (S + (1 - S) * curve);
            }
        }
        if (this.#envSegment === 3) {
            // Sustain
            this.#envLevel = peak * S;
        }
        if (this.#envSegment === 4) {
            // Release — cubic ease-out
            const rt = t - this.#envSegmentStart;
            if (R <= 0.0001 || rt >= R) {
                this.#envLevel = 0;
                this.#envSegment = 0;
            } else {
                const norm = Math.max(0, Math.min(1, 1 - rt / R));
                const curve = norm * norm * norm;
                this.#envLevel = this.releaseStartLevel * curve;
            }
        }
        return Number.isFinite(this.#envLevel) && this.#envLevel > 0 ? this.#envLevel : 0;
    }

    // Modulation envelope — full ADSR, independent target routing
    #modEnvStep(t, A, D, S, R) {
        if (t < 0) return 0;
        const seg = this.#modEnvSeg;
        if (seg === 0) return 0;
        if (seg === 1) {
            if (A <= 0.0001) { this.#modEnvLevel = 1; this.#modEnvSeg = 2; this.#modEnvSegStart = t; }
            else {
                const dt = t - this.#modEnvSegStart;
                if (dt >= A) { this.#modEnvLevel = 1; this.#modEnvSeg = 2; this.#modEnvSegStart = t; }
                else { this.#modEnvLevel = Math.max(0, dt / A); }
            }
        }
        if (this.#modEnvSeg === 2) {
            const dt = t - this.#modEnvSegStart;
            if (D <= 0.0001 || dt >= D) { this.#modEnvLevel = S; this.#modEnvSeg = 3; }
            else {
                const norm = Math.max(0, Math.min(1, 1 - dt / D));
                this.#modEnvLevel = S + (1 - S) * (norm * norm * norm);
            }
        }
        if (this.#modEnvSeg === 3) { this.#modEnvLevel = S; }
        if (this.#modEnvSeg === 4) {
            const rt = t - this.#modEnvSegStart;
            if (R <= 0.0001 || rt >= R) { this.#modEnvLevel = 0; this.#modEnvSeg = 0; }
            else {
                const norm = Math.max(0, Math.min(1, 1 - rt / R));
                this.#modEnvLevel = this.#modEnvReleaseStartLevel * (norm * norm * norm);
            }
        }
        return Number.isFinite(this.#modEnvLevel) && this.#modEnvLevel > 0 ? this.#modEnvLevel : 0;
    }

    // Reads every parameter once per block, with what derives from it
    #readParams(parameters) {
        const p = this.#p;
        p.osc1Freq = this.#param('osc1Freq', parameters.osc1Freq);
        p.osc2Freq = this.#param('osc2Freq', parameters.osc2Freq);
        p.osc3Freq = this.#param('osc3Freq', parameters.osc3Freq);
        p.osc1Gain = this.#param('osc1Gain', parameters.osc1Gain);
        p.osc2Gain = this.#param('osc2Gain', parameters.osc2Gain);
        p.osc3Gain = this.#param('osc3Gain', parameters.osc3Gain);
        p.osc1Detune = this.#param('osc1Detune', parameters.osc1Detune);
        p.osc2Detune = this.#param('osc2Detune', parameters.osc2Detune);
        p.osc3Detune = this.#param('osc3Detune', parameters.osc3Detune);
        p.osc1Wave = this.#param('osc1Wave', parameters.osc1Wave);
        p.osc2Wave = this.#param('osc2Wave', parameters.osc2Wave);
        p.osc3Wave = this.#param('osc3Wave', parameters.osc3Wave);
        p.noiseMix = this.#param('noiseMix', parameters.noiseMix);
        p.noiseFilterFreq = this.#param('noiseFilterFreq', parameters.noiseFilterFreq);
        p.noiseFilterQ = this.#param('noiseFilterQ', parameters.noiseFilterQ);
        p.filterFreq = this.#param('filterFreq', parameters.filterFreq);
        p.filterSlope = this.#param('filterSlope', parameters.filterSlope);
        p.master = this.#param('master', parameters.master);
        p.pan = this.#param('pan', parameters.pan);
        p.attack = this.#param('attack', parameters.attack);
        p.decay = this.#param('decay', parameters.decay);
        p.sustain = this.#param('sustain', parameters.sustain);
        p.release = this.#param('release', parameters.release);
        p.velocity = this.#param('velocity', parameters.velocity);
        p.lfo1Freq = this.#param('lfo1Freq', parameters.lfo1Freq);
        p.lfo1Depth = this.#param('lfo1Depth', parameters.lfo1Depth);
        p.lfo2Freq = this.#param('lfo2Freq', parameters.lfo2Freq);
        p.lfo2Depth = this.#param('lfo2Depth', parameters.lfo2Depth);
        p.filterEnvAmt = this.#param('filterEnvAmt', parameters.filterEnvAmt);
        p.fmAmount = this.#param('fmAmount', parameters.fmAmount);
        p.modEnvAttack = this.#param('modEnvAttack', parameters.modEnvAttack);
        p.modEnvDecay = this.#param('modEnvDecay', parameters.modEnvDecay);
        p.modEnvSustain = this.#param('modEnvSustain', parameters.modEnvSustain);
        p.modEnvRelease = this.#param('modEnvRelease', parameters.modEnvRelease);
        p.modEnvDepth = this.#param('modEnvDepth', parameters.modEnvDepth);
        p.drive = this.#param('drive', parameters.drive);
        p.pitchPunch = this.#param('pitchPunch', parameters.pitchPunch);
        p.subGain = this.#param('subGain', parameters.subGain);
        p.lfo1Target = Math.round(this.#param('lfo1Target', parameters.lfo1Target));
        p.lfo1Wave = Math.round(this.#param('lfo1Wave', parameters.lfo1Wave));
        p.lfo2Target = Math.round(this.#param('lfo2Target', parameters.lfo2Target));
        p.lfo2Wave = Math.round(this.#param('lfo2Wave', parameters.lfo2Wave));
        p.fmAlgo = Math.round(this.#param('fmAlgo', parameters.fmAlgo));
        p.modEnvTarget = Math.round(this.#param('modEnvTarget', parameters.modEnvTarget));
        // bypass flags come with the 'update' message only
        p.bypassNoise = !!this.#param('bypassNoise', null);
        p.bypassFilter = !!this.#param('bypassFilter', null);
        p.bypassEnv = !!this.#param('bypassEnv', null);
        p.bypassLfo1 = !!this.#param('bypassLfo1', null);
        p.bypassLfo2 = !!this.#param('bypassLfo2', null);
        p.bypassFm = !!this.#param('bypassFm', null);
        p.bypassModEnv = !!this.#param('bypassModEnv', null);
        p.bypassFilterEnv = !!this.#param('bypassFilterEnv', null);

        // An LFO with freq <= 0 is inactive (same rule as the synth-editor knob animation)
        p.lfo1Active = !p.bypassLfo1 && p.lfo1Freq > 0 ? p.lfo1Target : 0;
        p.lfo2Active = !p.bypassLfo2 && p.lfo2Freq > 0 ? p.lfo2Target : 0;
        // cleared here only: a target cannot change within a block
        this.#lfo1.fill(0);
        this.#lfo2.fill(0);
        p.hasLfo = p.lfo1Active > 0 || p.lfo2Active > 0;
        this.#modulate();

        // Stereo pan gains (equal-power)
        const pan = clamp(p.pan, -1, 1);
        p.panL = Math.cos((pan + 1) * PI / 4);
        p.panR = Math.sin((pan + 1) * PI / 4);

        // Filter coefficients, used as long as nothing modulates the filter
        p.filterMode = filterMode(this.#param('filterType', parameters.filterType));
        p.filterQ = clamp(this.#param('filterQ', parameters.filterQ), 0.1, 20);
        p.filterG = tptG(clamp(p.filterFreq, 20, 20000));
        p.filterK = 1 / p.filterQ;
        p.noiseMode = filterMode(this.#param('noiseFilterType', parameters.noiseFilterType));
        p.noiseG = tptG(clamp(p.noiseFilterFreq, 20, 20000));
        p.noiseK = 1 / clamp(p.noiseFilterQ, 0.1, 20);
    }

    // LFO phases run on the AudioContext clock (phase = time * freq): seeded on the first
    // audible sample of the note, then accumulated. Not wrapped: lfoWave() wraps, and the
    // sample & hold needs the cycle index.
    #advanceLfos(time) {
        const p = this.#p;
        if (!this.#lfoSeeded) {
            this.lfoPhase1 = time * p.lfo1Freq;
            this.lfoPhase2 = time * p.lfo2Freq;
            this.#lfoSeeded = true;
        } else {
            this.lfoPhase1 += p.lfo1Freq / sampleRate;
            this.lfoPhase2 += p.lfo2Freq / sampleRate;
        }
        if (!p.hasLfo) return;
        this.#lfoValue(this.#lfo1, p.lfo1Active, p.lfo1Depth, this.lfoPhase1, p.lfo1Wave);
        this.#lfoValue(this.#lfo2, p.lfo2Active, p.lfo2Depth, this.lfoPhase2, p.lfo2Wave);
    }

    // The modulated parameters that several stages share, clamped to their range
    #modulate() {
        const p = this.#p;
        const m = this.#m;
        m.filterEnvAmt = Math.max(0, this.#modulated(p.filterEnvAmt, M_FILTER_ENV));
        m.fmAmount = clamp(this.#modulated(p.fmAmount, M_FM), 0, 1);
        m.fmAlgo = clamp(Math.round(this.#modulated(p.fmAlgo, M_FM_ALGO)), 0, 4);
        m.attack = Math.max(0, this.#modulated(p.attack, M_ENV_A));
        m.decay = Math.max(0, this.#modulated(p.decay, M_ENV_D));
        m.sustain = clamp(this.#modulated(p.sustain, M_ENV_S), 0, 1);
        m.release = Math.max(0, this.#modulated(p.release, M_ENV_R));
    }

    #isReleased(time) {
        return this.releaseTime > 0 && time >= this.releaseTime;
    }

    // Level of the modulation envelope, 0 when it is off
    #modEnvelope(t, time) {
        const p = this.#p;
        if (p.bypassModEnv || p.modEnvTarget <= 0 || !(p.modEnvDepth > 0.001)) return 0;
        if (this.#modEnvSeg > 0 && this.#modEnvSeg < 4 && this.#isReleased(time)) {
            this.#modEnvReleaseStartLevel = this.#modEnvLevel;
            this.#modEnvSeg = 4;
            this.#modEnvSegStart = t;
        }
        return this.#modEnvStep(
            t,
            Math.max(0, this.#modulated(p.modEnvAttack, M_MOD_A)),
            Math.max(0, this.#modulated(p.modEnvDecay, M_MOD_D)),
            clamp(this.#modulated(p.modEnvSustain, M_MOD_S), 0, 1),
            Math.max(0, this.#modulated(p.modEnvRelease, M_MOD_R)),
        );
    }

    // Filter envelope: attack then decay to 0, on the times of the amplitude envelope
    #filterEnvStep(t) {
        const { attack, decay } = this.#m;
        if (this.#filtEnvSeg === 1) {
            if (attack > 0.0001 && t < attack) {
                this.#filtEnvLevel = t / attack;
            } else {
                this.#filtEnvLevel = 1;
                this.#filtEnvSeg = 2;
            }
            return;
        }
        const dt = t - attack;
        if (decay > 0.0001 && dt < decay) {
            this.#filtEnvLevel = 1 - (dt / decay);
        } else {
            this.#filtEnvLevel = 0;
            this.#filtEnvSeg = 0;
        }
    }

    // Cutoff in Hz, with the LFOs, the filter envelope and the mod envelope
    #cutoff(t, modEnv) {
        const p = this.#p;
        const m = this.#m;
        let freq = this.#modulated(p.filterFreq, M_CUTOFF);
        if (!p.bypassFilterEnv && m.filterEnvAmt > 0.001 && this.#filtEnvSeg > 0) {
            this.#filterEnvStep(t);
            freq += (20000 - freq) * m.filterEnvAmt * this.#filtEnvLevel;
        }
        if (p.modEnvTarget === MOD_CUTOFF && modEnv > 0.001) {
            freq += (20000 - freq) * p.modEnvDepth * modEnv;
        }
        return freq;
    }

    #detuned(freq, detune, slot) {
        const cents = this.#modulated(detune, slot);
        return cents === 0 ? freq : freq * Math.exp(cents * LN2_OVER_1200);
    }

    // Adds frequency modulation to #f1 / #f2. The modulators run at the given frequencies,
    // the ones the oscillators have without FM.
    #addFm(depth, f1, f2, f3) {
        const p = this.#p;
        const algo = this.#m.fmAlgo;
        const osc2 = this.#v(p.osc2Wave, this.phase2, Math.min(0.49, f2 / sampleRate), this.oscCycle2);
        const osc3 = this.#v(p.osc3Wave, this.phase3, Math.min(0.49, f3 / sampleRate), this.oscCycle3);
        if (algo === 0) {
            this.#f1 += osc2 * depth;
        } else if (algo === 1) {
            this.#f1 += osc3 * depth;
        } else if (algo === 2) {
            this.#f1 += osc2 * depth;
            this.#f2 += osc3 * depth;
        } else if (algo === 3) {
            this.#f1 += (osc2 + osc3) * depth;
        } else if (algo === 4) {
            const osc1 = this.#v(p.osc1Wave, this.phase1, Math.min(0.49, f1 / sampleRate), this.oscCycle1);
            this.#f1 += osc2 * depth;
            this.#f2 += osc1 * depth;
        }
    }

    // Level of one oscillator; the mod envelope opens it when it targets the shape
    #oscGain(gain, slot, modEnv) {
        const level = clamp(this.#modulated(gain, slot), 0, 1);
        const p = this.#p;
        if (p.modEnvTarget !== MOD_SHAPE || !(modEnv > 0.001)) return level;
        return clamp(level + p.modEnvDepth * modEnv * (1 - level), 0, 1);
    }

    // The three oscillators and the sub, mixed
    #oscillators(t, modEnv) {
        const p = this.#p;
        const m = this.#m;
        let f1 = this.#detuned(p.osc1Freq, p.osc1Detune, M_DET1);
        let f2 = this.#detuned(p.osc2Freq, p.osc2Detune, M_DET2);
        let f3 = this.#detuned(p.osc3Freq, p.osc3Detune, M_DET3);

        // Pitch Punch transient envelope: the note starts up to 24 semitones high and
        // drops to its pitch in 60 ms, for a punchy attack
        const punch = clamp(this.#modulated(p.pitchPunch, M_PUNCH), 0, 1);
        if (punch > 0.001 && t < 0.06) {
            const ratio = Math.exp((1 - (t / 0.06)) * punch * 2400 * LN2_OVER_1200);
            f1 *= ratio;
            f2 *= ratio;
            f3 *= ratio;
        }

        this.#f1 = f1;
        this.#f2 = f2;
        if (!p.bypassFm && m.fmAmount > 0.001) {
            this.#addFm(m.fmAmount * 1000, f1, f2, f3);
            if (this.#f1 < 0) this.#f1 = 0;
            if (this.#f2 < 0) this.#f2 = 0;
        }
        if (modEnv > 0.001) {
            if (p.modEnvTarget === MOD_PITCH) {
                const ratio = Math.exp(p.modEnvDepth * modEnv * 1200 * LN2_OVER_1200);
                this.#f1 *= ratio;
                this.#f2 *= ratio;
                f3 *= ratio;
            } else if (p.modEnvTarget === MOD_FM && !p.bypassFm) {
                const amount = m.fmAmount * p.modEnvDepth * modEnv;
                if (amount > 0.001) this.#addFm(amount * 1000, f1, f2, f3);
            }
        }

        // Phase increments with Nyquist bounding & modulo
        const dt1 = phaseStep(this.#f1);
        const dt2 = phaseStep(this.#f2);
        const dt3 = phaseStep(f3);
        const adv1 = this.phase1 + dt1;
        const adv2 = this.phase2 + dt2;
        const adv3 = this.phase3 + dt3;
        this.oscCycle1 += adv1 >= 1 ? 1 : 0;
        this.oscCycle2 += adv2 >= 1 ? 1 : 0;
        this.oscCycle3 += adv3 >= 1 ? 1 : 0;
        this.phase1 = adv1 % 1.0;
        this.phase2 = adv2 % 1.0;
        this.phase3 = adv3 % 1.0;

        const o1 = this.#v(p.osc1Wave, this.phase1, dt1, this.oscCycle1) * this.#oscGain(p.osc1Gain, M_GAIN1, modEnv);
        const o2 = this.#v(p.osc2Wave, this.phase2, dt2, this.oscCycle2) * this.#oscGain(p.osc2Gain, M_GAIN2, modEnv);
        const o3 = this.#v(p.osc3Wave, this.phase3, dt3, this.oscCycle3) * this.#oscGain(p.osc3Gain, M_GAIN3, modEnv);

        // Optional sub-oscillator (pure sine 1 octave below osc1), at half the speed of
        // osc1: one sub cycle spans an even and an odd osc1 cycle
        const subGain = clamp(this.#modulated(p.subGain, M_SUB), 0, 1);
        const sub = subGain > 0.001 ? sinLookup((this.phase1 + (this.oscCycle1 % 2)) * 0.5) * subGain : 0;

        return (o1 + o2 + o3 + sub) * (1 - p.noiseMix);
    }

    // Filtered noise. The generator advances even when the noise is bypassed.
    #noise() {
        this.#rngState = xorshift32(this.#rngState);
        const p = this.#p;
        if (p.bypassNoise) return 0;
        const white = (this.#rngState / 2147483648) * clamp(this.#modulated(p.noiseMix, M_NOISE), 0, 1);

        let g = p.noiseG;
        let k = p.noiseK;
        const freq = this.#modulated(p.noiseFilterFreq, M_NOISE_FREQ);
        const q = clamp(this.#modulated(p.noiseFilterQ, M_NOISE_Q), 0.1, 20);
        if (freq !== p.noiseFilterFreq || q !== p.noiseFilterQ) {
            g = tptG(clamp(freq, 20, 20000));
            k = 1 / q;
        }
        this.#tptFilt(this.#noiseFilt, white, g, k);
        return this.#filterOutput(p.noiseMode);
    }

    // Analog-style warm drive / saturation for bass
    #saturate(x) {
        const drive = clamp(this.#modulated(this.#p.drive, M_DRIVE), 0, 1);
        if (!(drive > 0.001)) return x;
        const driven = x * (1 + drive * 3.5);
        return driven / (1 + Math.abs(driven) * 0.6);
    }

    #isFilterMovedByLfo() {
        const lfo1 = this.#lfo1;
        const lfo2 = this.#lfo2;
        return lfo1[M_CUTOFF] !== 0 || lfo2[M_CUTOFF] !== 0 || lfo1[M_Q] !== 0 || lfo2[M_Q] !== 0;
    }

    #isCutoffModulated(modEnv) {
        return (this.#p.hasLfo && this.#isFilterMovedByLfo())
            || (this.#m.filterEnvAmt > 0.001 && this.#filtEnvSeg > 0)
            || (this.#p.modEnvTarget === MOD_CUTOFF && modEnv > 0.001);
    }

    #filter(x, cutoff, modEnv) {
        const p = this.#p;
        if (p.bypassFilter) return x;
        let g = p.filterG;
        let k = p.filterK;
        if (this.#isCutoffModulated(modEnv)) {
            g = tptG(cutoff < 20 ? 20 : cutoff);
            k = 1 / clamp(this.#modulated(p.filterQ, M_Q), 0.1, 20);
        }
        this.#tptFilt(this.filt, x, g, k);
        // 24 dB: the same filter a second time
        if (p.filterSlope >= 24) this.#tptFilt(this.filt2, this.#filterOutput(p.filterMode), g, k);
        return this.#filterOutput(p.filterMode);
    }

    #amplitude(t, time) {
        const p = this.#p;
        const m = this.#m;
        if (this.#envSegment > 0 && this.#envSegment < 4 && this.#isReleased(time)) {
            this.releaseStartLevel = this.#envLevel;
            this.#envSegment = 4;
            this.#envSegmentStart = t;
        }
        // stepped even when bypassed: its end is what ends the voice
        const env = this.#envelopeStep(t, m.attack, m.decay, m.sustain, m.release, p.velocity);
        return (p.bypassEnv ? 1 : env) * Math.max(0, this.#modulated(p.master, M_MASTER));
    }

    // One mono sample, t seconds after the start of the note
    #renderSample(t, time) {
        this.#advanceLfos(time);
        // without an LFO, the values computed for the block hold
        if (this.#p.hasLfo) this.#modulate();
        const modEnv = this.#modEnvelope(t, time);
        const cutoff = this.#cutoff(t, modEnv);
        const dry = this.#saturate(this.#oscillators(t, modEnv) + this.#noise());
        return this.#filter(dry, cutoff, modEnv) * this.#amplitude(t, time);
    }

    process(inputs, outputs, parameters) {
        const output = outputs[0];
        if (!output || output.length === 0) return true;

        const left = output[0];
        const right = output.length > 1 ? output[1] : null;
        const frames = left.length;
        if (frames === 0) return true;

        // Not triggered yet: silence
        if (this.startTime < 0) {
            left.fill(0);
            if (right) right.fill(0);
            return true;
        }

        this.#readParams(parameters);
        const { panL, panR } = this.#p;
        for (let i = 0; i < frames; i++) {
            const time = (currentFrame + i) / sampleRate;
            const t = time - this.startTime;
            const y = t < 0 ? 0 : this.#renderSample(t, time);
            left[i] = y * panL;
            if (right) right[i] = y * panR;
        }

        // When pooled (real-time reuse), keep the processor alive so it can
        // handle reset/trigger messages on reuse. When not pooled (offline
        // export), return false when idle so the browser can GC the processor.
        return this.#pooled || this.#envSegment !== 0;
    }
}

registerProcessor('synth-voice', SynthVoiceProcessor);
`

export default SYNTH_VOICE_PROCESSOR_SOURCE
