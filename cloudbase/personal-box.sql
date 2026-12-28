CREATE TABLE IF NOT EXISTS public.jianshibox_personal (
  id text PRIMARY KEY,
  revision uuid NOT NULL,
  data jsonb NOT NULL,
  photo text,
  has_photo boolean GENERATED ALWAYS AS (photo IS NOT NULL) STORED,
  deleted boolean NOT NULL DEFAULT false
);
ALTER TABLE public.jianshibox_personal ADD COLUMN IF NOT EXISTS deleted boolean NOT NULL DEFAULT false;
ALTER TABLE public.jianshibox_personal ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.jianshibox_personal FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.jianshibox_personal TO service_role;
