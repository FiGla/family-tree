// Face detection (YuNet) and embedding (SFace). Everything runs in the browser.
import * as ort from "onnxruntime-web/wasm";
ort.env.wasm.numThreads = 1;
// Runtime files are served by our own site, copied there by scripts/get-models.mjs
ort.env.wasm.wasmPaths = new URL(`${import.meta.env.BASE_URL}ort/`, location.href).href;

export const MODEL = "sface_2021dec";
export const MATCH = 0.363; // OpenCV's suggested cosine threshold for SFace
export type Face = { x: number; y: number; w: number; h: number; score: number; points: number[][] };

const load = (name: string) => { let s: Promise<ort.InferenceSession> | undefined;
  return () => (s ??= ort.InferenceSession.create(`${import.meta.env.BASE_URL}models/${name}`)); };
const yunet = load("yunet.onnx"), sface = load("sface.onnx");

function canvas(size: number) {
  const c = document.createElement("canvas"); c.width = c.height = size;
  return c.getContext("2d", { willReadFrequently: true })!;
}
// NCHW floats 0-255; order lists which RGBA channel feeds each plane
function tensor(ctx: CanvasRenderingContext2D, size: number, order: number[]) {
  const px = ctx.getImageData(0, 0, size, size).data, n = size * size, out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) out[c * n + i] = px[i * 4 + order[c]];
  return new ort.Tensor("float32", out, [1, 3, size, size]);
}
const iou = (a: Face, b: Face) => {
  const i = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return i / (a.w * a.h + b.w * b.h - i);
};

export async function detect(img: ImageBitmap): Promise<Face[]> {
  const S = 640, k = S / Math.max(img.width, img.height), ctx = canvas(S);
  ctx.drawImage(img, 0, 0, img.width * k, img.height * k);
  const session = await yunet();
  const out = await session.run({ [session.inputNames[0]]: tensor(ctx, S, [2, 1, 0]) }); // BGR
  const found: Face[] = [];
  for (const s of [8, 16, 32]) {
    const d = (n: string) => out[`${n}_${s}`].data as Float32Array;
    const cls = d("cls"), obj = d("obj"), box = d("bbox"), kps = d("kps"), cols = S / s;
    for (let i = 0; i < cols * cols; i++) {
      const score = Math.sqrt(Math.min(1, Math.max(0, cls[i])) * Math.min(1, Math.max(0, obj[i])));
      if (score < 0.7) continue;
      const c = i % cols, r = Math.floor(i / cols);
      const w = Math.exp(box[i * 4 + 2]) * s, h = Math.exp(box[i * 4 + 3]) * s;
      found.push({ score, w: w / k, h: h / k,
        x: ((c + box[i * 4]) * s - w / 2) / k, y: ((r + box[i * 4 + 1]) * s - h / 2) / k,
        points: [0, 1, 2, 3, 4].map(p => [(kps[i * 10 + p * 2] + c) * s / k, (kps[i * 10 + p * 2 + 1] + r) * s / k]) });
    }
  }
  found.sort((a, b) => b.score - a.score);
  return found.reduce<Face[]>((keep, f) => (keep.every(g => iou(f, g) < 0.3) ? [...keep, f] : keep), []);
}

const REF = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];

export async function embed(img: ImageBitmap, face: Face): Promise<number[]> {
  // Least-squares similarity transform from the five landmarks to SFace's template
  const mean = (p: number[][], j: number) => p.reduce((t, q) => t + q[j], 0) / p.length;
  const px = mean(face.points, 0), py = mean(face.points, 1), qx = mean(REF, 0), qy = mean(REF, 1);
  let a = 0, b = 0, n = 0;
  face.points.forEach(([x, y], i) => {
    const dx = x - px, dy = y - py, ex = REF[i][0] - qx, ey = REF[i][1] - qy;
    a += dx * ex + dy * ey; b += dx * ey - dy * ex; n += dx * dx + dy * dy;
  });
  a /= n; b /= n;
  const ctx = canvas(112);
  ctx.setTransform(a, b, -b, a, qx - a * px + b * py, qy - b * px - a * py);
  ctx.drawImage(img, 0, 0);
  const session = await sface();
  const out = await session.run({ [session.inputNames[0]]: tensor(ctx, 112, [0, 1, 2]) }); // RGB
  const v = Array.from(out[session.outputNames[0]].data as Float32Array), len = Math.hypot(...v);
  return v.map(x => x / len);
}
export const similarity = (a: number[], b: number[]) => a.reduce((t, x, i) => t + x * b[i], 0) / (Math.hypot(...a) * Math.hypot(...b));
