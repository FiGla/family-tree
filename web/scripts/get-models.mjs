// Downloads the face models from OpenCV Zoo at build time (YuNet: MIT, SFace: Apache 2.0).
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
const base = "https://github.com/opencv/opencv_zoo/raw/main/models/";
const models = { "yunet.onnx": ["face_detection_yunet/face_detection_yunet_2023mar.onnx", 2e5], "sface.onnx": ["face_recognition_sface/face_recognition_sface_2021dec.onnx", 3e7] };
mkdirSync("public/ort", { recursive: true });
for (const f of ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) copyFileSync(`node_modules/onnxruntime-web/dist/${f}`, `public/ort/${f}`);
mkdirSync("public/models", { recursive: true });
for (const [name, [path, minSize]] of Object.entries(models)) {
  if (existsSync(`public/models/${name}`)) continue;
  const res = await fetch(base + path);
  const data = Buffer.from(await res.arrayBuffer());
  if (!res.ok || data.length < minSize) throw new Error(`Could not download ${name}`);
  writeFileSync(`public/models/${name}`, data);
}
