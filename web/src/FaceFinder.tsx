import { useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { detect, embed, similarity, MATCH, MODEL, type Face } from "./faces";

type Known = { person_id: string; embedding: string; people: { full_name: string } };
type Found = { face: Face; vector: number[]; crop: string; match?: Known };

export default function FaceFinder({ db, photo, saved }: { db: SupabaseClient; photo: { id: string; family_id: string; url?: string }; saved: () => void }) {
  const [list, setList] = useState<Found[]>();
  const [busy, setBusy] = useState(false);

  async function find() {
    setBusy(true);
    try {
      const img = await createImageBitmap(await (await fetch(photo.url!)).blob());
      const { data, error } = await db.from("faces").select("person_id, embedding, people(full_name)")
        .eq("family_id", photo.family_id).eq("model_version", MODEL).not("person_id", "is", null);
      if (error) throw error;
      const known = data as unknown as Known[], out: Found[] = [];
      for (const face of await detect(img)) {
        const vector = await embed(img, face);
        const best = known.map(k => ({ k, s: similarity(vector, JSON.parse(k.embedding)) })).sort((a, b) => b.s - a.s)[0];
        const c = document.createElement("canvas"); c.width = c.height = 120;
        const side = Math.max(face.w, face.h) * 1.3;
        c.getContext("2d")!.drawImage(img, face.x + face.w / 2 - side / 2, face.y + face.h / 2 - side / 2, side, side, 0, 0, 120, 120);
        out.push({ face: { ...face, x: face.x / img.width, y: face.y / img.height, w: face.w / img.width, h: face.h / img.height }, vector, crop: c.toDataURL(), match: best?.s >= MATCH ? best.k : undefined });
      }
      setList(out);
    } catch (e) { alert((e as Error).message); }
    setBusy(false);
  }

  async function save(item: Found, name: string, dob: string) {
    const family_id = photo.family_id;
    const check = <T,>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data; };
    // Reuse the suggested person only if the name was left as suggested
    let person_id = item.match?.people.full_name === name ? item.match.person_id : undefined;
    if (!person_id) {
      person_id = (check(await db.from("people").insert({ family_id, full_name: name, date_of_birth: dob || null }).select("id").single()) as { id: string }).id;
      check(await db.from("consents").insert({ family_id, person_id }));
    }
    const { x, y, w, h } = item.face;
    check(await db.from("faces").insert({ family_id, photo_id: photo.id, person_id, bounding_box: { x, y, w, h }, embedding: JSON.stringify(item.vector), model_version: MODEL, confirmed_by_user: true }));
    setList(l => l?.filter(f => f !== item));
    saved();
  }

  return <main>
    <button onClick={find} disabled={busy}>{busy ? "Looking for faces…" : "Find faces"}</button>
    {list?.length === 0 && <p>No unsaved faces found. You can add a person by hand below.</p>}
    {list?.map(item => <form key={item.crop} onSubmit={e => { e.preventDefault(); const d = new FormData(e.currentTarget);
      save(item, String(d.get("name")), String(d.get("dob") ?? "")).catch(err => alert(err.message)); }}>
      <main><img src={item.crop} width={120} height={120} alt="Detected face" />
        {item.match && <p>Looks like {item.match.people.full_name}. Please check.</p>}
        <input name="name" placeholder="Name" defaultValue={item.match?.people.full_name} required />
        <input name="dob" type="date" aria-label="Date of birth" />
        <label><input type="checkbox" required /> I have consent to record this person</label>
        <button>Save person</button>
        <button type="button" onClick={() => setList(l => l?.filter(f => f !== item))}>Dismiss</button></main></form>)}
  </main>;
}
