import positions from "./positions.json";
import { Quaternion, Vector3 } from "three";
import { prepare } from "./brain";
type Anchor = [
  part: string,
  label: string,
  x: number,
  y: number,
  dx?: number,
  dy?: number,
];
const notes: Anchor[][] = [
  [
    ["Cortex-1", "Cortex", 7, 22, -9, -9],
    ["Cerebellum0", "Cerebellum", 96, 77, 9, 3],
  ],
  [
    ["Cortex-1", "Cortex", 7, 22, -9, -9],
    ["Cerebellum0", "Cerebellum", 96, 77, 9, 3],
  ],
  [
    ["Cortex1", "Hemisphere", 94, 11, 6, -9],
    ["Cerebellum0", "Cerebellum", 6, 78],
  ],
  [
    ["Cerebellum0", "Cerebellum", 2, 71],
    ["Brainstem0", "Brainstem", 94, 82],
    ["Putamen1", "Putamen", 96, 54],
    ["Hippocampus-1", "Hippocampus", 6, 57],
  ],
  [
    ["Lateral ventricle-1", "Ventricle", 8, 53, 1, -1],
    ["Thalamus1", "Thalamus", 94, 55],
    ["Amygdala-1", "Amygdala", 7, 68],
    ["Vessels0", "Vessels", 94, 68, 4, -3.7],
  ],
  [["Tumour core1", "Tumour core", 9, 59, -5, 1]],
  [["Tumour core1", "Tumour core", 92, 28, -7, -2]],
  [["Tumour core1", "Tumour core", 92, 28, -7, -2]],
];
const clamp = (t: number) => Math.max(0, Math.min(1, t));
function ease(t: number) {
  t = clamp(t);
  return t * t * (3 - 2 * t);
}

// Stops are measured in viewport heights. The rotation and reveal need
// more travel than the explanatory chapters.
export const stops = [0, 1.25, 2.7, 4.15, 5.6, 7.05, 8.5, 10];
export const duration = stops[stops.length - 1];
function chapter(scroll: number) {
  const i = stops.findIndex((end) => end > scroll);
  return i < 0
    ? stops.length - 1
    : i - 1 + (scroll - stops[i - 1]) / (stops[i] - stops[i - 1]);
}

export function runStory(root: HTMLElement, update: (n: number) => void) {
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const art = root.querySelector("canvas")!;
  const ctx = art.getContext("2d")!;
  const annotations = Array.from(
    root.querySelectorAll<SVGGElement>(".markers g"),
  );
  const slider = root.querySelector<HTMLInputElement>(".depth input")!;
  const positionText = root.querySelector("output")!;
  const pages = Array.from(root.querySelectorAll<HTMLElement>("article"));
  const lastChapter = pages.length - 1;
  const lastFrame = 336;
  const frames = new Map<number, HTMLImageElement>();
  let id = 0,
    time = 0,
    dead = false,
    last = -1,
    wanted = 0;
  const position = () =>
    chapter(
      clamp(scrollY / (document.documentElement.scrollHeight - innerHeight)) *
        duration,
    );
  let p = position();
  const orbit = root.querySelector<HTMLCanvasElement>(".orbit")!;
  const reset = root.querySelector<HTMLButtonElement>(".reset-view")!;
  const controller = new AbortController();
  const { signal } = controller;
  const rotation = new Quaternion(),
    home = new Quaternion(),
    delta = new Quaternion();
  const axis = new Vector3();
  const anchors: Record<string, Record<string, number[]>> = positions;
  const pins = notes.map((items, index) =>
    items.map(([key, , , , dx = 0, dy = 0]) => {
      const frame = index * 48;
      const [x, y] = anchors[frame][key];
      return { key, frame, x: x + dx, y: y + dy, projected: new Vector3() };
    }),
  );
  const startRotation = new Quaternion();
  let elapsed = 0,
    returnTime = 0;
  let render: Awaited<ReturnType<typeof prepare>> | undefined;
  let pointer = -1,
    x = 0,
    y = 0,
    returning = false,
    seek = false;
  function activate() {
    prepare(orbit, signal, pins.flat())
      .then((drawModel) => {
        if (dead) return;
        render = drawModel;
        orbit.tabIndex = 0;
        frames.clear();
        wake();
      })
      .catch((error) => {
        if (!dead) console.warn("Using frame playback", error);
      });
  }
  activate();
  orbit.addEventListener(
    "webglcontextlost",
    (e) => {
      e.preventDefault();
      render = undefined;
      orbit.tabIndex = -1;
      delete root.dataset.live;
      delete root.dataset.rotated;
      rotation.identity();
      last = -1;
      wake();
    },
    { signal },
  );
  orbit.addEventListener("webglcontextrestored", activate, { signal });
  function rotate(dx: number, dy: number) {
    const distance = Math.hypot(dx, dy);
    if (!distance) return;
    returning = false;
    axis.set(dy / distance, dx / distance, 0);
    rotation
      .premultiply(
        delta.setFromAxisAngle(axis, (distance * 5) / orbit.clientWidth),
      )
      .normalize();
    wake();
  }
  function restore() {
    if (returning || rotation.angleTo(home) < 0.00001) return;
    startRotation.copy(rotation);
    elapsed = 0;
    returnTime = 0.32 + (0.32 * rotation.angleTo(home)) / Math.PI;
    returning = true;
    wake();
  }
  function scrollToPose(offset = 0) {
    const i = Math.min(6, Math.floor(p));
    window.scrollTo(
      0,
      ((stops[i] + (p - i) * (stops[i + 1] - stops[i])) *
        (document.documentElement.scrollHeight - innerHeight)) /
        duration +
        offset,
    );
  }
  // A reversal should not need to unwind a long queued wheel gesture.
  window.addEventListener(
    "wheel",
    (e) => {
      if (
        !e.cancelable ||
        e.ctrlKey ||
        e.metaKey ||
        root.querySelector("dialog[open]")
      )
        return;
      const remaining = position() - p;
      if (Math.abs(remaining) > 0.04 && remaining * e.deltaY < 0) {
        e.preventDefault();
        scrollToPose(
          e.deltaY *
            (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1),
        );
      }
    },
    { signal, passive: false },
  );
  reset.addEventListener("click", restore, { signal });
  reset.addEventListener(
    "pointerup",
    (e) => {
      if (e.pointerType === "touch") restore();
    },
    { signal },
  );
  orbit.addEventListener("dblclick", restore, { signal });
  orbit.addEventListener(
    "keydown",
    (e) => {
      const step = (orbit.clientWidth * Math.PI) / 60;
      if (e.key === "Home") restore();
      else if (e.key === "ArrowRight") rotate(step, 0);
      else if (e.key === "ArrowLeft") rotate(-step, 0);
      else if (e.key === "ArrowDown") rotate(0, step);
      else if (e.key === "ArrowUp") rotate(0, -step);
      else return;
      e.preventDefault();
    },
    { signal },
  );
  orbit.addEventListener(
    "pointerdown",
    (e) => {
      if (pointer !== -1 || e.button !== 0) return;
      pointer = e.pointerId;
      orbit.setPointerCapture(pointer);
      x = e.clientX;
      y = e.clientY;
      // Stop queued travel at the pose the user grabbed.
      if (Math.abs(position() - p) > 0.001) scrollToPose();
    },
    { signal },
  );
  orbit.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerId !== pointer) return;
      rotate(e.clientX - x, e.clientY - y);
      x = e.clientX;
      y = e.clientY;
    },
    { signal },
  );
  orbit.addEventListener(
    "lostpointercapture",
    () => {
      pointer = -1;
    },
    { signal },
  );
  slider.addEventListener(
    "input",
    () => {
      restore();
      seek = true;
      wake();
    },
    { signal },
  );
  // Decode only a small window around the playhead, including reverse travel.
  function load(n: number) {
    if (n < 0 || n > lastFrame || frames.has(n)) return;
    const img = new Image();
    frames.set(n, img);
    img.src = "/anatomy/a" + n + ".webp";
    img
      .decode()
      .then(() => {
        if (dead || frames.get(n) !== img) return;
        if (Math.abs(n - wanted) <= 1) wake();
      })
      .catch(() => {
        if (frames.get(n) === img) frames.delete(n);
      });
  }
  function paint(frame: number) {
    const n = Math.floor(frame);
    const dir = n >= wanted && n < lastFrame ? 1 : -1;
    const jump = Math.abs(n - wanted);
    wanted = n;
    for (const f of frames.keys()) {
      if (Math.abs(n - f) <= 7) continue;
      const stale = frames.get(f)!;
      if (!stale.complete) stale.removeAttribute("src");
      frames.delete(f);
    }
    load(n);
    // Avoid queuing dozens of obsolete decodes on large chapter jumps.
    const ahead = jump > 3 ? 0 : jump > 1 ? 2 : 6;
    for (let i = 1; i <= ahead; i++) {
      load(n + dir * i);
      if (i <= 2) load(n - dir * i);
    }
    const best = [...frames.keys()]
      .filter((f) => frames.get(f)!.complete && frames.get(f)!.naturalWidth)
      .sort((a, b) => Math.abs(a - n) - Math.abs(b - n))[0];
    if (best === undefined) return;
    const next = frames.get(n + 1);
    const alpha =
      best === n && next?.complete && next.naturalWidth ? frame - n : 0;
    if (last === best + alpha) return;
    last = best + alpha;
    ctx.globalAlpha = 1 - alpha;
    ctx.clearRect(0, 0, art.width, art.height);
    ctx.drawImage(frames.get(best)!, 0, 0, art.width, art.height);

    if (alpha && next) {
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = alpha;
      ctx.drawImage(next, 0, 0, art.width, art.height);
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
    }
    art.classList.add("ready");
  }
  function draw(now: number) {
    id = 0;
    const dt = time ? Math.min(64, now - time) : 0;
    time = now;
    const goal = position();
    // One chapter per second, independent of wheel burst size or refresh rate.
    const step = dt / 1000;
    p =
      motion.matches || seek || Math.abs(goal - p) <= step
        ? goal
        : p + Math.sign(goal - p) * step;
    seek = false;
    if (returning) {
      elapsed += step;
      rotation.slerpQuaternions(
        startRotation,
        home,
        ease(elapsed / returnTime),
      );
      if (motion.matches || elapsed >= returnTime) {
        rotation.identity();
        returning = false;
      }
    }
    const active = Math.round(p);
    update(active);
    const t = (start: number, end: number) => ease((p - start) / (end - start));

    const frame = p * 48;
    if (render) {
      render(frame, rotation);
      last = frame;
      root.dataset.live = "true";
      root.dataset.rotated = String(rotation.angleTo(home) > 0.001);
    } else paint(frame);
    const shown = Math.max(0, Math.round(last));
    const labelData = anchors[Math.floor(last)];
    const chapterNotes = notes[active];
    const turn = ease(rotation.angleTo(home) / 0.25);
    const reveal = active === 0 || active === lastChapter ? turn : 1;
    // Follow vertical movement while preserving space for each caption.
    const rows = chapterNotes.map(([, , , y], i) => {
      const pin = pins[active][i];
      return render
        ? Math.min(94, Math.max(8, y + 0.68 * (pin.projected.y - pin.y)))
        : y;
    });
    for (const left of [true, false]) {
      const side = chapterNotes
        .map((_, i) => i)
        .filter((i) => chapterNotes[i][2] < 50 === left)
        .sort((a, b) => chapterNotes[a][3] - chapterNotes[b][3]);
      if (side.length === 2) {
        const [a, b] = side;
        if (rows[b] - rows[a] < 8) {
          const middle = Math.max(12, Math.min(90, (rows[a] + rows[b]) / 2));
          rows[a] = middle - 4;
          rows[b] = middle + 4;
        }
      }
    }
    root.style.setProperty("--progress", String(p / lastChapter));
    root.style.setProperty("--light", String(0.46 * t(4, 7)));
    root.style.setProperty(
      "--shadow",
      String(1 - 0.8 * t(1, 3) + 0.5 * t(6, 7)),
    );
    art.dataset.frame = String(shown);
    annotations.forEach((el, i) => {
      const item = chapterNotes[i];
      el.style.opacity = String(
        item && Math.abs(shown - frame) < 8
          ? reveal * (1 - ease((Math.abs(p - active) - 0.21) / 0.24))
          : 0,
      );
      if (!item || !labelData) return;
      const [key, name, endX, , dx = 0, dy = 0] = item;
      const endY = rows[i];
      if (!labelData[key]) {
        el.style.opacity = "0";
        return;
      }
      const [baseX, baseY] = labelData[key];
      const [nextX, nextY] = anchors[Math.ceil(last)][key];
      const pin = pins[active][i].projected;
      const x = render ? pin.x : baseX + dx + (nextX - baseX) * (last % 1),
        y = render ? pin.y : baseY + dy + (nextY - baseY) * (last % 1);
      const [path, point, text] = el.children;
      point.setAttribute("cx", String(x));
      point.setAttribute("cy", String(y));
      const edge = endX > 50 ? -1 : 1;
      path.setAttribute(
        "d",
        [
          "M",
          x,
          y,
          "L",
          endX + edge * Math.min(21, name.length * 1.65 + 2),
          endY,
          "H",
          endX,
        ].join(" "),
      );
      text.textContent = name;
      text.setAttribute("x", String(endX));
      text.setAttribute("y", String(endY - 1.2));
      text.setAttribute("text-anchor", edge === 1 ? "start" : "end");
    });
    const value = Math.round(frame);
    positionText.value = String(shown + 1).padStart(3, "0");
    if (document.activeElement !== slider || Math.abs(goal - p) < 0.001)
      slider.value = String(value);
    slider.setAttribute("aria-valuetext", "Frame " + (value + 1) + " of 337");
    pages.forEach((page, i) => {
      const d = p - i;
      page.style.opacity = String(i === active ? 1 : 0);
      page.style.transform = "translateY(" + -90 * d * Math.abs(d) + "px)";
    });
    if ((!motion.matches && p !== goal) || returning) wake();
    else time = 0;
  }
  function wake() {
    if (!id) id = requestAnimationFrame(draw);
  }
  wake();
  function onScroll() {
    if (pointer === -1 && Math.abs(position() - p) > 0.001) restore();
    wake();
  }
  addEventListener("scroll", onScroll, { passive: true });
  addEventListener("resize", wake);
  motion.addEventListener("change", wake);
  return () => {
    dead = true;
    controller.abort();
    cancelAnimationFrame(id);
    removeEventListener("scroll", onScroll);
    removeEventListener("resize", wake);
    motion.removeEventListener("change", wake);
  };
}
