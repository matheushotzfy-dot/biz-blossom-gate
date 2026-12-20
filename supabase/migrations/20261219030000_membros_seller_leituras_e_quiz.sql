-- Área de membros, lado do seller: leituras que a tela não consegue fazer sozinha e o questionário da aula.
--
-- NÃO muda tabela nem política. Só cria funções (idempotente: pode rodar de novo). O código privilegiado fica em
-- app_private (SECURITY DEFINER) e o nome público é um repasse SECURITY INVOKER, como o resto do banco.
--
-- Por que existe:
--  1) O dono do curso não tem política para ler `user_access` nem `user_progress` dos alunos (só "o próprio
--     usuário" e "admin"). A lista de áreas, o construtor e as estatísticas contavam alunos lendo a tabela direto:
--     para um seller comum vinha ZERO, sem erro. Agora a contagem vem de função que confere o dono.
--  2) O dono não tem política de SELECT em `quiz_questions` (o gabarito foi fechado para todo mundo em
--     20260606121053 / 20260704100432), então não existia como montar um questionário pelo painel.
--     `save_lesson_quiz` grava e `get_lesson_quiz_for_owner` devolve o gabarito só para o dono.
--
-- Como testar (transação desfeita, papel `authenticated`, `request.jwt.claims` com o `sub` do seller):
--   SELECT * FROM public.get_seller_course_students();                      -- uma linha por área do seller
--   SELECT public.get_course_insights('<curso do seller>');                 -- resumo + aulas + top
--   SELECT public.get_course_insights('<curso de outro seller>');           -- deve falhar: 42501
--   SELECT public.save_lesson_quiz('<aula do seller>', '{"title":"Teste","passing_score":70,"max_attempts":0,
--     "questions":[{"question":"2+2?","options":["3","4"],"correct_index":1}]}'::jsonb);
--   SELECT public.get_lesson_quiz_for_owner('<aula do seller>');            -- volta com correct_index
--   SELECT public.save_lesson_quiz('<aula de outro seller>', '{}'::jsonb);  -- deve falhar: 42501
--   SELECT public.delete_lesson_quiz('<aula do seller>');
--   SELECT public.get_member_area_capabilities();

-- ───────────────────────── dono da aula / do curso ─────────────────────────

CREATE OR REPLACE FUNCTION app_private.course_owned_by_caller(_course_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT auth.uid() IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.courses c WHERE c.id = _course_id AND c.user_id = auth.uid())
    OR public.has_role(auth.uid(), 'admin'::public.app_role)
  )
$function$;
REVOKE ALL ON FUNCTION app_private.course_owned_by_caller(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.course_owned_by_caller(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.lesson_course_id(_lesson_id uuid)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT m.course_id FROM public.lessons l JOIN public.modules m ON m.id = l.module_id WHERE l.id = _lesson_id
$function$;
REVOKE ALL ON FUNCTION app_private.lesson_course_id(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.lesson_course_id(uuid) TO authenticated, service_role;

-- ───────────────────────── alunos por área ─────────────────────────

CREATE OR REPLACE FUNCTION app_private.get_seller_course_students()
RETURNS TABLE(course_id uuid, students integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT c.id, COUNT(ua.id)::integer
    FROM public.courses c
    LEFT JOIN public.user_access ua ON ua.course_id = c.id AND ua.status = 'active'
   WHERE c.user_id = auth.uid()
   GROUP BY c.id
$function$;
REVOKE ALL ON FUNCTION app_private.get_seller_course_students() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_seller_course_students() TO authenticated;

-- ───────────────────────── estatísticas de uma área ─────────────────────────
-- Nenhum identificador de aluno sai daqui: os mais avançados vêm só com posição, aulas concluídas e a data.

CREATE OR REPLACE FUNCTION app_private.get_course_insights(_course_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _summary jsonb;
  _lessons jsonb;
  _top jsonb;
BEGIN
  IF NOT app_private.course_owned_by_caller(_course_id) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;

  SELECT jsonb_build_object(
    'total_lessons', (SELECT COUNT(*) FROM public.lessons l JOIN public.modules m ON m.id = l.module_id WHERE m.course_id = _course_id),
    'enrolled', (SELECT COUNT(*) FROM public.user_access ua WHERE ua.course_id = _course_id AND ua.status = 'active'),
    'started', (
      SELECT COUNT(DISTINCT up.user_id) FROM public.user_progress up
        JOIN public.lessons l ON l.id = up.lesson_id JOIN public.modules m ON m.id = l.module_id
       WHERE m.course_id = _course_id),
    'active_7d', (
      SELECT COUNT(DISTINCT up.user_id) FROM public.user_progress up
        JOIN public.lessons l ON l.id = up.lesson_id JOIN public.modules m ON m.id = l.module_id
       WHERE m.course_id = _course_id AND up.updated_at > now() - interval '7 days'),
    'certificates', (SELECT COUNT(*) FROM public.certificates ce WHERE ce.course_id = _course_id),
    'comments', (
      SELECT COUNT(*) FROM public.lesson_comments lc
        JOIN public.lessons l ON l.id = lc.lesson_id JOIN public.modules m ON m.id = l.module_id
       WHERE m.course_id = _course_id),
    'quiz_attempts', (
      SELECT COUNT(*) FROM public.quiz_attempts qa
        JOIN public.quizzes q ON q.id = qa.quiz_id JOIN public.lessons l ON l.id = q.lesson_id
        JOIN public.modules m ON m.id = l.module_id
       WHERE m.course_id = _course_id),
    'quiz_avg', (
      SELECT ROUND(AVG(qa.score)::numeric, 1) FROM public.quiz_attempts qa
        JOIN public.quizzes q ON q.id = qa.quiz_id JOIN public.lessons l ON l.id = q.lesson_id
        JOIN public.modules m ON m.id = l.module_id
       WHERE m.course_id = _course_id)
  ) INTO _summary;

  SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.module_position, x.lesson_position, x.lesson_id), '[]'::jsonb)
    INTO _lessons
    FROM (
      SELECT l.id AS lesson_id, l.title, m.id AS module_id, m.title AS module_title,
             COALESCE(m.sort_order, 0) AS module_position, COALESCE(l.sort_order, 0) AS lesson_position,
             (SELECT COUNT(DISTINCT up.user_id) FROM public.user_progress up WHERE up.lesson_id = l.id AND up.completed = true) AS completed
        FROM public.lessons l JOIN public.modules m ON m.id = l.module_id
       WHERE m.course_id = _course_id
    ) x;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('rank', t.rank, 'completed', t.completed, 'last_activity', t.last_activity) ORDER BY t.rank), '[]'::jsonb)
    INTO _top
    FROM (
      SELECT ROW_NUMBER() OVER (ORDER BY COUNT(*) DESC, MAX(up.updated_at) DESC) AS rank,
             COUNT(*) AS completed, MAX(up.updated_at) AS last_activity
        FROM public.user_progress up
        JOIN public.lessons l ON l.id = up.lesson_id JOIN public.modules m ON m.id = l.module_id
       WHERE m.course_id = _course_id AND up.completed = true
       GROUP BY up.user_id
       ORDER BY COUNT(*) DESC, MAX(up.updated_at) DESC
       LIMIT 10
    ) t;

  RETURN jsonb_build_object('summary', _summary, 'lessons', _lessons, 'top', _top);
END
$function$;
REVOKE ALL ON FUNCTION app_private.get_course_insights(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_course_insights(uuid) TO authenticated;

-- ───────────────────────── questionário da aula (dono) ─────────────────────────

CREATE OR REPLACE FUNCTION app_private.get_lesson_quiz_for_owner(_lesson_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _course_id uuid := app_private.lesson_course_id(_lesson_id);
  _quiz public.quizzes%ROWTYPE;
BEGIN
  IF _course_id IS NULL OR NOT app_private.course_owned_by_caller(_course_id) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _quiz FROM public.quizzes WHERE lesson_id = _lesson_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'id', _quiz.id, 'title', _quiz.title, 'description', _quiz.description,
    'passing_score', _quiz.passing_score, 'max_attempts', COALESCE(_quiz.max_attempts, 0),
    'attempts', (SELECT COUNT(*) FROM public.quiz_attempts qa WHERE qa.quiz_id = _quiz.id),
    'questions', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', qq.id, 'question', qq.question, 'options', qq.options,
               'correct_index', qq.correct_index, 'explanation', qq.explanation, 'sort_order', qq.sort_order)
             ORDER BY qq.sort_order, qq.created_at)
        FROM public.quiz_questions qq WHERE qq.quiz_id = _quiz.id), '[]'::jsonb)
  );
END
$function$;
REVOKE ALL ON FUNCTION app_private.get_lesson_quiz_for_owner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_lesson_quiz_for_owner(uuid) TO authenticated;

-- Grava o questionário inteiro de uma vez. Mantém o id do questionário (as tentativas dos alunos ficam) e troca
-- as perguntas. As mensagens de erro são lidas pela tela: comece sempre por "Questionário:".
CREATE OR REPLACE FUNCTION app_private.save_lesson_quiz(_lesson_id uuid, _quiz jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _course_id uuid := app_private.lesson_course_id(_lesson_id);
  _title text;
  _description text;
  _passing integer;
  _max integer;
  _questions jsonb;
  _q jsonb;
  _options jsonb;
  _opt jsonb;
  _clean jsonb;
  _correct integer;
  _quiz_id uuid;
  _i integer := 0;
BEGIN
  IF _course_id IS NULL OR NOT app_private.course_owned_by_caller(_course_id) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  IF _quiz IS NULL OR jsonb_typeof(_quiz) <> 'object' THEN
    RAISE EXCEPTION 'Questionário: formato inválido.' USING ERRCODE = '22023';
  END IF;

  _title := left(btrim(regexp_replace(COALESCE(_quiz ->> 'title', ''), '[[:cntrl:]]', ' ', 'g')), 120);
  IF _title = '' THEN _title := 'Questionário'; END IF;
  _description := NULLIF(left(btrim(COALESCE(_quiz ->> 'description', '')), 500), '');

  IF jsonb_typeof(_quiz -> 'passing_score') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'Questionário: informe a nota mínima.' USING ERRCODE = '22023';
  END IF;
  _passing := round((_quiz ->> 'passing_score')::numeric);
  IF _passing < 0 OR _passing > 100 THEN
    RAISE EXCEPTION 'Questionário: a nota mínima vai de 0 a 100.' USING ERRCODE = '22023';
  END IF;

  _max := CASE WHEN jsonb_typeof(_quiz -> 'max_attempts') = 'number' THEN round((_quiz ->> 'max_attempts')::numeric) ELSE 0 END;
  IF _max < 0 OR _max > 20 THEN
    RAISE EXCEPTION 'Questionário: o limite de tentativas vai de 0 (sem limite) a 20.' USING ERRCODE = '22023';
  END IF;

  _questions := _quiz -> 'questions';
  IF _questions IS NULL OR jsonb_typeof(_questions) <> 'array' OR jsonb_array_length(_questions) = 0 THEN
    RAISE EXCEPTION 'Questionário: adicione pelo menos uma pergunta.' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(_questions) > 50 THEN
    RAISE EXCEPTION 'Questionário: o limite é de 50 perguntas.' USING ERRCODE = '22023';
  END IF;

  -- Confere tudo antes de gravar qualquer coisa.
  FOR _q IN SELECT value FROM jsonb_array_elements(_questions) LOOP
    _i := _i + 1;
    IF jsonb_typeof(_q) <> 'object' OR btrim(COALESCE(_q ->> 'question', '')) = '' THEN
      RAISE EXCEPTION 'Questionário: a pergunta % está sem texto.', _i USING ERRCODE = '22023';
    END IF;
    IF length(_q ->> 'question') > 500 THEN
      RAISE EXCEPTION 'Questionário: a pergunta % passa de 500 caracteres.', _i USING ERRCODE = '22023';
    END IF;
    _options := _q -> 'options';
    IF _options IS NULL OR jsonb_typeof(_options) <> 'array' OR jsonb_array_length(_options) < 2 OR jsonb_array_length(_options) > 6 THEN
      RAISE EXCEPTION 'Questionário: a pergunta % precisa de 2 a 6 alternativas.', _i USING ERRCODE = '22023';
    END IF;
    FOR _opt IN SELECT value FROM jsonb_array_elements(_options) LOOP
      IF jsonb_typeof(_opt) <> 'string' OR btrim(_opt #>> '{}') = '' OR length(_opt #>> '{}') > 300 THEN
        RAISE EXCEPTION 'Questionário: a pergunta % tem alternativa vazia ou com mais de 300 caracteres.', _i USING ERRCODE = '22023';
      END IF;
    END LOOP;
    IF jsonb_typeof(_q -> 'correct_index') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'Questionário: marque a alternativa certa da pergunta %.', _i USING ERRCODE = '22023';
    END IF;
    _correct := (_q ->> 'correct_index')::numeric;
    IF _correct < 0 OR _correct >= jsonb_array_length(_options) OR (_q ->> 'correct_index')::numeric <> trunc((_q ->> 'correct_index')::numeric) THEN
      RAISE EXCEPTION 'Questionário: marque a alternativa certa da pergunta %.', _i USING ERRCODE = '22023';
    END IF;
    IF length(COALESCE(_q ->> 'explanation', '')) > 1000 THEN
      RAISE EXCEPTION 'Questionário: a explicação da pergunta % passa de 1000 caracteres.', _i USING ERRCODE = '22023';
    END IF;
  END LOOP;

  INSERT INTO public.quizzes (lesson_id, title, description, passing_score, max_attempts)
  VALUES (_lesson_id, _title, _description, _passing, _max)
  ON CONFLICT (lesson_id) DO UPDATE
    SET title = EXCLUDED.title, description = EXCLUDED.description,
        passing_score = EXCLUDED.passing_score, max_attempts = EXCLUDED.max_attempts, updated_at = now()
  RETURNING id INTO _quiz_id;

  DELETE FROM public.quiz_questions WHERE quiz_id = _quiz_id;

  _i := 0;
  FOR _q IN SELECT value FROM jsonb_array_elements(_questions) LOOP
    SELECT jsonb_agg(to_jsonb(btrim(o.value #>> '{}')) ORDER BY o.ordinality) INTO _clean
      FROM jsonb_array_elements(_q -> 'options') WITH ORDINALITY AS o(value, ordinality);
    INSERT INTO public.quiz_questions (quiz_id, question, options, correct_index, explanation, sort_order)
    VALUES (_quiz_id, btrim(_q ->> 'question'), _clean, (_q ->> 'correct_index')::integer,
            NULLIF(btrim(COALESCE(_q ->> 'explanation', '')), ''), _i);
    _i := _i + 1;
  END LOOP;

  RETURN app_private.get_lesson_quiz_for_owner(_lesson_id);
END
$function$;
REVOKE ALL ON FUNCTION app_private.save_lesson_quiz(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.save_lesson_quiz(uuid, jsonb) TO authenticated;

-- Apaga o questionário da aula. As perguntas e as tentativas dos alunos saem junto (cascata).
CREATE OR REPLACE FUNCTION app_private.delete_lesson_quiz(_lesson_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _course_id uuid := app_private.lesson_course_id(_lesson_id);
  _n integer;
BEGIN
  IF _course_id IS NULL OR NOT app_private.course_owned_by_caller(_course_id) THEN
    RAISE EXCEPTION 'Access denied' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.quizzes WHERE lesson_id = _lesson_id;
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n > 0;
END
$function$;
REVOKE ALL ON FUNCTION app_private.delete_lesson_quiz(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.delete_lesson_quiz(uuid) TO authenticated;

-- ───────────────────────── o que o banco já aplica ─────────────────────────
-- O construtor pergunta aqui antes de mostrar um controle. `drip` só vira true quando a política de leitura de
-- `lessons` passa a olhar `drip_days` (migration 20261219040000): sem isso o campo seria uma promessa vazia.

CREATE OR REPLACE FUNCTION app_private.get_member_area_capabilities()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'students', true,
    'insights', true,
    'quiz', true,
    'drip', EXISTS (
      SELECT 1 FROM pg_policies p
       WHERE p.schemaname = 'public' AND p.tablename = 'lessons' AND p.cmd = 'SELECT' AND p.qual ILIKE '%drip_days%')
  )
$function$;
REVOKE ALL ON FUNCTION app_private.get_member_area_capabilities() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_member_area_capabilities() TO authenticated;

-- ───────────────────────── nomes públicos (SECURITY INVOKER) ─────────────────────────
-- Mesmo padrão do resto do banco: o código privilegiado mora em app_private e o cliente chama o nome público,
-- que só repassa. Sem o GRANT de EXECUTE no app_private o wrapper falharia para `authenticated`.

CREATE OR REPLACE FUNCTION public.get_seller_course_students()
RETURNS TABLE(course_id uuid, students integer) LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $$ SELECT * FROM app_private.get_seller_course_students() $$;
REVOKE ALL ON FUNCTION public.get_seller_course_students() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_seller_course_students() TO authenticated;

CREATE OR REPLACE FUNCTION public.get_course_insights(_course_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $$ SELECT app_private.get_course_insights(_course_id) $$;
REVOKE ALL ON FUNCTION public.get_course_insights(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_course_insights(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_lesson_quiz_for_owner(_lesson_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $$ SELECT app_private.get_lesson_quiz_for_owner(_lesson_id) $$;
REVOKE ALL ON FUNCTION public.get_lesson_quiz_for_owner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_lesson_quiz_for_owner(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.save_lesson_quiz(_lesson_id uuid, _quiz jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $$ SELECT app_private.save_lesson_quiz(_lesson_id, _quiz) $$;
REVOKE ALL ON FUNCTION public.save_lesson_quiz(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_lesson_quiz(uuid, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.delete_lesson_quiz(_lesson_id uuid)
RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $$ SELECT app_private.delete_lesson_quiz(_lesson_id) $$;
REVOKE ALL ON FUNCTION public.delete_lesson_quiz(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_lesson_quiz(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_member_area_capabilities()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public', 'app_private'
AS $$ SELECT app_private.get_member_area_capabilities() $$;
REVOKE ALL ON FUNCTION public.get_member_area_capabilities() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_member_area_capabilities() TO authenticated;
