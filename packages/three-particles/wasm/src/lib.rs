//! Per-particle simulation kernel for three-particles.
//!
//! The kernel advances every active particle of one emitter by one frame and
//! writes its render attributes. It mirrors `ParticleState.update()` and the
//! buffer writers in `src/sim/renderWriters.ts` operation for operation
//! (same f64 arithmetic in the same order, `Math.sin`/`Math.cos` imported
//! from JS), so its output matches the JS path exactly.
//!
//! Memory is owned by the JS side (`src/wasm/simCore.ts`): it lays out the
//! particle records, the compiled timeline program and the output buffers
//! in linear memory and passes pointers in. Spawning (which draws random
//! numbers) stays in JS so both paths consume `Math.random` identically.
//!
//! The layout constants below are duplicated in `src/wasm/layout.ts`.

#![no_std]

use core::panic::PanicInfo;

#[panic_handler]
fn panic(_: &PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

#[link(wasm_import_module = "env")]
extern "C" {
    fn js_sin(x: f64) -> f64;
    fn js_cos(x: f64) -> f64;
}

// --- Particle record: `stride` f64 per particle. --------------------------
// Field 0 is reserved; liveness is the separate `alive` byte array.
const LIFE: usize = 1;
const LIFE_EXP: usize = 2;
const LIFE_INV: usize = 3;
const PX: usize = 4;
const PY: usize = 5;
const PZ: usize = 6;
const VX: usize = 7;
const VY: usize = 8;
const VZ: usize = 9;
const SX: usize = 10;
const SY: usize = 11;
const SZ: usize = 12;
const RX: usize = 13;
const RY: usize = 14;
const RZ: usize = 15;
const RVX: usize = 16;
const RVY: usize = 17;
const RVZ: usize = 18;
const OX: usize = 19;
const OY: usize = 20;
const OZ: usize = 21;
const OVX: usize = 22;
const OVY: usize = 23;
const OVZ: usize = 24;
const FWD: usize = 25;
const TR: usize = 26;
const TG: usize = 27;
const TB: usize = 28;
const TA: usize = 29;
const SEED: usize = 30;
// 31..33: origin (not rendered). Timeline params start at 34:
// [low, diff, current] per program slot.
const PARAMS: usize = 34;

// --- Program ops (i32 stream). ---------------------------------------------
/// `[0, target, tl_off, tl_len, use_emitter, slot]`
const OP_FLOAT: i32 = 0;
/// `[1, target, n, (tl_off, tl_len, use_emitter, slot, kind) * n]`
const OP_ADDITIVE: i32 = 1;
/// `[2, tl_off, tl_len, use_emitter]`
const OP_COLOR: i32 = 2;

#[allow(dead_code)]
const TARGET_NONE: i32 = -1; // any other negative target is a no-op too
const TARGET_SCALE: i32 = -2;

const KIND_SET: i32 = 0;
const KIND_ADD: i32 = 1;
const KIND_SPAWN: i32 = 2;

// --- Flags. -----------------------------------------------------------------
const FLAG_POINTS: u32 = 1;
const FLAG_INSTANCED: u32 = 2;
const FLAG_SHADER: u32 = 4;
const FLAG_ROTATE_TO_ORIENTATION: u32 = 8;

const EPSILON: f64 = f64::EPSILON;

#[inline(always)]
unsafe fn tl(timelines: *const f32, i: usize) -> f64 {
    *timelines.add(i) as f64
}

/// `getTimelineValue` (stride 2), including its clamping and binary search.
#[inline(always)]
unsafe fn timeline_value(t: *const f32, len: usize, time: f64) -> f64 {
    if len == 0 {
        return 0.0;
    }
    let last = len - 2;
    if time <= tl(t, 0) {
        return tl(t, 1);
    }
    if time >= tl(t, last) {
        return tl(t, last + 1);
    }
    let mut lo = 0usize;
    let mut hi = len / 2;
    while lo < hi {
        let mid = (lo + hi) >> 1;
        if tl(t, mid * 2) < time {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    let mut b = lo * 2;
    let a = if b >= 2 { b - 2 } else { 0 };
    if b == len {
        b -= 2;
    }
    let ta = tl(t, a);
    let tb = tl(t, b);
    if (ta - tb).abs() <= EPSILON {
        tl(t, a + 1)
    } else {
        let va = tl(t, a + 1);
        let vb = tl(t, b + 1);
        let alpha = (time - ta) / (tb - ta);
        (vb - va) * alpha + va
    }
}

/// `getTimelineValues(timeline, 3, time, out)` for color (stride 4); the
/// results are rounded through f32 like the JS `Float32Array` scratch.
#[inline(always)]
unsafe fn color_value(t: *const f32, len: usize, time: f64, out: &mut [f64; 3]) {
    let last = len - 4;
    if time <= tl(t, 0) {
        for i in 0..3 {
            out[i] = tl(t, 1 + i);
        }
        return;
    }
    if time >= tl(t, last) {
        for i in 0..3 {
            out[i] = tl(t, last + 1 + i);
        }
        return;
    }
    let mut lo = 0usize;
    let mut hi = len / 4;
    while lo < hi {
        let mid = (lo + hi) >> 1;
        if tl(t, mid * 4) < time {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    let mut b = lo * 4;
    let a = if b >= 4 { b - 4 } else { 0 };
    if b == len {
        b -= 4;
    }
    let ta = tl(t, a);
    let tb = tl(t, b);
    if (ta - tb).abs() <= EPSILON {
        for i in 0..3 {
            out[i] = tl(t, a + i + 1);
        }
    } else {
        for i in 0..3 {
            let va = tl(t, a + i + 1);
            let vb = tl(t, b + i + 1);
            let alpha = (time - ta) / (tb - ta);
            out[i] = (((vb - va) * alpha + va) as f32) as f64;
        }
    }
}

#[inline(always)]
unsafe fn set_target(r: *mut f64, target: i32, v: f64) {
    if target >= 0 {
        *r.add(target as usize) = v;
    } else if target == TARGET_SCALE {
        *r.add(SX) = v;
        *r.add(SY) = v;
        *r.add(SZ) = v;
    }
}

/// lodash `clamp(x, 0, 1)` (NaN passes through).
#[inline(always)]
fn clamp01(x: f64) -> f64 {
    if x != x {
        return x;
    }
    let x = if x <= 1.0 { x } else { 1.0 };
    if x >= 0.0 {
        x
    } else {
        0.0
    }
}

/// `Quaternion.setFromEuler` for order XYZ.
#[inline(always)]
unsafe fn quat_xyz(x: f64, y: f64, z: f64) -> (f64, f64, f64, f64) {
    let c1 = js_cos(x / 2.0);
    let c2 = js_cos(y / 2.0);
    let c3 = js_cos(z / 2.0);
    let s1 = js_sin(x / 2.0);
    let s2 = js_sin(y / 2.0);
    let s3 = js_sin(z / 2.0);
    (
        s1 * c2 * c3 + c1 * s2 * s3,
        c1 * s2 * c3 - s1 * c2 * s3,
        c1 * c2 * s3 + s1 * s2 * c3,
        c1 * c2 * c3 - s1 * s2 * s3,
    )
}

/// Runs the compiled timeline program on one particle (`ParticleState`'s
/// per-frame property pass).
#[inline(always)]
unsafe fn run_program(
    r: *mut f64,
    program: *const i32,
    program_len: usize,
    timelines: *const f32,
    particle_alpha: f64,
    emitter_alpha: f64,
) {
    let mut pc = 0usize;
    while pc < program_len {
        let op = *program.add(pc);
        if op == OP_FLOAT {
            let target = *program.add(pc + 1);
            let off = *program.add(pc + 2) as usize;
            let len = *program.add(pc + 3) as usize;
            let time = if *program.add(pc + 4) != 0 {
                emitter_alpha
            } else {
                particle_alpha
            };
            let p = r.add(PARAMS + 3 * (*program.add(pc + 5) as usize));
            let v = timeline_value(timelines.add(off), len, time) * *p.add(1) + *p;
            set_target(r, target, v);
            pc += 6;
        } else if op == OP_ADDITIVE {
            let target = *program.add(pc + 1);
            let n = *program.add(pc + 2) as usize;
            let mut base = 0.0f64;
            let mut sum = 0.0f64;
            let mut e = pc + 3;
            for _ in 0..n {
                let off = *program.add(e) as usize;
                let len = *program.add(e + 1) as usize;
                let use_emitter = *program.add(e + 2) != 0;
                let p = r.add(PARAMS + 3 * (*program.add(e + 3) as usize));
                let kind = *program.add(e + 4);
                if kind == KIND_SPAWN {
                    base = *p.add(2);
                } else {
                    let time = if use_emitter {
                        emitter_alpha
                    } else {
                        particle_alpha
                    };
                    let v = timeline_value(timelines.add(off), len, time) * *p.add(1) + *p;
                    if kind == KIND_ADD {
                        sum += v;
                    } else if kind == KIND_SET {
                        base = v;
                    }
                }
                e += 5;
            }
            set_target(r, target, base + sum);
            pc = e;
        } else if op == OP_COLOR {
            let off = *program.add(pc + 1) as usize;
            let len = *program.add(pc + 2) as usize;
            let time = if *program.add(pc + 3) != 0 {
                emitter_alpha
            } else {
                particle_alpha
            };
            let mut c = [0.0f64; 3];
            color_value(timelines.add(off), len, time, &mut c);
            *r.add(TR) = c[0];
            *r.add(TG) = c[1];
            *r.add(TB) = c[2];
            pc += 4;
        } else {
            // Unknown op: stop rather than misread the stream.
            return;
        }
    }
}

/// Advances every active particle of one emitter by `dt` and writes the
/// render attributes of the ones still alive, packed from index 0.
///
/// `outputs` points at `u32` byte offsets of the f32 output arrays, in the
/// order of `attributeLayout()` in `src/sim/renderTarget.ts`.
///
/// `alive[i]` is 1 for an active particle; the kernel clears it when the
/// particle dies. The lowest inactive index after the pass is stored in
/// `*first_free` (`count` when every slot is active) so the JS spawner can
/// skip the full prefix.
///
/// Returns the number of particles written (the emitter's new active count).
#[no_mangle]
pub unsafe extern "C" fn tp_update(
    records: *mut f64,
    alive: *mut u8,
    first_free: *mut u32,
    count: u32,
    stride: u32,
    program: *const i32,
    program_len: u32,
    timelines: *const f32,
    flags: u32,
    outputs: *const u32,
    shader_size: f64,
    dt: f64,
    emitter_alpha: f64,
) -> u32 {
    let stride = stride as usize;
    let program_len = program_len as usize;
    let shader = flags & FLAG_SHADER != 0;
    let rotate_to_orientation = flags & FLAG_ROTATE_TO_ORIENTATION != 0;
    let out = |i: usize| *outputs.add(i) as usize as *mut f32;
    let mut n = 0usize;
    let count = count as usize;
    let mut free = count;

    for i in 0..count {
        if *alive.add(i) == 0 {
            if free == count {
                free = i;
            }
            continue;
        }
        let r = records.add(i * stride);

        // --- ParticleState.update -------------------------------------
        let life = *r.add(LIFE) + dt;
        *r.add(LIFE) = life;
        let alpha = clamp01(life * *r.add(LIFE_INV));
        run_program(r, program, program_len, timelines, alpha, emitter_alpha);

        let (vx, vy, vz) = (*r.add(VX), *r.add(VY), *r.add(VZ));
        if vx * vx + vy * vy + vz * vz > EPSILON {
            *r.add(PX) = *r.add(PX) + vx * dt;
            *r.add(PY) = *r.add(PY) + vy * dt;
            *r.add(PZ) = *r.add(PZ) + vz * dt;
        }
        let (rvx, rvy, rvz) = (*r.add(RVX), *r.add(RVY), *r.add(RVZ));
        if rvx * rvx + rvy * rvy + rvz * rvz > EPSILON {
            *r.add(RX) += rvx * dt;
            *r.add(RY) += rvy * dt;
            *r.add(RZ) += rvz * dt;
        }
        let (ovx, ovy, ovz) = (*r.add(OVX), *r.add(OVY), *r.add(OVZ));
        if ovx * ovx + ovy * ovy + ovz * ovz > EPSILON {
            *r.add(OX) += ovx * dt;
            *r.add(OY) += ovy * dt;
            *r.add(OZ) += ovz * dt;
        }
        let fwd = *r.add(FWD);
        if !((fwd - 0.0).abs() <= EPSILON) {
            // (0, 1, 0).applyEuler(orientation)
            let (qx, qy, qz, qw) = quat_xyz(*r.add(OX), *r.add(OY), *r.add(OZ));
            let (vx, vy, vz) = (0.0f64, 1.0f64, 0.0f64);
            let tx = 2.0 * (qy * vz - qz * vy);
            let ty = 2.0 * (qz * vx - qx * vz);
            let tz = 2.0 * (qx * vy - qy * vx);
            let dx = vx + qw * tx + qy * tz - qz * ty;
            let dy = vy + qw * ty + qz * tx - qx * tz;
            let dz = vz + qw * tz + qx * ty - qy * tx;
            let s = fwd * dt;
            *r.add(PX) += dx * s;
            *r.add(PY) += dy * s;
            *r.add(PZ) += dz * s;
        }

        // --- ParticleEmitterState.update: death check ---------------------
        if life > *r.add(LIFE_EXP) {
            *alive.add(i) = 0;
            if free == count {
                free = i;
            }
            continue;
        }

        let (rfx, rfy, rfz) = if rotate_to_orientation {
            (
                *r.add(RX) + *r.add(OX),
                *r.add(RY) + *r.add(OY),
                *r.add(RZ) + *r.add(OZ),
            )
        } else {
            (*r.add(RX), *r.add(RY), *r.add(RZ))
        };

        // --- Render buffers ------------------------------------------------
        let (tr, tg, tb, ta) = (*r.add(TR), *r.add(TG), *r.add(TB), *r.add(TA));
        if flags & FLAG_POINTS != 0 {
            let pos = out(0).add(n * 3);
            *pos = *r.add(PX) as f32;
            *pos.add(1) = *r.add(PY) as f32;
            *pos.add(2) = *r.add(PZ) as f32;
            let col = out(1).add(n * 4);
            *col = tr as f32;
            *col.add(1) = tg as f32;
            *col.add(2) = tb as f32;
            *col.add(3) = ta as f32;
            *out(2).add(n) = rfz as f32;
            if shader {
                let pc = out(3).add(n * 4);
                *pc = tr as f32;
                *pc.add(1) = tg as f32;
                *pc.add(2) = tb as f32;
                *pc.add(3) = ta as f32;
                write_age(r, out(4).add(n));
                *out(5).add(n) = life as f32;
                *out(6).add(n) = *r.add(SEED) as f32;
                *out(7).add(n) = (*r.add(SX) * shader_size) as f32;
                *out(8).add(n) = rfz as f32;
            }
        } else if flags & FLAG_INSTANCED != 0 {
            // Matrix4.compose(position, quaternion(rotationFinal), scale)
            let (x, y, z, w) = quat_xyz(rfx, rfy, rfz);
            let (x2, y2, z2) = (x + x, y + y, z + z);
            let (xx, xy, xz) = (x * x2, x * y2, x * z2);
            let (yy, yz, zz) = (y * y2, y * z2, z * z2);
            let (wx, wy, wz) = (w * x2, w * y2, w * z2);
            let (sx, sy, sz) = (*r.add(SX), *r.add(SY), *r.add(SZ));
            let m = out(0).add(n * 16);
            *m = ((1.0 - (yy + zz)) * sx) as f32;
            *m.add(1) = ((xy + wz) * sx) as f32;
            *m.add(2) = ((xz - wy) * sx) as f32;
            *m.add(3) = 0.0;
            *m.add(4) = ((xy - wz) * sy) as f32;
            *m.add(5) = ((1.0 - (xx + zz)) * sy) as f32;
            *m.add(6) = ((yz + wx) * sy) as f32;
            *m.add(7) = 0.0;
            *m.add(8) = ((xz + wy) * sz) as f32;
            *m.add(9) = ((yz - wx) * sz) as f32;
            *m.add(10) = ((1.0 - (xx + yy)) * sz) as f32;
            *m.add(11) = 0.0;
            *m.add(12) = *r.add(PX) as f32;
            *m.add(13) = *r.add(PY) as f32;
            *m.add(14) = *r.add(PZ) as f32;
            *m.add(15) = 1.0;
            let col = out(1).add(n * 3);
            *col = tr as f32;
            *col.add(1) = tg as f32;
            *col.add(2) = tb as f32;
            if shader {
                let pc = out(2).add(n * 4);
                *pc = tr as f32;
                *pc.add(1) = tg as f32;
                *pc.add(2) = tb as f32;
                *pc.add(3) = ta as f32;
                write_age(r, out(3).add(n));
                *out(4).add(n) = life as f32;
                *out(5).add(n) = *r.add(SEED) as f32;
            }
        }
        n += 1;
    }
    *first_free = free as u32;
    n as u32
}

/// `particleAge`: life / expectancy clamped to 1 (`Math.min` keeps NaN).
#[inline(always)]
unsafe fn write_age(r: *mut f64, out: *mut f32) {
    let expectancy = *r.add(LIFE_EXP);
    *out = if expectancy > 0.0 {
        let a = *r.add(LIFE) / expectancy;
        (if a > 1.0 { 1.0 } else { a }) as f32
    } else {
        0.0
    };
}
