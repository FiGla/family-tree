import type { SupabaseClient } from "@supabase/supabase-js";

type Result = { data: unknown; error: { message: string } | null };
// A delete blocked by the database rules returns no error, only no rows
function removed(r: Result) {
  if (r.error) throw new Error(r.error.message);
  if (!(r.data as unknown[]).length) throw new Error("Nothing was deleted. Only an owner can delete.");
}

async function offerPersonDelete(db: SupabaseClient, personId: string, name: string) {
  const r = await db.from("faces").select("id").eq("person_id", personId).limit(1);
  if (r.error) throw new Error(r.error.message);
  if (!r.data.length && confirm(`${name} has no other tagged faces. Also delete their details and consent record?`))
    removed(await db.from("people").delete().eq("id", personId).select("id"));
}

export type SavedFace = { id: string; person_id: string | null; bounding_box: { x?: number; y?: number; w?: number; h?: number }; people: { full_name: string } | null };

export async function removeFace(db: SupabaseClient, face: SavedFace) {
  const name = face.people?.full_name ?? "This person";
  if (!confirm(`Remove ${name} from this photo?`)) return;
  removed(await db.from("faces").delete().eq("id", face.id).select("id"));
  if (face.person_id) await offerPersonDelete(db, face.person_id, name);
}

export async function removeImage(db: SupabaseClient, photo: { page_id: string; image_key: string }, faces: SavedFace[]) {
  if (!confirm("Permanently delete this image, its details and its face tags?")) return false;
  const files = db.storage.from("photos");
  // File first: if a later step fails, pressing Delete again finishes the job
  const gone = await files.remove([photo.image_key]);
  if (gone.error) throw new Error(gone.error.message);
  if (!gone.data.length && (await files.createSignedUrl(photo.image_key, 60)).data) throw new Error("The file could not be deleted.");
  removed(await db.from("pages").delete().eq("id", photo.page_id).select("id")); // cascades to photo and faces
  const people = new Map(faces.filter(f => f.person_id).map(f => [f.person_id!, f.people?.full_name ?? "This person"]));
  for (const [id, name] of people) await offerPersonDelete(db, id, name);
  return true;
}
