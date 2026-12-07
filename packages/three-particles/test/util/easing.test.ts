import { easings, getEase, makeBounce } from '../../src/util/easing'

describe('easing', () => {
    describe('getEase', () => {
        it('should return methods for all EaseType values', () => {
            expect(getEase('linear')).not.toBeNull()
            expect(getEase('quadOut')).not.toBeNull()
            expect(() =>
                getEase(
                    // @ts-expect-error Expect error
                    'notexistent',
                ),
            ).toThrow()
        })
    })

    describe('linear', () => {
        it('should have no easing', () => {
            expect(easings.linear(0)).toEqual(0)
            expect(easings.linear(1)).toEqual(1)
            expect(easings.linear(0.25)).toEqual(0.25)
        })
    })

    describe('quadIn', () => {
        it('should exponentially increase', () => {
            expect(easings.quadIn(0)).toEqual(0)
            expect(easings.quadIn(1)).toEqual(1)
            expect(easings.quadIn(0.25)).toEqual(0.0625)
            expect(easings.quadIn(0.75)).toEqual(0.5625)
        })
    })

    describe('pow2Out', () => {
        it('should exponentially decrease', () => {
            expect(easings.quadOut(0)).toEqual(0)
            expect(easings.quadOut(1)).toEqual(1)
            expect(easings.quadOut(0.25)).toEqual(0.4375)
            expect(easings.quadOut(0.75)).toEqual(0.9375)
        })
    })

    describe('circleIn', () => {
        it('should ', () => {
            expect(easings.circIn(0)).toEqual(0)
            expect(easings.circIn(1)).toEqual(1)
        })
    })

    describe('circleOut', () => {
        it('should ', () => {
            expect(easings.circOut(0)).toEqual(0)
            expect(easings.circOut(1)).toEqual(1)
        })
    })

    describe('getEase prototype keys (TP-8)', () => {
        it('throws on Object.prototype-named ids instead of resolving them', () => {
            for (const id of ['toString', 'valueOf', 'constructor']) {
                expect(() =>
                    getEase(
                        // @ts-expect-error Expect error
                        id,
                    ),
                ).toThrow(`${id}' was not found`)
            }
        })
    })

    describe('makeBounce endpoint guard (TP-11)', () => {
        it('returns 1, not NaN, when float error puts x past the last segment', () => {
            const bounce = makeBounce(2, 0.14)
            expect(bounce(1 - 2 ** -53)).toBe(1)
        })

        it('still interpolates and clamps normally', () => {
            const bounce = makeBounce(2, 0.14)
            expect(bounce(0)).toBe(0)
            expect(bounce(1)).toBe(1)
            const mid = bounce(0.5)
            expect(Number.isNaN(mid)).toBe(false)
            expect(mid).toBeGreaterThan(0)
            expect(mid).toBeLessThan(1)
        })
    })

    describe('circleInverse', () => {
        const f = getEase('circleInverse')

        it('runs 0 → 0.5 → 1, steep at the ends and flat in the middle', () => {
            expect(f(0)).toBe(0)
            expect(f(0.5)).toBeCloseTo(0.5)
            expect(f(1)).toBe(1)
            expect(f(0.25)).toBeCloseTo(Math.sqrt(0.25 * 0.75))
            expect(f(0.75)).toBeCloseTo(1 - Math.sqrt(0.25 * 0.75))
            // Flat in the middle: a small step there moves the output much less than at an end.
            expect(f(0.55) - f(0.45)).toBeLessThan((f(0.1) - f(0)) / 2)
        })

        it('clamps outside [0, 1] and is a registered id', () => {
            expect(f(-1)).toBe(0)
            expect(f(2)).toBe(1)
            expect(
                Object.prototype.hasOwnProperty.call(easings, 'circleInverse'),
            ).toBe(true)
            expect(
                Object.prototype.hasOwnProperty.call(
                    easings,
                    'circleInverseOut',
                ),
            ).toBe(false)
        })
    })
})
