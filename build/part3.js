    /* Normalized integer-periodic fBM — verbatim loop from FORMULAS.md section 4:
       amp starts 0.5, freq starts at basePeriod and doubles (lacunarity 2),
       amp *= gain per octave, seed offset i*1013, return value / ampSum. */
    function fbm(u, v, seed, period, octaves, gain) {
        const basePeriod = Math.max(1, Math.round(period));
        const nOct = Math.max(1, Math.round(octaves));
        const g = gain;
        let value = 0.0, amp = 0.5, ampSum = 0.0, freq = basePeriod;
        for (let i = 0; i < nOct; i++) {
            value += amp * periodicNoise2D(u * freq, v * freq, freq, seed + i * 1013);
            ampSum += amp;
            freq *= 2;
            amp *= gain;
        }
        return value / ampSum;
    }

    /* Nested domain warping — verbatim offsets/seeds from FORMULAS.md section 4:
       qx,qy then rx,ry then h with constants 0.52/0.13/0.17/0.92/0.83/0.28
       and seed offsets +17/+31/+53/+79. */
    function domainWarpHeight(u, v, seed, warp, period, octaves, gain) {
        const qx = fbm(u, v, seed, period, octaves, gain);
        const qy = fbm(u + 0.52, v + 0.13, seed + 17, period, octaves, gain);
        const rx = fbm(u + warp * qx + 0.17, v + warp * qy + 0.92, seed + 31, period, octaves, gain);
        const ry = fbm(u + warp * qx + 0.83, v + warp * qy + 0.28, seed + 53, period, octaves, gain);
        return fbm(u + warp * rx, v + warp * ry, seed + 79, period, octaves, gain);
    }