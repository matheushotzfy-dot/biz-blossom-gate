/**
 * Premiações: as peças (um popup de tela cheia, ver `Premiacoes.tsx`) e a corrida de faturamento (página).
 * A escolha vive na URL (`?tab=corrida`), então cada uma pode ser linkada e o voltar do navegador funciona:
 * abrir as peças a partir da corrida empilha um endereço, e fechar o popup volta para a corrida.
 */
import { useSearchParams } from "react-router-dom";
import { Seo } from "@/components/Seo";
import { FilterPills } from "@/components/seller-ui/FilterPills";
import Premiacoes from "./Premiacoes";
import CorridaFaturamento from "./CorridaFaturamento";

type Tab = "pecas" | "corrida";

export default function PremiacoesHub() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get("tab") === "corrida" ? "corrida" : "pecas";

  return (
    <div className="space-y-5 md:space-y-6">
      <Seo
        title={tab === "corrida" ? "Corrida de faturamento | Vemprapay" : "Premiações | Vemprapay"}
        description="Conquiste peças físicas e prêmios pelo faturamento da sua operação."
        path="/premiacoes"
        noindex
      />
      {tab === "corrida" ? (
        <>
          <FilterPills<Tab>
            label="Áreas de premiações"
            value={tab}
            onChange={(next) => setParams(next === "pecas" ? {} : { tab: next })}
            options={[
              { value: "pecas", label: "Peças" },
              { value: "corrida", label: "Corrida de faturamento" },
            ]}
          />
          <CorridaFaturamento />
        </>
      ) : (
        <Premiacoes />
      )}
    </div>
  );
}
