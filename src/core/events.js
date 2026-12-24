/**
 * Canonical playbackEvents event names.
 * Values are the exact wire strings — do not rename them.
 */
export const EVENTS = Object.freeze({
    // Transport / engine
    PLAYBACK_START: 'playbackStart',
    PLAYBACK_STOP: 'playbackStop',
    BPM_CHANGE: 'bpmChange',
    STALL: 'stall',
    STALL_RESUME: 'stallResume',
    WORKLET_STATUS_CHANGE: 'workletStatusChange',

    // Pattern / data
    /**
     * Payload contract: an ARRAY of the tracks that changed → the audio engine
     * re-syncs exactly those; NOTHING → the whole selected pattern is re-synced.
     * Both are legitimate, so an emit with no payload is not a missing argument:
     * it means "everything". Prefer passing the tracks when you know them —
     * PATTERN_CHANGE / NOTE_CHANGE are the only events whose payload changes
     * behaviour (see the PATTERN_CHANGE subscriber in logic/sequencer.js).
     */
    PATTERN_CHANGE: 'patternChange',
    PATTERN_STRUCTURE_CHANGE: 'patternStructureChange',
    PATTERN_META_CHANGE: 'patternMetaChange',
    SELECTED_PATTERN_CHANGE: 'selectedPatternChange',
    /** Same payload contract as PATTERN_CHANGE. */
    NOTE_CHANGE: 'noteChange',
    NOTE_TRIGGER: 'noteTrigger',
    TRACK_SELECT: 'trackSelect',
    TRACK_PARAM_CHANGE: 'trackParamChange',
    HISTORY_CHANGE: 'historyChange',
    DRUMKIT_CHANGE: 'drumkitChange',

    // Views and modes
    /** Payload: the new master volume, set by the Mix view or the grid's Master slider. */
    MASTER_VOLUME_CHANGE: 'masterVolumeChange',
    /** Payload: the new appState.playMode. The mode switch chose the pattern or the song. */
    PLAY_MODE_CHANGE: 'playModeChange',
})
