-- Family Photo Book: V1 schema (corrected). For a NEW, EMPTY Supabase project.
-- It does not migrate a database created with the earlier script.
BEGIN;
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE families (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (btrim(name) <> ''),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner','contributor','viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (family_id, user_id)
);

CREATE TABLE albums (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  title text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, family_id)
);

-- image_key is an R2 object key, and must start with "<family_id>/"
CREATE TABLE pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL,
  album_id uuid NOT NULL,
  page_number integer NOT NULL CHECK (page_number > 0),
  image_key text NOT NULL CHECK (starts_with(image_key, family_id::text || '/')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, family_id),
  UNIQUE (album_id, page_number),
  FOREIGN KEY (album_id, family_id) REFERENCES albums(id, family_id) ON DELETE CASCADE
);

CREATE TABLE photos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL,
  page_id uuid NOT NULL,
  crop_box jsonb NOT NULL,
  image_key text NOT NULL CHECK (starts_with(image_key, family_id::text || '/')),
  photo_date date,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, family_id),
  FOREIGN KEY (page_id, family_id) REFERENCES pages(id, family_id) ON DELETE CASCADE
);

CREATE TABLE people (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  full_name text NOT NULL,
  date_of_birth date,
  relation text,
  bio_details text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, family_id)
);

-- SFace produces 128 values
CREATE TABLE faces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL,
  photo_id uuid NOT NULL,
  person_id uuid,
  bounding_box jsonb NOT NULL,
  embedding vector(128),
  model_version text,
  is_manual boolean NOT NULL DEFAULT false,
  confirmed_by_user boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (embedding IS NULL OR model_version IS NOT NULL),
  FOREIGN KEY (photo_id, family_id) REFERENCES photos(id, family_id) ON DELETE CASCADE,
  FOREIGN KEY (person_id, family_id) REFERENCES people(id, family_id) ON DELETE SET NULL (person_id)
);

CREATE TABLE invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  email text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner','contributor','viewer')),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days',
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  family_id uuid NOT NULL,
  person_id uuid NOT NULL,
  given_by uuid NOT NULL DEFAULT auth.uid(),
  given_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  FOREIGN KEY (person_id, family_id) REFERENCES people(id, family_id) ON DELETE CASCADE
);

CREATE INDEX ON members (user_id, family_id);
CREATE INDEX ON albums (family_id);
CREATE INDEX ON pages (family_id);
CREATE INDEX ON photos (page_id);
CREATE INDEX ON people (family_id);
CREATE INDEX ON faces (photo_id);
CREATE INDEX ON faces (person_id);
CREATE INDEX ON invitations (family_id);
CREATE INDEX ON consents (person_id);

-- Role check used by the policies
CREATE FUNCTION has_role(f uuid, roles text[]) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.members m
    WHERE m.family_id = f AND m.user_id = auth.uid() AND m.role = ANY (roles));
$$;

-- The only way to create a family: the caller becomes its owner
CREATE FUNCTION create_family(family_name text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE new_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in first'; END IF;
  INSERT INTO public.families (name) VALUES (family_name) RETURNING id INTO new_id;
  INSERT INTO public.members (family_id, user_id, role) VALUES (new_id, auth.uid(), 'owner');
  RETURN new_id;
END $$;

-- A family that still exists must keep at least one owner
CREATE FUNCTION keep_an_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.role = 'owner' AND (TG_OP = 'DELETE' OR NEW.role <> 'owner' OR NEW.family_id <> OLD.family_id) THEN
    PERFORM 1 FROM public.families WHERE id = OLD.family_id FOR UPDATE;
    IF FOUND AND NOT EXISTS (SELECT 1 FROM public.members
        WHERE family_id = OLD.family_id AND role = 'owner' AND id <> OLD.id) THEN
      RAISE EXCEPTION 'A family must keep at least one owner';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER members_keep_owner BEFORE UPDATE OR DELETE ON members
  FOR EACH ROW EXECUTE FUNCTION keep_an_owner();

-- Permissions
REVOKE ALL ON families, members, albums, pages, photos, people, faces, invitations, consents FROM anon, authenticated;
GRANT SELECT, UPDATE, DELETE ON families TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON members, albums, pages, photos, people, faces, invitations TO authenticated;
GRANT SELECT, INSERT, UPDATE ON consents TO authenticated;
GRANT ALL ON families, members, albums, pages, photos, people, faces, invitations, consents TO service_role;
REVOKE EXECUTE ON FUNCTION has_role(uuid, text[]), create_family(text), keep_an_owner() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION has_role(uuid, text[]), create_family(text) TO authenticated;

ALTER TABLE families ENABLE ROW LEVEL SECURITY;
ALTER TABLE members ENABLE ROW LEVEL SECURITY;
ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE consents ENABLE ROW LEVEL SECURITY;

CREATE POLICY read ON families FOR SELECT TO authenticated
  USING (has_role(id, '{owner,contributor,viewer}'));
CREATE POLICY change ON families FOR UPDATE TO authenticated
  USING (has_role(id, '{owner}')) WITH CHECK (has_role(id, '{owner}'));
CREATE POLICY remove ON families FOR DELETE TO authenticated
  USING (has_role(id, '{owner}'));

CREATE POLICY read ON members FOR SELECT TO authenticated
  USING (has_role(family_id, '{owner,contributor,viewer}'));
CREATE POLICY add ON members FOR INSERT TO authenticated
  WITH CHECK (has_role(family_id, '{owner}'));
CREATE POLICY change ON members FOR UPDATE TO authenticated
  USING (has_role(family_id, '{owner}')) WITH CHECK (has_role(family_id, '{owner}'));
-- owners remove anyone; anyone may leave
CREATE POLICY remove ON members FOR DELETE TO authenticated
  USING (has_role(family_id, '{owner}') OR user_id = auth.uid());

CREATE POLICY owners ON invitations FOR ALL TO authenticated
  USING (has_role(family_id, '{owner}')) WITH CHECK (has_role(family_id, '{owner}'));

CREATE POLICY read ON consents FOR SELECT TO authenticated
  USING (has_role(family_id, '{owner,contributor,viewer}'));
CREATE POLICY add ON consents FOR INSERT TO authenticated
  WITH CHECK (has_role(family_id, '{owner,contributor}') AND given_by = auth.uid());
CREATE POLICY change ON consents FOR UPDATE TO authenticated
  USING (has_role(family_id, '{owner}')) WITH CHECK (has_role(family_id, '{owner}'));

-- Content: all members read, owners and contributors add and edit, owners delete
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['albums','pages','photos','people','faces'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY read ON %I FOR SELECT TO authenticated USING (has_role(family_id, ''{owner,contributor,viewer}''))', t);
    EXECUTE format('CREATE POLICY add ON %I FOR INSERT TO authenticated WITH CHECK (has_role(family_id, ''{owner,contributor}''))', t);
    EXECUTE format('CREATE POLICY change ON %I FOR UPDATE TO authenticated USING (has_role(family_id, ''{owner,contributor}'')) WITH CHECK (has_role(family_id, ''{owner,contributor}''))', t);
    EXECUTE format('CREATE POLICY remove ON %I FOR DELETE TO authenticated USING (has_role(family_id, ''{owner}''))', t);
  END LOOP;
END $$;
COMMIT;
