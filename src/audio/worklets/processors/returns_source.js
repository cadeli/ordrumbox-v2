/**
 * Shared returns AudioWorkletProcessor source: the tape echo, the spring reverb
 * and the saturation that every track can send to. Only the effects come out,
 * never the sound sent, which already plays through its strip.
 *
 * The echo and the reverb are the returns of the Rust app
 * (ordrumbox-dsp/src/returns.rs). The echo also feeds the reverb.
 *
 *   input 0 -> highpass 120 Hz -> tape echo -> echoLevel ------------> output
 *                                     '-> echoReverb --.
 *   input 1 -----------------------------------------> spring reverb -> output
 *   input 2 -> saturation -> satLevel -------------------------------> output
 */

const RETURNS_PROCESSOR_SOURCE = `
const COMB_TUNINGS_L = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617];
const COMB_TUNINGS_R = [1139, 1211, 1300, 1379, 1445, 1514, 1580, 1640];
const ALLPASS_TUNINGS_L = [556, 441, 341, 225];
const ALLPASS_TUNINGS_R = [579, 464, 364, 248];
const DISPERSION_STAGES = 8;
const REVERB_INPUT_GAIN = 0.0075;
const MAX_ECHO_SECONDS = 2.1;
const ECHO_LOW_CUT_HZ = 120;
const ECHO_LOW_CUT_K = Math.SQRT2; // 1 / Q, Butterworth
const WOW_HZ = 0.6;
const OUTPUT_LIMIT = 2;
// Longer than the longest gap between two repeats of the echo
const IDLE_SECONDS = 3;
const SILENCE = 1e-6;

const flush = (x) => (x < 1e-15 && x > -1e-15 ? 0 : x);
const limit = (x) => (x > OUTPUT_LIMIT ? OUTPUT_LIMIT : x < -OUTPUT_LIMIT ? -OUTPUT_LIMIT : x);
const repeat = (x) => x * 0.5 + Math.tanh(x * 1.5) * 0.5;

class Comb {
    constructor(len) { this.buf = new Float32Array(len); this.idx = 0; this.store = 0; }
    process(input, damp, undamped, feedback) {
        const out = this.buf[this.idx];
        this.store = flush(out * undamped + this.store * damp);
        this.buf[this.idx] = flush(input + this.store * feedback);
        if (++this.idx >= this.buf.length) this.idx = 0;
        return out;
    }
}

class Allpass {
    constructor(len) { this.buf = new Float32Array(len); this.idx = 0; }
    process(input) {
        const delayed = this.buf[this.idx];
        this.buf[this.idx] = flush(input + delayed * 0.5);
        if (++this.idx >= this.buf.length) this.idx = 0;
        return delayed - input;
    }
}

class DelayLine {
    constructor(len) { this.buf = new Float32Array(len); this.idx = 0; }
    read(delay) {
        const len = this.buf.length;
        let position = this.idx - Math.min(Math.max(delay, 1), len - 1);
        if (position < 0) position += len;
        const i = position | 0;
        const fraction = position - i;
        return this.buf[i] * (1 - fraction) + this.buf[(i + 1) % len] * fraction;
    }
    write(value) {
        this.buf[this.idx] = flush(value);
        if (++this.idx >= this.buf.length) this.idx = 0;
    }
}

class HighPass {
    constructor(hz) {
        const g = Math.tan(Math.PI * hz / sampleRate);
        this.a1 = 1 / (1 + g * (g + ECHO_LOW_CUT_K));
        this.a2 = g * this.a1;
        this.a3 = g * this.a2;
        this.z1 = 0;
        this.z2 = 0;
    }
    process(x) {
        const v3 = x - this.z2;
        const v1 = this.a1 * this.z1 + this.a2 * v3;
        const v2 = this.z2 + this.a2 * this.z1 + this.a3 * v3;
        this.z1 = flush(2 * v1 - this.z1);
        this.z2 = flush(2 * v2 - this.z2);
        return x - v1 * ECHO_LOW_CUT_K - v2;
    }
}

class ReturnsProcessor extends AudioWorkletProcessor {
    static get parameterDescriptors() {
        const kRate = (name, defaultValue, minValue, maxValue) =>
            ({ name, defaultValue, minValue, maxValue, automationRate: 'k-rate' });
        return [
            kRate('echoSeconds', 0.375, 0, 2),
            kRate('echoFeedback', 0.55, 0, 0.99),
            kRate('echoTone', 0.35, 0.05, 1),
            kRate('echoWow', 0.0015, 0, 0.005),
            kRate('echoReverb', 0.25, 0, 1),
            kRate('echoLevel', 1, 0, 1),
            kRate('reverbRoom', 0.8, 0, 1),
            kRate('reverbDamping', 0.4, 0, 1),
            kRate('reverbSpring', 0.6, 0, 0.9),
            kRate('reverbLevel', 1, 0, 1),
            kRate('satType', 0, 0, 2), // 0: soft, 1: hard, 2: tape
            kRate('satDrive', 4, 1, 7),
            kRate('satOut', 1, 0, 1),
            kRate('satLevel', 1, 0, 1),
        ];
    }

    constructor() {
        super();
        this.combsL = COMB_TUNINGS_L.map((len) => new Comb(len));
        this.combsR = COMB_TUNINGS_R.map((len) => new Comb(len));
        this.allpassesL = ALLPASS_TUNINGS_L.map((len) => new Allpass(len));
        this.allpassesR = ALLPASS_TUNINGS_R.map((len) => new Allpass(len));
        const echoFrames = Math.ceil(MAX_ECHO_SECONDS * sampleRate);
        this.echoL = new DelayLine(echoFrames);
        this.echoR = new DelayLine(echoFrames);
        this.lowCutL = new HighPass(ECHO_LOW_CUT_HZ);
        this.lowCutR = new HighPass(ECHO_LOW_CUT_HZ);
        this.toneL = 0;
        this.toneR = 0;
        this.wowPhase = 0;
        this.springX = new Float64Array(DISPERSION_STAGES);
        this.springY = new Float64Array(DISPERSION_STAGES);
        this.silence = new Float32Array(128);
        this.quietFrames = Infinity;
    }

    #isSilent(input) {
        for (let c = 0; c < input.length; c++) {
            const channel = input[c];
            for (let i = 0; i < channel.length; i++) {
                if (channel[i] > SILENCE || channel[i] < -SILENCE) return false;
            }
        }
        return true;
    }

    #saturate(x, type, drive) {
        const driven = x * drive;
        if (type < 0.5) return Math.tanh(driven);
        if (type < 1.5) return driven < -1 ? -1 : driven > 1 ? 1 : driven;
        return Math.atan(driven);
    }

    process(inputs, outputs, params) {
        const outL = outputs[0][0];
        const outR = outputs[0][1];
        const frames = outL.length;

        // Nothing is sent most of the time: rest once the tails have died away
        if (inputs.every((input) => this.#isSilent(input))) {
            if (this.quietFrames > IDLE_SECONDS * sampleRate) return true;
        } else {
            this.quietFrames = 0;
        }
        if (this.silence.length < frames) this.silence = new Float32Array(frames);

        const [echoIn, reverbIn, satIn] = inputs;
        const echoInL = echoIn[0] ?? this.silence, echoInR = echoIn[1] ?? echoInL;
        const reverbInL = reverbIn[0] ?? this.silence, reverbInR = reverbIn[1] ?? reverbInL;
        const satInL = satIn[0] ?? this.silence, satInR = satIn[1] ?? satInL;

        const echoFrames = params.echoSeconds[0] * sampleRate;
        const echoFeedback = params.echoFeedback[0], echoTone = params.echoTone[0];
        const wowFrames = params.echoWow[0] * sampleRate;
        const echoReverb = params.echoReverb[0], echoLevel = params.echoLevel[0];
        const room = params.reverbRoom[0] * 0.28 + 0.7;
        const damp = params.reverbDamping[0] * 0.4, undamped = 1 - damp;
        const spring = params.reverbSpring[0], reverbLevel = params.reverbLevel[0];
        const satType = params.satType[0], satDrive = params.satDrive[0];
        const satGain = params.satOut[0] * params.satLevel[0];

        let peak = 0;
        for (let i = 0; i < frames; i++) {
            this.wowPhase += WOW_HZ / sampleRate;
            if (this.wowPhase >= 1) this.wowPhase -= 1;
            const delay = echoFrames + wowFrames * Math.sin(2 * Math.PI * this.wowPhase);
            const wetL = this.echoL.read(delay), wetR = this.echoR.read(delay);
            this.toneL = flush(this.toneL + echoTone * (wetL - this.toneL));
            this.toneR = flush(this.toneR + echoTone * (wetR - this.toneR));
            this.echoL.write(this.lowCutL.process(echoInL[i]) + repeat(this.toneL * echoFeedback));
            this.echoR.write(this.lowCutR.process(echoInR[i]) + repeat(this.toneR * echoFeedback));
            const echoOutL = wetL * echoLevel, echoOutR = wetR * echoLevel;

            let sum = (reverbInL[i] + reverbInR[i] + (echoOutL + echoOutR) * echoReverb) * REVERB_INPUT_GAIN;
            for (let s = 0; s < DISPERSION_STAGES; s++) {
                const y = flush(-spring * sum + this.springX[s] + spring * this.springY[s]);
                this.springX[s] = sum;
                this.springY[s] = y;
                sum = y;
            }
            let reverbL = 0, reverbR = 0;
            for (let c = 0; c < 8; c++) {
                reverbL += this.combsL[c].process(sum, damp, undamped, room);
                reverbR += this.combsR[c].process(sum, damp, undamped, room);
            }
            for (let a = 0; a < 4; a++) {
                reverbL = this.allpassesL[a].process(reverbL);
                reverbR = this.allpassesR[a].process(reverbR);
            }

            const left = echoOutL + reverbL * reverbLevel + this.#saturate(satInL[i], satType, satDrive) * satGain;
            const right = echoOutR + reverbR * reverbLevel + this.#saturate(satInR[i], satType, satDrive) * satGain;
            outL[i] = limit(left);
            if (outR) outR[i] = limit(right);
            peak = Math.max(peak, Math.abs(left), Math.abs(right));
        }
        this.quietFrames = peak > SILENCE * 10 ? 0 : this.quietFrames + frames;
        return true;
    }
}
registerProcessor('returns', ReturnsProcessor);
`
export default RETURNS_PROCESSOR_SOURCE
