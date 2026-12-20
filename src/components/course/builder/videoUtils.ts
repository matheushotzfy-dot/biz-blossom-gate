// A área do aluno (`components/member/LessonMaterials.tsx`) importa `formatFileSize` daqui: mantenha o nome.
export function formatFileSize(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1).replace(".", ",")} KB`;
  if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1).replace(".", ",")} MB`;
  return `${(bytes / 1073741824).toFixed(2).replace(".", ",")} GB`;
}

// Uma classificação só de vídeo para o seller e o aluno: src/lib/videoUrl.ts.
export { describeVideo, isValidVideoLink } from "@/lib/videoUrl";
export { courseContentPathFromUrl } from "@/lib/courseFiles";
