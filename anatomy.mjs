import * as T from "three";
import fs from "node:fs";
import zlib from "node:zlib";
import sharp from "sharp";

const dest = process.env.RENDER_DIR || "public/anatomy";
fs.mkdirSync(dest, { recursive: true });
const verts = [],
  indices = [];
for (const side of ["L", "R"]) {
  const xml = fs.readFileSync(side + ".gii", "utf8");
  const [pos, faces] = Array.from(xml.matchAll(/<Data>(.*?)<\/Data>/gs), (m) =>
    zlib.unzipSync(Buffer.from(m[1], "base64")),
  );
  const base = verts.length / 3;
  for (const x of new Float32Array(pos.buffer, pos.byteOffset, pos.length / 4))
    verts.push(x);
  for (const i of new Int32Array(
    faces.buffer,
    faces.byteOffset,
    faces.length / 4,
  ))
    indices.push(i + base);
}

// Convert labelled voxel boundaries to closed triangle meshes. Vertices are
// shared along each surface so smoothing follows the topology of that part.
const pieces = [];
const materials = [];
function addPart(name, begin, material, sign = 0) {
  const end = verts.length / 3;
  pieces.push({ name, begin, end, material, sign });
  for (let i = begin; i < end; i++) materials.push(material);
}
addPart("Cortex", 0, 0);
pieces[0].end = 163842;
pieces[0].sign = -1;
pieces.push({ ...pieces[0], begin: 163842, end: 327684, sign: 1 });
const atlasRaw = zlib.gunzipSync(fs.readFileSync("atlas.gz"));
const atlas = new Int16Array(
  atlasRaw.buffer,
  atlasRaw.byteOffset + 352,
  97 * 115 * 97,
);
const tumor = zlib.gunzipSync(fs.readFileSync("label206.nii.gz")).subarray(352);
function mesh(name, labels, material, sign = 0) {
  const lesion = material === 8;
  const vox = lesion ? tumor : atlas;
  const X = lesion ? 240 : 97,
    Y = lesion ? 240 : 115,
    step = lesion ? 1 : 2;
  const origin = lesion ? [-120, -112, -79] : [-96.5, -132.5, -78.5];
  const start = verts.length / 3;
  const cells = new Uint8Array(vox.length);
  const allowed = new Set(labels);
  for (let i = 0; i < vox.length; i++) if (allowed.has(vox[i])) cells[i] = 1;

  if (lesion) {
    // Suppress isolated voxels and keep the largest connected core for display.
    const old = cells.slice(),
      directions = [1, -1, X, -X, X * Y, -X * Y];
    for (let i = 0; i < cells.length; i++)
      if (old[i]) {
        let count = 0;
        for (let j = -1; j <= 1; j++)
          for (let k = -1; k <= 1; k++)
            for (let l = -1; l <= 1; l++)
              count += old[i + j + k * X + l * X * Y];
        cells[i] = count >= 14 ? 1 : 0;
      }
    let keep = [];
    for (let i = 0; i < cells.length; i++)
      if (cells[i]) {
        const q = [i];
        cells[i] = 0;
        for (let k = 0; k < q.length; k++)
          for (const d of directions)
            if (cells[q[k] + d]) {
              cells[q[k] + d] = 0;
              q.push(q[k] + d);
            }
        if (q.length > keep.length) keep = q;
      }
    for (const i of keep) cells[i] = 1;
  }
  const corners = new Map();
  const dirs = [1, X, X * Y];
  const offsets = [1, 512, 512 * 512];
  function point(id) {
    if (corners.has(id)) return corners.get(id);
    const i = verts.length / 3;
    corners.set(id, i);
    for (let d = 0; d < 3; d++)
      verts.push(origin[d] + step * (((id / offsets[d]) & 511) - 0.5));
    return i;
  }
  for (let i = 0; i < vox.length; i++)
    if (cells[i]) {
      const x = i % X,
        y = Math.floor(i / X) % Y,
        z = Math.floor(i / (X * Y));
      const root = x + y * 512 + z * 512 * 512;
      for (let d = 0; d < 3; d++)
        for (const s of [-1, 1]) {
          if (cells[i + dirs[d] * s]) continue;
          const key = root + (s > 0 ? offsets[d] : 0);
          const u = offsets[(d + (s > 0 ? 1 : 2)) % 3],
            v = offsets[(d + (s > 0 ? 2 : 1)) % 3];
          const a = point(key),
            b = point(key + u),
            c = point(key + u + v),
            e = point(key + v);
          indices.push(a, b, c, a, c, e);
        }
    }
  addPart(name, start, material, sign);
}
mesh("Cerebellum", [6, 7, 45, 46, 630, 631, 632], 1);
mesh("Brainstem", [16], 2);
mesh("Third ventricle", [14], 11);
mesh("Fourth ventricle", [15], 12);
for (const s of [-1, 1]) {
  const r = s === 1;
  mesh("Lateral ventricle", r ? [43, 44] : [4, 5], 3, s);
  mesh("Thalamus", [r ? 49 : 10], 4, s);
  mesh("Putamen", [r ? 51 : 12], 5, s);
  mesh("Caudate", [r ? 50 : 11], 9, s);
  mesh("Pallidum", [r ? 52 : 13], 10, s);
  mesh("Accumbens", [r ? 58 : 26], 13, s);
  mesh("Ventral diencephalon", [r ? 60 : 28], 14, s);
  mesh("Hippocampus", [r ? 53 : 17], 6, s);
  mesh("Amygdala", [r ? 54 : 18], 7, s);
}
mesh("Tumour core", [2, 3], 8, 1);
const smoothEnd = verts.length / 3;

// Illustrative tapered vessels and bundles. Weld the rings to keep the
// highlights continuous as the camera travels around their undersides.
function strand(points, radius, tip) {
  const path = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)));
  const steps = points.length * 6,
    sides = 8;
  const basis = path.computeFrenetFrames(steps, false);
  for (let i = 0; i <= steps; i++) {
    const center = path.getPointAt(i / steps);
    const r = radius + (tip - radius) * (i / steps) ** 2;
    const start = verts.length / 3;
    for (let j = 0; j < sides; j++) {
      const a = (2 * Math.PI * j) / sides;
      verts.push(
        ...center
          .clone()
          .addScaledVector(basis.normals[i], r * Math.cos(a))
          .addScaledVector(basis.binormals[i], r * Math.sin(a))
          .toArray(),
      );
      const u = start + j,
        v = start + ((j + 1) % sides);
      if (i) indices.push(u - sides, v - sides, u, u, v - sides, v);
    }
  }
}
const vascularStart = verts.length / 3;
strand(
  [
    [0, -23, -41],
    [-1, -21, -32],
    [1, -20, -23],
    [0, -14, -12],
  ],
  1.85,
  1.5,
);
for (const s of [-1, 1]) {
  const branch = (points, r, t) =>
    strand(
      points.map(([x, y, z]) => [s * x, y, z]),
      r,
      t,
    );
  branch(
    [
      [0, -14, -12],
      [7, -11, -10],
      [13, -4, -12],
      [12, 2, -10],
      [5, 8, -8],
      [0, 9, -8],
    ],
    1.35,
    0.85,
  );
  branch(
    [
      [13, -4, -12],
      [20, -2, -11],
      [29, -6, -7],
      [38, -10, -6],
      [47, -8, -2],
      [57, -16, 6],
      [64, -23, 9],
    ],
    1.6,
    0.15,
  );
  branch(
    [
      [29, -6, -7],
      [35, -12, -12],
      [43, -18, -13],
      [54, -22, -10],
    ],
    0.88,
    0.08,
  );
  branch(
    [
      [38, -10, -6],
      [45, -15, -5],
      [49, -24, -1],
      [58, -30, 3],
    ],
    0.75,
    0.1,
  );
  branch(
    [
      [47, -8, -2],
      [53, -6, -3],
      [63, -9, 0],
      [69, -12, 5],
    ],
    0.68,
    0.08,
  );
  branch(
    [
      [7, -11, -10],
      [12, -20, -9],
      [22, -28, -8],
      [26, -39, -2],
      [34, -44, 1],
    ],
    1.12,
    0.14,
  );
  branch(
    [
      [12, -20, -9],
      [17, -27, -6],
      [18, -33, 0],
      [25, -44, 6],
    ],
    0.64,
    0.08,
  );
  branch(
    [
      [13, -4, -12],
      [11, -4, -18],
      [14, -8, -24],
      [15, -7, -37],
    ],
    1.55,
    1.05,
  );
  branch(
    [
      [1, -20, -23],
      [7, -24, -24],
      [14, -26, -21],
      [23, -33, -22],
    ],
    0.76,
    0.07,
  );
}
addPart("Vessels", vascularStart, 15);
for (const s of [-1, 1]) {
  const start = verts.length / 3;
  for (let j = 0; j < 29; j++) {
    const u = j / 28,
      y = -49 + 72 * u;
    const z = 33 - 16 * (2 * u - 1) ** 2 + 0.5 * Math.sin(j * 1.2);
    strand(
      [
        [-s * 0.4, y, z],
        [s * 9, y, z + 2],
        [s * 17, y, z + 7 + Math.sin(j) * 0.5],
        [s * 29, y * 1.15, z + 13 + 2 * Math.sin(j)],
        [s * (53 + 4 * Math.sin(j)), y * 1.29, z + 19 + 6 * Math.sin(j * 2)],
      ],
      1.48,
      0.34,
    );
  }
  addPart("Fibre fan", start, 16, s);
}

const N = verts.length / 3,
  adj = Array.from({ length: N }, () => []);
for (let i = 0; i < indices.length; i += 3)
  for (let j = 0; j < 3; j++)
    adj[indices[i + j]].push(indices[i + ((j + 1) % 3)]);
function smooth(v, k, start = 0) {
  const tmp = v.slice();
  for (let i = start; i < smoothEnd; i++)
    for (let d = 0; d < 3; d++) {
      let sum = 0;
      for (const j of adj[i]) sum += tmp[3 * j + d];
      v[i * 3 + d] += k * (sum / adj[i].length - v[i * 3 + d]);
    }
}
smooth(verts, 0.21);
for (let i = 0; i < 9; i++) smooth(verts, 0.5, 327684);
const g = new T.BufferGeometry();
g.setAttribute("position", new T.Float32BufferAttribute(verts, 3));
g.setIndex(indices);

g.computeVertexNormals();
const P = g.attributes.position.array,
  norm = g.attributes.normal.array;
const F = new Float32Array(N * 3),
  M = new Float32Array(N * 3),
  ao = new Float32Array(N),
  total = new Float32Array(N);
function rotate(rx, rz, roll) {
  const m = new T.Matrix4()
    .makeRotationFromEuler(new T.Euler(rx, 0, rz))
    .premultiply(new T.Matrix4().makeRotationZ(roll)).elements;
  for (let i = 0; i < N; i++)
    for (let d = 0; d < 3; d++) {
      const k = 3 * i;
      F[k + d] = m[d] * P[k] + m[4 + d] * P[k + 1] + m[8 + d] * P[k + 2];
      M[k + d] =
        m[d] * norm[k] + m[4 + d] * norm[k + 1] + m[8 + d] * norm[k + 2];
    }
}
// Vertex sky visibility from uniformly distributed viewing directions.
const z = new Float32Array(460 * 460);
for (let s = 0; s < 64; s++) {
  rotate(Math.acos(1 - (s + 0.5) / 32), 2.39996 * s, 0, 0);
  // Bake visibility separately for structures that move apart.
  for (const { begin, end } of pieces) {
    z.fill(-999);
    for (let i = begin * 3; i < end * 3; i += 3) {
      const p =
        Math.round(F[i] * 2) + 230 + 460 * (Math.round(F[i + 1] * 2) + 230);
      for (let y = -920; y <= 920; y += 460)
        for (let x = -2; x <= 2; x++)
          z[p + y + x] = Math.max(z[p + y + x], F[i + 2]);
    }
    for (let i = begin; i < end; i++) {
      const p =
        Math.round(F[3 * i] * 2) +
        230 +
        460 * (Math.round(F[3 * i + 1] * 2) + 230);
      const w = Math.max(0, M[i * 3 + 2]);
      total[i] += w;
      if (z[p] - F[3 * i + 2] < 2) ao[i] += w;
    }
  }
}
for (let i = 0; i < N; i++) ao[i] /= total[i] || 1;
for (let pass = 0; pass < 2; pass++) {
  const t = ao.slice();
  for (let i = 0; i < N; i++)
    ao[i] =
      0.4 * t[i] + (0.6 * adj[i].reduce((a, j) => a + t[j], 0)) / adj[i].length;
}
const S = 1680,
  D = new Float32Array(S * S),
  out = new Uint8ClampedArray(S * S * 4);

// Stable, object-space texture. Pigmentation and fine vessels are illustrative.
const noiseGrid = new Float32Array(128 ** 3);
let seed = 32983;
for (let i = 0; i < noiseGrid.length; i++)
  noiseGrid[i] = (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
function noise(x, y, z) {
  const i = Math.floor(x),
    j = Math.floor(y),
    k = Math.floor(z);
  const a = i & 127,
    b = (i + 1) & 127,
    c = (j & 127) * 128,
    d = ((j + 1) & 127) * 128,
    e = (k & 127) * 16384,
    f = ((k + 1) & 127) * 16384;
  x -= i;
  y -= j;
  z -= k;
  x = x * x * (3 - 2 * x);
  y = y * y * (3 - 2 * y);
  z = z * z * (3 - 2 * z);
  const g = noiseGrid;
  return (
    ((g[a + c + e] * (1 - x) + g[b + c + e] * x) * (1 - y) +
      (g[a + d + e] * (1 - x) + g[b + d + e] * x) * y) *
      (1 - z) +
    ((g[a + c + f] * (1 - x) + g[b + c + f] * x) * (1 - y) +
      (g[a + d + f] * (1 - x) + g[b + d + f] * x) * y) *
      z
  );
}

const subject = new Uint8Array(S * S);
function raster(group = indices) {
  {
    D.fill(-999);
    out.fill(0);
    subject.fill(0);
    for (let i = 0; i < N * 3; i += 3) {
      F[i] = S / 2 + (F[i] * S) / 228;
      F[i + 1] = S / 2 - (F[i + 1] * S) / 228;
    }
  }
  for (let t = 0; t < group.length; t += 3) {
    const a = 3 * group[t],
      b = 3 * group[t + 1],
      c = 3 * group[t + 2];
    const x = F[a],
      y = F[a + 1],
      bx = F[b] - x,
      by = F[b + 1] - y,
      cx = F[c] - x,
      cy = F[c + 1] - y,
      den = bx * cy - by * cx;
    if (den >= 0) continue;
    const l = Math.max(0, Math.ceil(x + Math.min(0, bx, cx))),
      r = Math.min(S - 1, x + Math.max(0, bx, cx));
    const top = Math.max(0, Math.ceil(y + Math.min(0, by, cy))),
      bottom = Math.min(S - 1, y + Math.max(0, by, cy));
    for (let Y = top; Y <= bottom; Y++)
      for (let X = l; X <= r; X++) {
        const u = ((X - x) * cy - (Y - y) * cx) / den,
          v = ((Y - y) * bx - (X - x) * by) / den,
          w = 1 - u - v;
        if (u < 0 || v < 0 || w < 0) continue;
        const p = X + Y * S,
          Z = F[a + 2] * w + F[b + 2] * u + F[c + 2] * v;
        if (D[p] > Z) continue;
        const oz = P[a + 2] * w + P[b + 2] * u + P[c + 2] * v;

        D[p] = Z;
        const m = materials[a / 3];
        const orig = ao[a / 3] * w + ao[b / 3] * u + ao[c / 3] * v;
        const A =
          m === 0
            ? 0.24 + 0.76 * orig
            : m === 8
              ? 0.67 + 0.33 * orig
              : 0.38 + 0.56 * orig;
        let nx = M[a] * w + M[b] * u + M[c] * v,
          ny = M[a + 1] * w + M[b + 1] * u + M[c + 1] * v,
          nz = M[a + 2] * w + M[b + 2] * u + M[c + 2] * v;
        const length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        nx /= length;
        ny /= length;
        nz /= length;
        const key = Math.max(0, -0.52 * nx + 0.74 * ny + 0.43 * nz);
        const rim = Math.pow(1 - Math.max(0, nz), 3);
        const gloss =
          Math.pow(Math.max(0, -0.33 * nx + 0.44 * ny + 0.835 * nz), 40) +
          0.7 * Math.pow(Math.max(0, 0.88 * nx + 0.17 * ny + 0.44 * nz), 55);

        const ox = P[a] * w + P[b] * u + P[c] * v,
          oy = P[a + 1] * w + P[b + 1] * u + P[c + 1] * v;
        const vein = noise(ox * 0.06, oy * 0.06, oz * 0.06);
        const mid = noise(ox * 0.29, oy * 0.29, oz * 0.29);
        const pores = noise(ox * 1.85, oy * 1.85, oz * 1.85);
        const mottling = noise(ox * 0.65, oy * 0.65, oz * 0.65);
        const v1 = Math.max(
          0,
          1 - Math.abs(vein + 0.104 * mid + 0.024 * mottling) * 50,
        );
        const v2 = Math.max(0, 1 - Math.abs(mid + 0.09 * mottling) * 28);
        const vessels = (v1 * v1 * 0.61 + v2 * 0.32) * (0.67 + mid);
        const lum =
          Math.pow(A, 0.76) * (0.46 + 0.4 * key + 0.13 * nz + 0.065 * ny) +
          (0.08 * Z) / 90;
        const shine =
          A * (gloss * (40 + pores * 82) + rim * 66) +
          pores * 25 +
          mid * 10 +
          mottling * 13;

        const col = palette[m];
        // Shallow transverse folds and warm fissures of the cerebellar surface.
        const folds =
          m === 1
            ? Math.pow(
                0.5 +
                  0.5 *
                    Math.cos(
                      oz * 2.5 +
                        Math.abs(ox) * 0.43 +
                        oy * 0.7 +
                        vein * 6 +
                        mid * 1.35 +
                        Math.sin(ox * 0.2) * 1.5,
                    ),
                2,
              )
            : 0;
        const lesion = m === 8;
        const mottled = lesion ? noise(ox * 0.11, oy * 0.11, oz * 0.11) : 0;
        const rough = lesion ? Math.max(0, mottled + mid * 0.33 + 0.13) : 0;
        const spec = shine + (lesion ? gloss * 39 + pores * 9 : 0) - folds * 39;
        const blood =
          vessels * (m === 0 ? 1.15 : lesion ? 1.4 : m >= 15 ? 0.15 : 0.92);
        out[p * 4] = col[0] + lum * col[3] + spec - blood * 52 + rough * 58;
        out[p * 4 + 1] =
          col[1] + lum * col[4] + spec - blood * 98 + vein * 16 + rough * 116;
        out[p * 4 + 2] =
          col[2] + lum * col[5] + spec - blood * 77 + vein * 12 + rough * 61;
        out[4 * p + 3] = 255;
        subject[p] = m === 8 ? 2 : a / 3 >= 163842 && a / 3 < 327684 ? 1 : 0;
      }
  }
}
async function save(name, w) {
  await sharp(out, { raw: { width: S, height: S, channels: 4 } })
    .resize(w)
    .sharpen({ sigma: 0.62 })
    .webp({ quality: 91, effort: 2 })
    .toFile(dest + "/" + name + ".webp");
}

const ease = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const palette = [
  [61, 22, 32, 210, 183, 147], // cortex
  [52, 15, 23, 194, 145, 119],
  [76, 40, 27, 188, 175, 143],
  [42, 28, 47, 171, 161, 174],
  [89, 35, 26, 187, 143, 106],
  [81, 22, 27, 190, 136, 129],
  [94, 35, 19, 190, 140, 99],
  [83, 32, 22, 201, 155, 86],
  [57, 6, 16, 169, 56, 54],
  [72, 21, 31, 184, 114, 107],
  [88, 45, 23, 188, 163, 109],
  [40, 23, 50, 161, 141, 172],
  [52, 30, 58, 156, 143, 181],
  [75, 24, 17, 175, 116, 78],
  [71, 33, 25, 179, 139, 112],
  [73, 4, 10, 176, 48, 46],
  [90, 56, 39, 185, 177, 145],
];
const lerp = (a, b, t) => a + (b - a) * t;
const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
const projection = {};
const anchors = new Set([
  "Cortex-1",
  "Cortex1",
  "Cerebellum0",
  "Brainstem0",
  "Putamen1",
  "Hippocampus-1",
  "Lateral ventricle-1",
  "Thalamus1",
  "Amygdala-1",
  "Vessels0",
  "Tumour core1",
]);

function pose(p, matrices) {
  const t = (a, b) => ease((p - a) / (b - a));
  const open = t(0.77, 2.8),
    spread = t(1.48, 3.6),
    detail = t(3.3, 4.22);
  const aim = t(4.04, 5.42),
    lift = t(4.1, 6.78),
    isolate = t(5.94, 6.92);
  const yaw =
    1.54 -
    1.53 * t(0, 1.48) -
    0.12 * t(1.51, 3.1) +
    0.3 * t(3.1, 4.94) -
    0.5 * t(4.94, 6.9);
  const pitch =
    -1.39 +
    0.51 * t(0, 1) -
    0.48 * t(1, 2.75) +
    0.28 * t(2.75, 4.2) -
    0.26 * t(4.2, 6);
  const view = new T.Matrix4().makeRotationFromEuler(
    new T.Euler(pitch, 0, yaw),
  );
  view.premultiply(new T.Matrix4().makeRotationZ(0.145 * (1 - t(0, 1.42))));

  const target = V(0, -19, 2 + 8 * open);
  const width =
    229 -
    18 * t(0, 0.89) +
    150 * t(0.9, 2.94) -
    17 * detail -
    121 * aim -
    115 * t(5, 6.14) -
    24 * t(6.15, 7);
  function hemisphere(s) {
    const pivot = V(s * 32, -18, 12);
    const rot = new T.Matrix4().makeRotationFromEuler(
      new T.Euler(
        -0.12 * open,
        s * 0.25 * open,
        s * (0.56 * open + 0.55 * aim),
      ),
    );
    const offset = V(s * (49 * open + 14 * spread), 0, 54 * open + 15 * spread);
    return new T.Matrix4()
      .makeTranslation(...pivot.clone().add(offset).toArray())
      .multiply(rot)
      .multiply(new T.Matrix4().makeTranslation(...pivot.negate().toArray()));
  }
  const focus = V(29, 13, -9);
  const tumourMove = V(-32 * lift, -40 * lift, 3 * lift);
  const tumorCenter = focus.clone().applyMatrix4(hemisphere(1)).add(tumourMove);
  target.lerp(tumorCenter, aim);
  target.x -= aim * (8 - 7 * isolate);
  target.z -= aim * (4 - 3 * isolate);
  const cam = new T.Matrix4()
    .makeScale(228 / width, 228 / width, 228 / width)
    .multiply(view)
    .multiply(new T.Matrix4().makeTranslation(...target.negate().toArray()));
  const meta = {};
  for (const part of pieces) {
    const { name, sign: s, begin, end, material: m } = part;
    const local = new T.Matrix4();
    if (m === 0) {
      local.copy(hemisphere(s));
      local.premultiply(
        new T.Matrix4().makeTranslation(
          153 * s * isolate,
          8 * isolate,
          55 * isolate,
        ),
      );
    }
    if (m === 8) {
      local.copy(hemisphere(1));
      local.multiply(new T.Matrix4().makeTranslation(...focus.toArray()));
      local.multiply(
        new T.Matrix4().makeRotationFromEuler(
          new T.Euler(-0.35 * isolate, 0.32 * lift, 1.08 * isolate),
        ),
      );
      local.multiply(
        new T.Matrix4().makeTranslation(...focus.clone().negate().toArray()),
      );
      local.premultiply(
        new T.Matrix4().makeTranslation(...tumourMove.toArray()),
      );
    }
    if (m > 0 && m !== 8) {
      const h = spread,
        off = [
          [],
          [-55, -16, -56],
          [59, 5, -69],
          [s * 12, -12, 38],
          [s * 4, 0, 0],
          [s * 22, 2, 4],
          [s * 33, -12, -9],
          [s * 31, -14, -24],
          [],
          [s * 27, -12, 24],
          [s * 20, -8, -9],
          [0, -6, 9],
          [13, 5, -44],
          [s * 38, -9, -11],
          [s * 10, -8, -13],
          [0, -16, -35],
          [0, -9, 56],
        ][m];
      local.makeTranslation(
        off[0] * h - 105 * aim,
        off[1] * h,
        off[2] * h - 65 * aim,
      );
      // Keep the tips inside the folded cortex until the halves open.
      if (m === 15 || m === 16) {
        const size = lerp(0.48, 1, t(1.14, 2));
        local.scale(V(size, size, size));
      }
    }
    const transform = cam.clone().multiply(local),
      a = transform.elements;
    if (matrices) {
      matrices.push(...a);
      continue;
    }
    const box = new T.Box3();
    const temp = V();
    for (let i = begin; i < end; i++) {
      const k = i * 3;
      for (let d = 0; d < 3; d++) {
        F[k + d] =
          a[d] * P[k] + a[4 + d] * P[k + 1] + a[8 + d] * P[k + 2] + a[12 + d];
        M[k + d] =
          a[d] * norm[k] + a[4 + d] * norm[k + 1] + a[8 + d] * norm[k + 2];
      }
      box.expandByPoint(temp.set(F[k], F[k + 1], F[k + 2]));
    }
    if (!anchors.has(name + s)) continue;
    const c = box.getCenter(V());
    meta[name + s] = [
      +(50 + c.x / 2.28).toFixed(2),
      +(50 - c.y / 2.28).toFixed(2),
    ];
  }
  return meta;
}
const frames = 336;
if (process.argv.includes("--interactive")) {
  // Reuse the exact camera path and lighting bake from the offline sequence.
  const { MeshoptSimplifier } = await import(
    "three/examples/jsm/libs/meshopt_simplifier.module.js"
  );
  await MeshoptSimplifier.ready;
  const matrices = [];
  for (let i = 0; i <= frames; i++) pose(i / 48, matrices);
  const vertices = Buffer.alloc(N * 10);
  const triangles = [];
  const draws = [];
  let cursor = 0,
    count = 0;
  for (const { begin, end, material, sign, name } of pieces) {
    const first = cursor;
    while (cursor < indices.length && indices[cursor] < end) cursor++;
    let faces = Uint32Array.from(
      indices.slice(first, cursor),
      (i) => i - begin,
    );
    if (material === 0) {
      [faces] = MeshoptSimplifier.simplify(
        faces,
        P.subarray(begin * 3, end * 3),
        3,
        Math.floor((faces.length * 0.35) / 3) * 3,
        0.01,
      );
    }
    draws.push({
      key: name + sign,
      firstVertex: count,
      material,
      sign,
      start: triangles.length,
      length: faces.length,
    });
    const remap = new Int32Array(end - begin).fill(-1);
    for (const index of faces) {
      if (remap[index] < 0) {
        const i = begin + index,
          offset = count * 10;
        for (let d = 0; d < 3; d++) {
          vertices.writeInt16LE(Math.round(P[3 * i + d] * 256), offset + d * 2);
          vertices.writeInt8(Math.round(norm[3 * i + d] * 127), offset + 6 + d);
        }
        vertices[offset + 9] = Math.round(255 * ao[i]);
        remap[index] = count++;
      }
      triangles.push(remap[index]);
    }
  }
  const header = Buffer.from(JSON.stringify({ draws, palette, count }));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(header.length);
  const binary = Buffer.concat([
    size,
    header,
    Buffer.alloc(-header.length & 3),
    Buffer.from(new Float32Array(matrices).buffer),
    vertices.subarray(0, count * 10),
    Buffer.alloc((-count * 10) & 3),
    Buffer.from(new Uint32Array(triangles).buffer),
  ]);
  fs.writeFileSync("public/brain.bin", zlib.gzipSync(binary));
  console.log(count, "vertices", triangles.length / 3, "triangles");
  process.exit(0);
}
const samples = process.argv.includes("--sample");
const sweep = process.argv.includes("--sweep");
for (let f = 0; f <= frames; f++) {
  if (samples && f % 48 !== 0 && !sweep) continue;
  if (sweep && f % 12 !== 0) continue;
  const p = f / 48;
  projection[f] = pose(p);
  raster();
  // Fade peripheral anatomy at the frame boundary while the lens
  // moves from the whole model to the lesion. Leave the subject sharp.
  if (p > 4) {
    const enter = ease((p - 4) / 0.48),
      focus = ease((p - 4.74) / 1.44);
    for (let n = 0; n < subject.length; n++) {
      const m = subject[n];
      if (m === 2 || out[4 * n + 3] === 0) continue;
      const x = n % S,
        y = Math.floor(n / S);
      const vignette = ease(Math.min(x, y, S - x, S - y) / (0.22 * S));
      out[4 * n + 3] *=
        lerp(1, vignette, enter) *
        (m === 1 ? 1 - 0.68 * focus : 1 - ease((p - 4.12) / 0.82));
    }
  }
  await save("a" + f, 1440);
  if (f % 12 === 0) console.log(f);
}
fs.writeFileSync(
  samples || sweep
    ? "preview-positions.json"
    : process.env.RENDER_DIR
      ? dest + "/positions.json"
      : "src/positions.json",
  JSON.stringify(projection),
);
