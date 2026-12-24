ALTER TABLE photos ADD COLUMN location text, ADD COLUMN description text;
INSERT INTO storage.buckets (id, name, public) VALUES ('photos','photos',false) ON CONFLICT DO NOTHING;
-- object path: <family_id>/<file>
CREATE POLICY photo_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id='photos' AND public.has_role(((storage.foldername(name))[1])::uuid, '{owner,contributor,viewer}'));
CREATE POLICY photo_add ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id='photos' AND public.has_role(((storage.foldername(name))[1])::uuid, '{owner,contributor}'));
CREATE POLICY photo_remove ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id='photos' AND public.has_role(((storage.foldername(name))[1])::uuid, '{owner}'));
