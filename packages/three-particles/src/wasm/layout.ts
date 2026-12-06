/**
 * Memory layout shared with the wasm kernel (wasm/src/lib.rs). Keep the two
 * in sync.
 */

/** Particle record fields (f64 index within a particle's record). */
export const F = {
    ACTIVE: 0,
    LIFE: 1,
    LIFE_EXP: 2,
    LIFE_INV: 3,
    PX: 4,
    PY: 5,
    PZ: 6,
    VX: 7,
    VY: 8,
    VZ: 9,
    SX: 10,
    SY: 11,
    SZ: 12,
    RX: 13,
    RY: 14,
    RZ: 15,
    RVX: 16,
    RVY: 17,
    RVZ: 18,
    OX: 19,
    OY: 20,
    OZ: 21,
    OVX: 22,
    OVY: 23,
    OVZ: 24,
    FWD: 25,
    TR: 26,
    TG: 27,
    TB: 28,
    TA: 29,
    SEED: 30,
    ORIGIN_X: 31,
    ORIGIN_Y: 32,
    ORIGIN_Z: 33,
    /** First timeline parameter: `[low, diff, current]` per program slot. */
    PARAMS: 34,
} as const

export const OP_FLOAT = 0
export const OP_ADDITIVE = 1
export const OP_COLOR = 2

export const TARGET_NONE = -1
export const TARGET_SCALE = -2

export const KIND_SET = 0
export const KIND_ADD = 1
export const KIND_SPAWN = 2

export const FLAG_POINTS = 1
export const FLAG_INSTANCED = 2
export const FLAG_SHADER = 4
export const FLAG_ROTATE_TO_ORIENTATION = 8

/** Timeline property id → record field (or a TARGET_* sentinel). */
export const PROPERTY_TARGETS: Readonly<Record<string, number>> = {
    x: F.PX,
    y: F.PY,
    z: F.PZ,
    xVel: F.VX,
    yVel: F.VY,
    zVel: F.VZ,
    originX: F.ORIGIN_X,
    originY: F.ORIGIN_Y,
    originZ: F.ORIGIN_Z,
    scale: TARGET_SCALE,
    scaleX: F.SX,
    scaleY: F.SY,
    scaleZ: F.SZ,
    rotationX: F.RX,
    rotationY: F.RY,
    rotationZ: F.RZ,
    rotationXVel: F.RVX,
    rotationYVel: F.RVY,
    rotationZVel: F.RVZ,
    orientationX: F.OX,
    orientationY: F.OY,
    orientationZ: F.OZ,
    orientationXVel: F.OVX,
    orientationYVel: F.OVY,
    orientationZVel: F.OVZ,
    forwardVel: F.FWD,
    colorR: F.TR,
    colorG: F.TG,
    colorB: F.TB,
    colorA: F.TA,
}
