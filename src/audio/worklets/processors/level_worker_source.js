/**
 * A worker that plays synth notes nobody hears, to know how loud they are: the synth
 * voice processor runs in it as in an audio worklet, at a lower rate.
 */
import SYNTH_VOICE_SOURCE from './synth_voice_source.js'

const SAMPLE_RATE = 22050
const BLOCK = 128
const FRAMES = Math.ceil((0.6 * SAMPLE_RATE) / BLOCK) * BLOCK
const HELD_SECONDS = 0.4
/** The loudest such stretch counts, 60 ms. */
const LEVEL_FRAMES = Math.round(0.06 * SAMPLE_RATE)

export default `
let currentTime = 0;
let currentFrame = 0;
let sampleRate = ${SAMPLE_RATE};
let Processor = null;
class AudioWorkletProcessor {
    constructor() { this.port = { onmessage: null, postMessage() {} }; }
}
const registerProcessor = (_name, processor) => { Processor = processor; };
${SYNTH_VOICE_SOURCE}
function levelOf({ patch, tables }) {
    const voice = new Processor();
    const send = (data) => voice.port.onmessage({ data });
    for (const { index, cycles } of tables) send({ type: 'table', index, cycles });
    send({ type: 'note', time: 0, releaseTime: ${HELD_SECONDS}, serial: 1, patch });
    const left = new Float32Array(${BLOCK});
    const right = new Float32Array(${BLOCK});
    let power = 0;
    let loudest = 0;
    let count = 0;
    for (let frame = 0; frame < ${FRAMES}; frame += ${BLOCK}) {
        currentFrame = frame;
        currentTime = frame / sampleRate;
        left.fill(0);
        right.fill(0);
        voice.process([[]], [[left, right]], {});
        for (let i = 0; i < ${BLOCK}; i++) {
            power += left[i] * left[i] + right[i] * right[i];
            if (++count < ${LEVEL_FRAMES}) continue;
            if (power > loudest) loudest = power;
            power = 0;
            count = 0;
        }
    }
    return Math.sqrt(loudest / (2 * ${LEVEL_FRAMES}));
}
onmessage = ({ data: { id, notes } }) => {
    postMessage({ id, levels: notes.map(levelOf) });
};
`
