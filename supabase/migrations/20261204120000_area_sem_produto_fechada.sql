-- Área de membros publicada SEM produto vinculado ficava aberta para qualquer conta logada: a área, os módulos,
-- todas as aulas (com o link do vídeo) e os comentários. O painel diz ao seller o contrário ("sem um produto, a compra
-- não libera acesso à área"), então isso era vazamento, não recurso. Agora só entram o dono, o admin e quem tem acesso
-- ativo em user_access. Aula marcada como grátis de área publicada continua visível, como antes.
-- Já aplicado em produção; repetir não muda nada.

DROP POLICY IF EXISTS "Published courses visible" ON public.courses;

DROP POLICY IF EXISTS "View modules of accessible courses" ON public.modules;
CREATE POLICY "View modules of accessible courses" ON public.modules FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM public.courses c
     WHERE c.id = modules.course_id
       AND (c.user_id = auth.uid()
         OR app_private.has_role(auth.uid(), 'admin'::app_role)
         OR (c.is_published = true AND EXISTS (
              SELECT 1 FROM public.user_access ua
               WHERE ua.course_id = c.id AND ua.user_id = auth.uid() AND ua.status = 'active')))
  )
);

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
               WHERE ua.course_id = c.id AND ua.user_id = auth.uid() AND ua.status = 'active')))
  )
);

DROP POLICY IF EXISTS "View comments of accessible lessons" ON public.lesson_comments;
CREATE POLICY "View comments of accessible lessons" ON public.lesson_comments FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM public.lessons l JOIN public.modules m ON m.id = l.module_id JOIN public.courses c ON c.id = m.course_id
     WHERE l.id = lesson_comments.lesson_id
       AND (c.user_id = auth.uid()
         OR app_private.has_role(auth.uid(), 'admin'::app_role)
         OR (c.is_published = true AND EXISTS (
              SELECT 1 FROM public.user_access ua
               WHERE ua.course_id = c.id AND ua.user_id = auth.uid() AND ua.status = 'active')))
  )
);
