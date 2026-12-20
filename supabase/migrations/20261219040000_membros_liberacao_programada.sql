-- Área de membros, lado do aluno: liberação programada, vitrine de aula grátis, certificado sob pedido e materiais
-- só de área publicada. Escrita pelo lado do seller (itens 1 e 2) e completada pela área do aluno (itens 3 a 6).
-- Aplicada em produção em 2026-12-20 (teste de 25 verificações). Idempotente (DROP/CREATE OR REPLACE). A tela do aluno funciona antes e depois: sem as funções, não há
-- cadeado, vitrine nem botão "Emitir certificado".
--
-- 1) `lessons` (SELECT): aula com drip_days = N > 0 só aparece ao ALUNO N dias depois de `user_access.granted_at`.
--    Dono e admin veem tudo. Aula grátis de área publicada continua como antes. Como as políticas de
--    `lesson_attachments`, `quizzes`, `lesson_comments` e `user_progress` (INSERT/UPDATE) leem `lessons` com a RLS de
--    quem chama, a trava vale também para materiais, questionário, comentários e progresso da aula trancada.
-- 2) `get_course_release_schedule(_course_id)`: as aulas ainda trancadas para quem chama, sem descrição nem vídeo.
-- 3) `lesson_attachments` (SELECT do aluno): passa a exigir área publicada (antes, com a área despublicada o aluno
--    ainda listava nome e endereço dos materiais; achado do lado do seller).
-- 4) `claim_my_certificate(_course_id)`: emite o certificado de quem concluiu todas as aulas e ainda não tem (curso
--    concluído antes do gatilho existir, gatilho que falhou). Um por aluno e curso (UNIQUE). Devolve o código.
-- 5) `get_course_showcase(_course_id)`: vitrine para conta logada sem compra. Só para área publicada com pelo menos
--    uma aula grátis: nome, módulos e títulos das aulas; descrição e vídeo SÓ das aulas grátis.
-- 6) storage `course-content`: conta logada lê o arquivo de vídeo de aula grátis de área publicada (sem isso a vitrine
--    mostrava a aula, mas o vídeo enviado não abria).
--
-- Antes de aplicar, conferir quantas aulas vão trancar: SELECT count(*) FROM lessons WHERE drip_days > 0;
--
-- Como testar (transação com ROLLBACK, `SET LOCAL ROLE authenticated`):
--   1) aluno com user_access ativo (granted_at = now()) num curso publicado com uma aula drip_days = 3:
--        SET LOCAL request.jwt.claims = '{"sub":"<aluno>","role":"authenticated"}';
--        SELECT id FROM lessons WHERE id = '<aula drip>';                 -- 0 linhas
--        SELECT * FROM get_course_release_schedule('<curso>');            -- 1 linha, release_at = granted_at + 3 dias
--        SELECT id FROM lesson_attachments WHERE lesson_id = '<aula drip>';  -- 0 linhas
--        INSERT INTO user_progress(user_id, lesson_id, completed) VALUES ('<aluno>', '<aula drip>', true);  -- recusa
--   2) UPDATE user_access SET granted_at = now() - interval '4 days' ...; a aula volta a aparecer e some do schedule
--   3) como dono: SELECT id FROM lessons WHERE id = '<aula drip>';        -- 1 linha
--   4) SELECT get_member_area_capabilities();                              -- drip: true
--   5) certificado: aluno com todas as aulas concluídas e sem certificado:
--        SELECT claim_my_certificate('<curso>');                          -- devolve o código
--        SELECT claim_my_certificate('<curso>');                          -- o MESMO código (não emite outro)
--      com uma aula a menos concluída: erro 'Course not completed'; outra conta sem acesso: 'Access denied'
--   6) vitrine: conta sem compra, curso publicado com uma aula is_free:
--        SELECT get_course_showcase('<curso>');   -- módulos e títulos; video_url só na aula grátis
--        SELECT get_course_showcase('<curso em rascunho>');   -- NULL
--      e o arquivo: SELECT name FROM storage.objects WHERE bucket_id = 'course-content'
--        AND name = '<caminho do vídeo da aula grátis>';     -- 1 linha (antes 0); outro vídeo do curso: 0
--   7) área despublicada: aluno com acesso não lista lesson_attachments do curso.

DROP POLICY IF EXISTS "View lessons of accessible courses" ON public.lessons;
CREATE POLICY "View lessons of accessible courses" ON public.lessons FOR SELECT USING (
  (is_free = true AND app_private.module_in_published_course(module_id))
  OR EXISTS (
    SELECT 1 FROM public.modules m JOIN public.courses c ON c.id = m.course_id
     WHERE m.id = lessons.module_id
       AND (c.user_id = auth.uid()
         OR app_private.has_role(auth.uid(), 'admin'::app_role)
         OR (c.is_published = true AND EXISTS (
              SELECT 1 FROM public.user_access ua
               WHERE ua.course_id = c.id AND ua.user_id = auth.uid() AND ua.status = 'active'
                 AND (COALESCE(lessons.drip_days, 0) <= 0
                      OR ua.granted_at + make_interval(days => lessons.drip_days) <= now()))))
  )
);

CREATE OR REPLACE FUNCTION app_private.get_course_release_schedule(_course_id uuid)
RETURNS TABLE(lesson_id uuid, module_id uuid, title text, sort_order integer, duration_minutes integer, release_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT l.id, l.module_id, l.title, l.sort_order, l.duration_minutes, ua.granted_at + make_interval(days => l.drip_days)
    FROM public.user_access ua
    JOIN public.courses c ON c.id = ua.course_id AND c.is_published = true
    JOIN public.modules m ON m.course_id = c.id
    JOIN public.lessons l ON l.module_id = m.id
   WHERE ua.course_id = _course_id
     AND ua.user_id = auth.uid()
     AND ua.status = 'active'
     AND COALESCE(l.drip_days, 0) > 0
     AND ua.granted_at + make_interval(days => l.drip_days) > now()
   ORDER BY m.sort_order, l.sort_order, l.id
$function$;
REVOKE ALL ON FUNCTION app_private.get_course_release_schedule(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_course_release_schedule(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_course_release_schedule(_course_id uuid)
RETURNS TABLE(lesson_id uuid, module_id uuid, title text, sort_order integer, duration_minutes integer, release_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $$ SELECT * FROM app_private.get_course_release_schedule(_course_id) $$;
REVOKE ALL ON FUNCTION public.get_course_release_schedule(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_course_release_schedule(uuid) TO authenticated;

-- ───────────────────────── 3) materiais só de área publicada ─────────────────────────
DROP POLICY IF EXISTS "Students can read lesson attachments for enrolled courses" ON public.lesson_attachments;
CREATE POLICY "Students can read lesson attachments for enrolled courses"
  ON public.lesson_attachments FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.lessons l
      JOIN public.modules m ON m.id = l.module_id
      JOIN public.courses c ON c.id = m.course_id
      JOIN public.user_access ua ON ua.course_id = c.id
      WHERE l.id = lesson_attachments.lesson_id
        AND c.is_published = true
        AND ua.user_id = auth.uid()
        AND ua.status = 'active'
    )
  );

-- ───────────────────────── 4) certificado sob pedido ─────────────────────────
CREATE OR REPLACE FUNCTION app_private.claim_my_certificate(_course_id uuid)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _uid uuid := auth.uid();
  _code text;
  _title text;
  _total integer;
  _done integer;
  _name text;
BEGIN
  IF _uid IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  SELECT code INTO _code FROM public.certificates WHERE user_id = _uid AND course_id = _course_id;
  IF _code IS NOT NULL THEN RETURN _code; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_access ua WHERE ua.user_id = _uid AND ua.course_id = _course_id AND ua.status = 'active') THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  SELECT title INTO _title FROM public.courses WHERE id = _course_id;
  SELECT count(*) INTO _total FROM public.lessons l JOIN public.modules m ON m.id = l.module_id WHERE m.course_id = _course_id;
  SELECT count(*) INTO _done
    FROM public.user_progress up
    JOIN public.lessons l ON l.id = up.lesson_id
    JOIN public.modules m ON m.id = l.module_id
   WHERE m.course_id = _course_id AND up.user_id = _uid AND up.completed = true;
  IF _total = 0 OR _done < _total THEN RAISE EXCEPTION 'Course not completed' USING ERRCODE = '22023'; END IF;
  SELECT COALESCE(NULLIF(btrim(full_name), ''), COALESCE(nickname, 'Aluno')) INTO _name FROM public.profiles WHERE user_id = _uid LIMIT 1;
  INSERT INTO public.certificates (user_id, course_id, code, course_title, student_name, total_lessons)
  VALUES (_uid, _course_id, upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)), COALESCE(_title, ''), COALESCE(_name, 'Aluno'), _total)
  ON CONFLICT (user_id, course_id) DO NOTHING;
  SELECT code INTO _code FROM public.certificates WHERE user_id = _uid AND course_id = _course_id;
  RETURN _code;
END
$function$;
REVOKE ALL ON FUNCTION app_private.claim_my_certificate(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.claim_my_certificate(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.claim_my_certificate(_course_id uuid)
RETURNS text
LANGUAGE sql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $$ SELECT app_private.claim_my_certificate(_course_id) $$;
REVOKE ALL ON FUNCTION public.claim_my_certificate(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_my_certificate(uuid) TO authenticated;

-- ───────────────────────── 5) vitrine de aula grátis ─────────────────────────
CREATE OR REPLACE FUNCTION app_private.get_course_showcase(_course_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN auth.uid() IS NULL THEN NULL ELSE (
    SELECT jsonb_build_object(
      'course', jsonb_build_object('id', c.id, 'title', c.title, 'description', c.description, 'thumbnail_url', c.thumbnail_url),
      'modules', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'id', m.id, 'title', m.title, 'sort_order', m.sort_order,
          'lessons', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
              'id', l.id, 'module_id', l.module_id, 'title', l.title, 'sort_order', l.sort_order,
              'duration_minutes', l.duration_minutes, 'is_free', l.is_free,
              'description', CASE WHEN l.is_free THEN l.description END,
              'video_url', CASE WHEN l.is_free THEN l.video_url END
            ) ORDER BY l.sort_order, l.id)
            FROM public.lessons l WHERE l.module_id = m.id), '[]'::jsonb)
        ) ORDER BY m.sort_order, m.id)
        FROM public.modules m WHERE m.course_id = c.id), '[]'::jsonb)
    )
    FROM public.courses c
    WHERE c.id = _course_id
      AND c.is_published = true
      AND EXISTS (SELECT 1 FROM public.modules m JOIN public.lessons l ON l.module_id = m.id WHERE m.course_id = c.id AND l.is_free = true)
  ) END
$function$;
REVOKE ALL ON FUNCTION app_private.get_course_showcase(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_course_showcase(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_course_showcase(_course_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $$ SELECT app_private.get_course_showcase(_course_id) $$;
REVOKE ALL ON FUNCTION public.get_course_showcase(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_course_showcase(uuid) TO authenticated;

-- ───────────────────────── 6) vídeo de aula grátis no storage ─────────────────────────
-- Políticas do storage se somam (OR): esta só acrescenta o arquivo que é o vídeo de uma aula grátis de área publicada.
-- `lessons` é lida com a RLS de quem chama, que já deixa qualquer conta logada ver aula grátis de área publicada.
DROP POLICY IF EXISTS "Free lesson videos readable by signed-in users" ON storage.objects;
CREATE POLICY "Free lesson videos readable by signed-in users" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'course-content'
    AND EXISTS (
      SELECT 1 FROM public.lessons l
       WHERE l.is_free = true
         AND app_private.module_in_published_course(l.module_id)
         AND split_part(l.video_url, '?', 1) LIKE '%/storage/v1/object/public/course-content/' || objects.name
    )
  );
