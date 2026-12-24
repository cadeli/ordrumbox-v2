// The DJ goes through his poses while the app plays.

import { TICK } from '../../core/constants.js'

/** Poses of assets/images/dj.png, one under the other. */
const POSE_COUNT = 8
/** Both hands on the records, while nothing plays. */
const REST_POSE = 2
/** How many beats he takes to go through his poses. */
const BEATS_PER_LOOP = 2
const TICKS_PER_POSE = (BEATS_PER_LOOP * TICK) / POSE_COUNT

/**
 * @param {boolean} isRunning
 * @param {number} tick - transport position
 * @returns {number} index of the pose to show
 */
export function djPose(isRunning, tick) {
    return isRunning ? Math.floor(Math.max(0, tick) / TICKS_PER_POSE) % POSE_COUNT : REST_POSE
}
