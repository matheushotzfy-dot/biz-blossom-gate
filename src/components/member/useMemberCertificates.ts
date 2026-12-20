import { useQuery } from "@tanstack/react-query";
import { readCertificates } from "@/components/member/memberApi";

/** Certificados do aluno: o menu do topo (item "Certificados") e o início usam a mesma leitura. */
export function useMemberCertificates(userId: string | undefined) {
  return useQuery({ queryKey: ["member-certs", userId], enabled: !!userId, staleTime: 60_000, retry: 1, queryFn: () => readCertificates(userId as string) });
}
