# FORMULAS.md
Verified reference math for FractDith (HTML5 Canvas & Rust port).

---

## 1. sRGB <-> Linear RGB & Oklab Color Conversions
Source: IEC 61966-2-1 & https://bottosson.github.io/posts/oklab/

### sRGB <-> Linear RGB (channels in [0.0, 1.0])
```js
function srgbToLinear(c) {
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function linearToSrgb(c) {
    c = Math.max(0, Math.min(1, c));
    return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}
```

### linear_srgb_to_oklab
```js
const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
const l_ = Math.cbrt(l), m_ = Math.cbrt(m), s_ = Math.cbrt(s);
const L = 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_;
const a = 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_;
const b_ = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_;
```

### oklab_to_linear_srgb
```js
const l_ = L + 0.3963377774 * a + 0.2158037573 * b_;
const m_ = L - 0.1055613458 * a - 0.0638541728 * b_;
const s_ = L - 0.0894841775 * a - 1.2914855480 * b_;
const l = l_ * l_ * l_, m = m_ * m_ * m_, s = s_ * s_ * s_;
const r = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
const b = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
```

---

## 2. Riemersma Dither (Hilbert / Morton Curve)
Source: https://www.compuphase.com/riemer.htm

### Exponential Decay Weights
```js
// r = ratio of newest to oldest weight (e.g. 16), q = queue length (8..32, default 16)
// weight[0] = 1.0 (newest), weight[q - 1] = 1 / r (oldest)
const decay = Math.pow(1 / r, 1 / (q - 1));
for (let i = 0; i < q; i++) {
    weight[i] = Math.pow(decay, i);
}
```

### Error Diffusion Rule (along curve pixel order)
1. Maintain FIFO queue of last `q` Oklab errors (initialized to 0).
2. `acc = sum(error[i] * weight[i])` for `i = 0 .. q-1` (do NOT divide by sum of weights).
3. `target = sourceOklab + acc`; pick nearest palette color `quantized` by `oklabDistSq`.
4. `newError = sourceOklab - quantized` (using original `sourceOklab`, NOT `target`).
5. Push `newError` to index 0 (newest) and drop oldest entry `q - 1`.

---

## 3. Gray-Scott Reaction-Diffusion
Source: https://www.karlsims.com/rd.html

### Update Equations (per step, clamped to [0, 1])
```js
const abb = a * b * b;
const nextA = clamp01(a + (D_A * lapA - abb + f * (1.0 - a)) * dt);
const nextB = clamp01(b + (D_B * lapB + abb - (k + f) * b) * dt);
```

### Wrapping 3x3 Laplacian Kernel
```
[ +0.05  +0.20  +0.05 ]
[ +0.20  -1.00  +0.20 ]
[ +0.05  +0.20  +0.05 ]
```

### Defaults, Seeding & Presets
- Defaults: `D_A = 1.0`, `D_B = 0.5`, `f = 0.055`, `k = 0.062`, `dt = 1.0`
- Initial state: `A = 1.0`, `B = 0.0` everywhere, then seed 6-12 small random squares/disks with `B = 1.0` (and `A = 0.5`) so the reaction starts.
- Presets:
  - Coral:   `f = 0.0545, k = 0.0620`
  - Mitosis: `f = 0.0367, k = 0.0649`
  - Spots:   `f = 0.0300, k = 0.0620`
  - Maze:    `f = 0.0290, k = 0.0570`
  - Worms:   `f = 0.0780, k = 0.0610`

---

## 4. Seamless Fractal Brownian Motion (fBM) & Domain Warping
Source: https://thebookofshaders.com/13/

### Normalized Periodic fBM Loop
```js
let value = 0.0, amp = 0.5, ampSum = 0.0, freq = basePeriod; // integer basePeriod for tiling
for (let i = 0; i < octaves; i++) {
    value += amp * periodicNoise2D(u * freq, v * freq, freq, seed + i * 1013);
    ampSum += amp;
    freq *= 2;       // integer lacunarity = 2 preserves seamless tiling
    amp *= gain;     // default gain = 0.5
}
return value / ampSum;
```

### Domain Warping (Nested fBM)
```js
// Preserves seamless tiling because periodic fBM wraps smoothly on [0, 1)
const qx = fbm(u, v, seed);
const qy = fbm(u + 0.52, v + 0.13, seed + 17);
const rx = fbm(u + warp * qx + 0.17, v + warp * qy + 0.92, seed + 31);
const ry = fbm(u + warp * qx + 0.83, v + warp * qy + 0.28, seed + 53);
const h  = fbm(u + warp * rx, v + warp * ry, seed + 79);
```