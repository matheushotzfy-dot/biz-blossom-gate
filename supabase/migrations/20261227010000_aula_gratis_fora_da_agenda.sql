-- Aula grátis fica fora da agenda de liberação.
-- A política de `lessons` já mostra aula `is_free` de área publicada para qualquer conta logada, na hora,
-- inclusive para quem comprou. A agenda (`get_course_release_schedule`) ainda listava essa aula como
-- "libera em N dias" para o aluno, o que contradizia o que ele vê. Agora a aula grátis não entra na agenda.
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
     AND COALESCE(l.is_free, false) = false
     AND COALESCE(l.drip_days, 0) > 0
     AND ua.granted_at + make_interval(days => l.drip_days) > now()
   ORDER BY m.sort_order, l.sort_order, l.id
$function$;
REVOKE ALL ON FUNCTION app_private.get_course_release_schedule(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.get_course_release_schedule(uuid) TO authenticated;
