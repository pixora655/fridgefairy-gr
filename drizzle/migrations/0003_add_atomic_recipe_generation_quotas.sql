CREATE TABLE public.recipe_generation_quotas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid UNIQUE,
  anonymous_id uuid UNIQUE,
  generation_count integer NOT NULL DEFAULT 0 CHECK (generation_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT recipe_generation_quotas_one_owner CHECK ((user_id IS NULL) <> (anonymous_id IS NULL))
);

GRANT SELECT ON public.recipe_generation_quotas TO authenticated;
GRANT ALL ON public.recipe_generation_quotas TO service_role;

ALTER TABLE public.recipe_generation_quotas ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can read their own recipe quota"
ON public.recipe_generation_quotas
FOR SELECT
TO authenticated
USING (user_id = (select auth.uid()));

CREATE OR REPLACE FUNCTION public.consume_recipe_generation(
  p_user_id uuid DEFAULT NULL,
  p_anonymous_id uuid DEFAULT NULL
)
RETURNS TABLE (
  allowed boolean,
  reason text,
  used integer,
  remaining integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count integer;
  v_is_plus boolean;
BEGIN
  IF (p_user_id IS NULL) = (p_anonymous_id IS NULL) THEN
    RAISE EXCEPTION 'Exactly one recipe quota owner is required';
  END IF;

  IF p_user_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.subscriptions s
      WHERE s.user_id = p_user_id
        AND s.status IN ('active', 'trialing')
        AND s.current_period_end IS NOT NULL
        AND s.current_period_end > now()
    ) INTO v_is_plus;

    IF v_is_plus THEN
      RETURN QUERY SELECT true, 'plus'::text, 0, NULL::integer;
      RETURN;
    END IF;

    INSERT INTO public.recipe_generation_quotas (user_id)
    VALUES (p_user_id)
    ON CONFLICT (user_id) DO NOTHING;

    UPDATE public.recipe_generation_quotas q
    SET generation_count = q.generation_count + 1, updated_at = now()
    WHERE q.user_id = p_user_id AND q.generation_count < 2
    RETURNING q.generation_count INTO v_count;

    IF NOT FOUND THEN
      SELECT q.generation_count INTO v_count
      FROM public.recipe_generation_quotas q
      WHERE q.user_id = p_user_id;
      RETURN QUERY SELECT false, 'plus_required'::text, v_count, 0;
      RETURN;
    END IF;

    RETURN QUERY SELECT true, 'free'::text, v_count, 2 - v_count;
    RETURN;
  END IF;

  INSERT INTO public.recipe_generation_quotas (anonymous_id)
  VALUES (p_anonymous_id)
  ON CONFLICT (anonymous_id) DO NOTHING;

  UPDATE public.recipe_generation_quotas q
  SET generation_count = q.generation_count + 1, updated_at = now()
  WHERE q.anonymous_id = p_anonymous_id AND q.generation_count < 2
  RETURNING q.generation_count INTO v_count;

  IF NOT FOUND THEN
    SELECT q.generation_count INTO v_count
    FROM public.recipe_generation_quotas q
    WHERE q.anonymous_id = p_anonymous_id;
    RETURN QUERY SELECT false, 'sign_in_required'::text, v_count, 0;
    RETURN;
  END IF;

  RETURN QUERY SELECT true, 'free'::text, v_count, 2 - v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_recipe_generation(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_recipe_generation(uuid, uuid) TO service_role;

DROP POLICY "Users can read their own subscription" ON public.subscriptions;
CREATE POLICY "Users can read their own subscription"
ON public.subscriptions
FOR SELECT
TO authenticated
USING (user_id = (select auth.uid()));