import { Matrix4, Quaternion, Vector3 } from "three";
import fragment from "./tissue.frag?raw";

const vertex = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 direction;
layout(location=2) in float sky;
uniform mat4 transform;
out vec3 pos, normal, eye;
out float ao;
void main(){
  pos=position/256.;
  eye=(transform*vec4(pos,1.)).xyz;
  normal=mat3(transform)*direction;
  ao=sky;
  gl_Position=vec4(eye.xy/114.,-eye.z/1024.,1.);
}`;

type Draw = {
  key: string;
  firstVertex: number;
  material: number;
  sign: number;
  start: number;
  length: number;
};
type Header = { draws: Draw[]; palette: number[][]; count: number };
export type Pin = {
  key: string;
  frame: number;
  x: number;
  y: number;
  projected: Vector3;
};

export async function prepare(
  canvas: HTMLCanvasElement,
  signal: AbortSignal,
  pins: Pin[],
) {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: true,
    powerPreference: "high-performance",
  });
  if (!gl) throw new Error("WebGL 2 unavailable");
  const response = await fetch("/brain.bin", { signal });
  if (!response.ok || !response.body) throw new Error("Missing anatomy");
  const data = await new Response(
    response.body.pipeThrough(new DecompressionStream("gzip")),
  ).arrayBuffer();
  signal.throwIfAborted();
  const size = new DataView(data).getUint32(0, true);
  const { draws, palette, count }: Header = JSON.parse(
    new TextDecoder().decode(new Uint8Array(data, 4, size)),
  );
  const matrices = new Float32Array(
    data,
    (size + 7) & ~3,
    337 * draws.length * 16,
  );
  const offset = matrices.byteOffset + matrices.byteLength;
  // Pick a surface vertex once at each chapter's authored camera angle.
  // Keep that vertex fixed in model space through every subsequent rotation.
  const vertices = new Int16Array(data, offset, count * 5);
  const pinsByPart = draws.map(({ key, firstVertex }, j) => {
    const end = draws[j + 1]?.firstVertex ?? count;
    return pins
      .filter((pin) => pin.key === key)
      .map((pin) => {
        const pose = new Matrix4().fromArray(
          matrices,
          16 * (pin.frame * draws.length + j),
        );
        const local = new Vector3(),
          candidate = new Vector3(),
          view = new Vector3();
        let best = Infinity;
        for (let i = firstVertex; i < end; i++) {
          candidate.fromArray(vertices, i * 5).multiplyScalar(1 / 256);
          view.copy(candidate).applyMatrix4(pose);
          const distance =
            (view.x / 2.28 + 50 - pin.x) ** 2 +
            (50 - view.y / 2.28 - pin.y) ** 2;
          const score = distance - view.z * 0.024;
          if (score < best) {
            best = score;
            local.copy(candidate);
          }
        }
        return { local, projected: pin.projected };
      });
  });
  const program = gl.createProgram()!;
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw new Error(gl.getProgramInfoLog(program) ?? "Shader error");
  gl.useProgram(program);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const transform = uniform("transform"),
    material = uniform("m"),
    base = uniform("base"),
    light = uniform("light"),
    fade = uniform("fade"),
    edge = uniform("edge");
  const vbo = gl.createBuffer(),
    ibo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Uint8Array(data, offset, count * 10),
    gl.STATIC_DRAW,
  );
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
  gl.bufferData(
    gl.ELEMENT_ARRAY_BUFFER,
    new Uint32Array(data, (offset + count * 10 + 3) & ~3),
    gl.STATIC_DRAW,
  );
  for (let j = 0; j < 3; j++) gl.enableVertexAttribArray(j);
  gl.vertexAttribPointer(0, 3, gl.SHORT, false, 10, 0);
  gl.vertexAttribPointer(1, 3, gl.BYTE, true, 10, 6);
  gl.vertexAttribPointer(2, 1, gl.UNSIGNED_BYTE, true, 10, 9);
  // Identical object-space texture seed to the rendered frames.
  const grid = new Uint8Array(128 ** 3);
  let seed = 32983;
  for (let i = 0; i < grid.length; i++)
    grid[i] = Math.round(
      (255 * (seed = (seed * 16807) % 2147483647)) / 2147483647,
    );
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D, tex);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texImage3D(
    gl.TEXTURE_3D,
    0,
    gl.R8,
    128,
    128,
    128,
    0,
    gl.RED,
    gl.UNSIGNED_BYTE,
    grid,
  );
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
  const camera = new Matrix4(),
    matrix = new Matrix4();
  signal.addEventListener(
    "abort",
    () => {
      gl.deleteBuffer(vbo);
      gl.deleteBuffer(ibo);
      gl.deleteTexture(tex);
      gl.deleteProgram(program);
    },
    { once: true },
  );
  return (frame: number, rotation: Quaternion) => {
    const length = Math.min(
      1440,
      Math.ceil(
        canvas.parentElement!.clientWidth * Math.max(1.5, devicePixelRatio),
      ),
    );
    if (canvas.width !== length) canvas.width = canvas.height = length;
    gl.viewport(0, 0, length, length);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const i = Math.floor(frame),
      fraction = frame - i,
      step = draws.length * 16;
    const ramp = (start: number, duration: number) => {
      const t = Math.min(1, Math.max(0, (frame / 48 - start) / duration));
      return t * t * (3 - 2 * t);
    };
    camera.makeRotationFromQuaternion(rotation);
    for (let j = 0; j < draws.length; j++) {
      const { material: m, sign, start, length } = draws[j];
      const opacity =
        m === 8
          ? 1
          : m === 0 && sign === 1
            ? (1 - 0.68 * ramp(4.74, 1.44)) * (1 - ramp(6, 0.75))
            : 1 - ramp(4.12, 0.82);
      if (opacity === 0) continue;
      const index = i * step + 16 * j;
      matrix.fromArray(matrices, index);
      if (fraction)
        for (let k = 0; k < 16; k++)
          matrix.elements[k] +=
            fraction * (matrices[index + step + k] - matrix.elements[k]);
      matrix.premultiply(camera);
      for (const { local, projected } of pinsByPart[j]) {
        projected.copy(local).applyMatrix4(matrix);
        projected.set(
          50 + projected.x / 2.28,
          50 - projected.y / 2.28,
          projected.z,
        );
      }
      gl.uniformMatrix4fv(transform, false, matrix.elements);
      gl.uniform1i(material, m);
      gl.uniform1f(fade, opacity);
      gl.uniform1f(edge, m === 8 ? 0 : ramp(4, 0.48));
      const c = palette[m];
      gl.uniform3f(base, c[0], c[1], c[2]);
      gl.uniform3f(light, c[3], c[4], c[5]);
      gl.drawElements(gl.TRIANGLES, length, gl.UNSIGNED_INT, start * 4);
    }
  };
}
