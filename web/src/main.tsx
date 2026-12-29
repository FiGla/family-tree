import { createRoot } from "react-dom/client";
import { useEffect, useState, type FormEvent } from "react";
import { createClient, type Session } from "@supabase/supabase-js";
import "./style.css";
import FaceFinder from "./FaceFinder";
import SavedFaces from "./SavedFaces";
import { removeFace, removeImage, type SavedFace } from "./remove";

const db = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY);
type Photo = { id: string; page_id: string; family_id: string; image_key: string; photo_date: string | null; location: string | null; description: string | null; url?: string };
const ok = <T,>(r: { data: T; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data; };
const values = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>; };
const run = (p: Promise<unknown>) => p.catch(e => alert(e.message));

function Login() {
  return <form onSubmit={e => { const v = values(e); const signup = (e.nativeEvent as SubmitEvent).submitter?.id === "new";
    const c = { email: v.email, password: v.password };
    run((signup ? db.auth.signUp(c) : db.auth.signInWithPassword(c)).then(r => { ok(r); if (signup) alert("Check your email to confirm your account."); })); }}>
    <main><h1>Family photo book</h1>
      <input name="email" type="email" placeholder="Email" required />
      <input name="password" type="password" placeholder="Password" minLength={8} required />
      <button>Log in</button><button id="new">Create account</button></main></form>;
}

function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [family, setFamily] = useState<string | null | undefined>();
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [open, setOpen] = useState<Photo>();
  useEffect(() => { db.auth.getSession().then(r => setSession(r.data.session));
    const s = db.auth.onAuthStateChange((_e, x) => setSession(x)); return () => s.data.subscription.unsubscribe(); }, []);

  async function load() {
    const m = ok(await db.from("members").select("family_id").eq("user_id", session!.user.id).limit(1));
    const f: string | null = m?.[0]?.family_id ?? null; setFamily(f);
    if (!f) return;
    const list = ok(await db.from("photos").select("*").eq("family_id", f).order("created_at")) as Photo[];
    for (const p of list) p.url = (await db.storage.from("photos").createSignedUrl(p.image_key, 3600)).data?.signedUrl;
    setPhotos(list);
  }
  useEffect(() => { setFamily(undefined); setPhotos([]); setOpen(undefined); if (session) run(load()); }, [session?.user.id]);

  async function upload(file: File) {
    const f = family!, key = `${f}/${crypto.randomUUID()}`;
    ok(await db.storage.from("photos").upload(key, file, { contentType: file.type }));
    let album = ok(await db.from("albums").select("id").eq("family_id", f).limit(1))?.[0];
    album ??= ok(await db.from("albums").insert({ family_id: f, title: "First book" }).select("id").single())!;
    const last = ok(await db.from("pages").select("page_number").eq("album_id", album!.id).order("page_number", { ascending: false }).limit(1));
    const page = ok(await db.from("pages").insert({ family_id: f, album_id: album!.id, page_number: (last?.[0]?.page_number ?? 0) + 1, image_key: key }).select("id").single())!;
    ok(await db.from("photos").insert({ family_id: f, page_id: page.id, crop_box: {}, image_key: key }));
    await load();
  }

  if (!session) return <Login />;
  if (family === undefined) return <main>Loading…</main>;
  if (family === null) return <form onSubmit={e => { const v = values(e); run((async () => { ok(await db.rpc("create_family", { family_name: v.name })); await load(); })()); }}>
    <main><h1>Create your family space</h1><input name="name" placeholder="Family name" required /><button>Create</button></main></form>;
  if (open) return <Details photo={open} close={() => { setOpen(undefined); run(load()); }} />;
  const pick = (label: string, capture?: "environment") => <label className="btn">{label}
    <input type="file" accept="image/*" capture={capture} hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) run(upload(f)); }} /></label>;
  return <main><h1>Your photo gallery</h1>
    {matchMedia("(pointer: coarse)").matches && pick("Take a photo", "environment")}
    {pick("Upload a photo")}
    <div className="grid">{photos.map(p => <img key={p.id} src={p.url} alt={p.description ?? "Family photo"} onClick={() => setOpen(p)} />)}</div>
    <button onClick={() => db.auth.signOut()}>Log out</button></main>;
}

function Details({ photo, close }: { photo: Photo; close: () => void }) {
  const [faces, setFaces] = useState<SavedFace[]>([]);
  const [owner, setOwner] = useState(false);
  const names = [...new Set(faces.map(f => f.people?.full_name).filter(Boolean))];
  async function loadNames() {
    setFaces(ok(await db.from("faces").select("id, person_id, bounding_box, people(full_name)").eq("photo_id", photo.id)) as unknown as SavedFace[]);
  }
  useEffect(() => { run(loadNames()); run((async () => {
    const user = (await db.auth.getUser()).data.user!;
    const me = ok(await db.from("members").select("role").eq("family_id", photo.family_id).eq("user_id", user.id).single());
    setOwner(me?.role === "owner");
  })()); }, []);
  async function addPerson(v: Record<string, string>) {
    const family_id = photo.family_id;
    const p = ok(await db.from("people").insert({ family_id, full_name: v.name, date_of_birth: v.dob || null, relation: v.relation || null }).select("id").single())!;
    ok(await db.from("consents").insert({ family_id, person_id: p.id }));
    ok(await db.from("faces").insert({ family_id, photo_id: photo.id, person_id: p.id, bounding_box: {}, is_manual: true, confirmed_by_user: true }));
    await loadNames();
  }
  return <main><button onClick={close}>Back</button><img className="full" src={photo.url} alt="" />
    <p>{[names.join(", "), photo.location, photo.photo_date].filter(Boolean).join(" · ")}</p>
    <SavedFaces faces={faces} url={photo.url} remove={owner ? f => run(removeFace(db, f).finally(loadNames)) : undefined} />
    <FaceFinder db={db} photo={photo} saved={() => run(loadNames())} />
    <form onSubmit={e => { const v = values(e); run((async () => { ok(await db.from("photos").update({ photo_date: v.date || null, location: v.location, description: v.description }).eq("id", photo.id).select().single()); close(); })()); }}>
      <main><h2>Photo details</h2><input name="date" type="date" aria-label="Date of photo" defaultValue={photo.photo_date ?? ""} />
        <input name="location" placeholder="Location" defaultValue={photo.location ?? ""} />
        <textarea name="description" placeholder="Description" defaultValue={photo.description ?? ""} /><button>Save photo</button></main></form>
    <form onSubmit={e => { const form = e.currentTarget; run(addPerson(values(e)).then(() => form.reset())); }}>
      <main><h2>Add a person</h2><input name="name" placeholder="Name" required /><input name="dob" type="date" aria-label="Date of birth" />
        <input name="relation" placeholder="Relation" />
        <label><input type="checkbox" required /> I have consent to record this person</label><button>Add person</button></main></form>
    {owner && <button onClick={() => run(removeImage(db, photo, faces).then(done => { if (done) close(); }))}>Delete image</button>}</main>;
}

createRoot(document.getElementById("root")!).render(<App />);
