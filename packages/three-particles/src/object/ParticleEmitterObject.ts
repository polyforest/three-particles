/**
 * An emitter's render object inside a `ParticleEffect`. The particles are
 * simulated in the effect's worker; the object receives each frame.
 */
export interface ParticleEmitterObject {
    readonly isParticleEmitterObject: true

    /** Advances the object's shader clock (`uTime`). */
    update(dT: number): void
    /** Restarts the shader clock. */
    reset(): void
    dispose(): void
}

export function isParticleEmitterObject(
    object: any,
): object is ParticleEmitterObject {
    return object.isParticleEmitterObject
}
