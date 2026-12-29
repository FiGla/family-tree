import type { SavedFace } from "./remove";

// Draws the saved face box from the photo; faces added by hand have no box
function Thumb({ url, box }: { url: string; box: SavedFace["bounding_box"] }) {
  return <canvas width={64} height={64} ref={c => {
    if (!c) return;
    const img = new Image();
    img.onload = () => c.getContext("2d")!.drawImage(img, box.x! * img.naturalWidth, box.y! * img.naturalHeight,
      box.w! * img.naturalWidth, box.h! * img.naturalHeight, 0, 0, 64, 64);
    img.src = url;
  }} />;
}

export default function SavedFaces({ faces, url, remove }: { faces: SavedFace[]; url?: string; remove?: (f: SavedFace) => void }) {
  if (!faces.length) return null;
  return <section><h2>People in this photo</h2>
    {faces.map(f => <p key={f.id} style={{ display: "flex", gap: 12, alignItems: "center" }}>
      {url && f.bounding_box.w !== undefined && <Thumb url={url} box={f.bounding_box} />}
      <span>{f.people?.full_name ?? "Unnamed"}</span>
      {remove && <button type="button" onClick={() => remove(f)}>Remove</button>}
    </p>)}
  </section>;
}
