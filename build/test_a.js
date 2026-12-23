/*
 * FractDith engine test suite — run with: node test_engine.js
 * Every assertion must pass; exits non-zero on any failure.
 */
'use strict';

const F = require('./engine.js');

let passed = 0;
let failed = 0;

function check(name, cond, detail) {
    if (cond) {
        passed++;
    } else {
        failed++;
        console.log('FAIL: ' + name + (detail ? ' — ' + detail : ''));
    }
}

function approx(a, b, eps) {
    return Math.abs(a - b) < eps;
}

/* ---------------------------------------------------------------- *
 * 1. Oklab round-trip: max channel error < 1e-4
 * ---------------------------------------------------------------- */
{
    let maxErr = 0;
    const probe = [
        [0, 0, 0], [1, 1, 1], [0.5, 0.5, 0.5], [0.2, 0.6, 0.9],
        [0.9, 0.1, 0.3], [0.04045, 0.5, 1.0], [1.0, 0.0, 0.0],
        [0.0, 1.0, 0.0], [0.0, 0.0, 1.0], [0.12, 0.45, 0.78],
        [0.7, 0.2, 0.05], [0.33, 0.33, 0.33], [0.001, 0.999, 0.5]
    ];
    for (let i = 0; i <= 16; i++) {
        for (let j = 0; j <= 16; j++) {
            for (let k = 0; k <= 4; k++) {
                probe.push([i / 16, j / 16, k / 4]);
            }
        }
    }
    for (const c of probe) {
        const ok = F.linearRgbToOklab(c[0], c[1], c[2]);
        const back = F.oklabToLinearRgb(ok[0], ok[1], ok[2]);
        for (let i = 0; i < 3; i++) {
            const e = Math.abs(back[i] - c[i]);
            if (e > maxErr) maxErr = e;
        }
    }
    check('Oklab round-trip max channel error < 1e-4', maxErr < 1e-4, 'maxErr=' + maxErr);
}

/* sRGB <-> linear sanity */
{
    check('srgbToLinear threshold branch', approx(F.srgbToLinear(0.04045), 0.04045 / 12.92, 1e-12));
    check('linearToSrgb identity at 0 and 1',
        F.linearToSrgb(0) === 0 && approx(F.linearToSrgb(1), 1, 1e-12),
        'got ' + F.linearToSrgb(1));
    check('srgbToLinear(1) ~ 1', approx(F.srgbToLinear(1), 1, 1e-12));
    check('wrap negative', F.wrap(-1, 7) === 6);
    check('wrap positive', F.wrap(8, 7) === 1);
}

/* ---------------------------------------------------------------- *
 * 2. Curve orders visit every pixel exactly once
 * ---------------------------------------------------------------- */
function checkCurve(name, order, width, height) {
    if (!order || order.length !== width * height) {
        check(name + ' length', false, 'len=' + (order ? order.length : 'null'));
        return;
    }
    const seen = new Uint8Array(width * height);
    let dup = 0, oob = 0;
    for (let i = 0; i < order.length; i++) {
        const p = order[i];
        if (p < 0 || p >= seen.length) { oob++; continue; }
        if (seen[p]) dup++;
        seen[p] = 1;
    }
    let missing = 0;
    for (let p = 0; p < seen.length; p++) if (!seen[p]) missing++;
    check(name + ' covers every pixel exactly once', dup === 0 && oob === 0 && missing === 0,
        'dup=' + dup + ' oob=' + oob + ' missing=' + missing);
    /* locality: consecutive visits should mostly be adjacent (space-filling).
       Degenerate curves with < 2 pixels have no steps to measure. */
    if (order.length >= 2) {
        let adj = 0;
        for (let i = 1; i < order.length; i++) {
            const a = order[i - 1], b = order[i];
            const ax = a % width, ay = (a / width) | 0;
            const bx = b % width, by = (b / width) | 0;
            const d = Math.abs(ax - bx) + Math.abs(ay - by);
            if (d === 1) adj++;
        }
        const frac = adj / (order.length - 1);
        check(name + ' spatial locality (adjacent steps >= 50%)', frac >= 0.5, 'frac=' + frac.toFixed(3));
    }
}

checkCurve('gilbert2d(64,64)', F.gilbert2d(64, 64), 64, 64);
checkCurve('gilbert2d(50,37)', F.gilbert2d(50, 37), 50, 37);
checkCurve('hilbert2d(64)', F.hilbert2d(64, 64), 64, 64);
checkCurve('hilbert2d(128)', F.hilbert2d(128, 128), 128, 128);
checkCurve('gilbert2d(1,1)', F.gilbert2d(1, 1), 1, 1);
checkCurve('gilbert2d(7,13)', F.gilbert2d(7, 13), 7, 13);
checkCurve('gilbert2d(16,1)', F.gilbert2d(16, 1), 16, 1);
checkCurve('gilbert2d(1,16)', F.gilbert2d(1, 16), 1, 16);
checkCurve('morton2d(64,64)', F.morton2d(64, 64), 64, 64);
checkCurve('morton2d(50,37)', F.morton2d(50, 37), 50, 37);

/* hilbert delegates to gilbert for non-power-of-two */
{
    const a = F.hilbert2d(50, 37);
    const b = F.gilbert2d(50, 37);
    check('hilbert2d delegates to gilbert2d for non-pow2', a.length === b.length && a.every((v, i) => v === b[i]));
}

/* ---------------------------------------------------------------- *
 * 3. Riemersma weights: weight[0] === 1.0, weight[q-1] ~ 1/r
 * ---------------------------------------------------------------- */
{
    for (const r of [2, 4, 8, 16, 32, 64]) {
        for (const q of [8, 12, 16, 24, 32]) {
            const w = F.riemerWeights(r, q);
            check('riemerWeights(' + r + ',' + q + ') weight[0] === 1.0', w[0] === 1.0, 'w0=' + w[0]);
            check('riemerWeights(' + r + ',' + q + ') weight[q-1] ~ 1/r',
                Math.abs(w[q - 1] - 1 / r) < 1e-6, 'w[q-1]=' + w[q - 1]);
            let mono = true;
            for (let i = 1; i < q; i++) if (w[i] >= w[i - 1]) mono = false;
            check('riemerWeights(' + r + ',' + q + ') strictly decreasing', mono);
        }
    }
}
