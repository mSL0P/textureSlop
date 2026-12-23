/* ---------------------------------------------------------------- *
 * 4. Generators: finite, in-range, variance > 0.05
 * ---------------------------------------------------------------- */
function heightStats(h) {
    let min = Infinity, max = -Infinity, sum = 0, sumSq = 0, bad = 0;
    for (let i = 0; i < h.length; i++) {
        const v = h[i];
        if (!Number.isFinite(v)) { bad++; continue; }
        if (v < min) min = v;
        if (v > max) max = v;
        sum += v;
        sumSq += v * v;
    }
    const mean = sum / h.length;
    const variance = sumSq / h.length - mean * mean;
    return { min: min, max: max, mean: mean, variance: variance, bad: bad };
}

const GEN_CASES = [
    ['fbm', { type: 'fbm', tiles: 3, octaves: 5, gain: 0.5 }],
    ['domainwarp', { type: 'domainwarp', tiles: 3, warp: 0.9, octaves: 5, gain: 0.5 }],
    ['voronoi', { type: 'voronoi', tiles: 5, jitter: 0.7 }],
    ['marble', { type: 'marble', tiles: 3, frequency: 5, warp: 1.2, angle: 30, octaves: 4, gain: 0.5 }],
    ['bricks', { type: 'bricks', tiles: 6, courses: 8, mortar: 0.12, variation: 0.6, grain: 0.2 }],
    ['reaction', { type: 'reaction', preset: 'coral', steps: 400, disks: 10 }]
];

for (const size of [[64, 64], [50, 37]]) {
    for (const gc of GEN_CASES) {
        const gname = gc[0], gen = gc[1];
        const label = gname + ' ' + size[0] + 'x' + size[1];
        const out = F.generateSource({
            width: size[0], height: size[1], seed: 12345, tiles: 3, generator: gen
        });
        const h = out.height;
        const st = heightStats(h);
        check(label + ': height length', h.length === size[0] * size[1]);
        check(label + ': no NaN/Infinity', st.bad === 0, 'bad=' + st.bad);
        check(label + ': in [0,1]', st.min >= 0 && st.max <= 1,
            'min=' + st.min + ' max=' + st.max);
        check(label + ': variance > 0.05', st.variance > 0.05,
            'var=' + st.variance.toFixed(4));
    }
}
