"use client";

import { useEffect, useId, useState } from "react";
import { Botao } from "@/components/ui/Botao";
import { Modal } from "@/components/ui/Modal";
import { nomesNivel, TEXTO_CIENCIA_NAO_OTIMA } from "@/lib/geracao";
import type { Execucao } from "@/types";
import estilos from "./GestaoHorario.module.css";

type ModalPublicacaoNaoOtimaProps = {
  execucao: Execucao | null;
  aoFechar: () => void;
  aoConfirmar: (execucao: Execucao) => Promise<void>;
};

/**
 * RN-81, CA-248, CA-250 (aditivo v2.8): publicação excepcional de grade VALIDA_NAO_OTIMA. Mostra
 * que a otimalidade não foi comprovada, os níveis comprovados e pendentes, e exige um ato afirmativo
 * separado (marcar a ciência e usar o botão próprio). Sem a marcação, nada é enviado; cancelar não
 * publica. O status continua VALIDA_NAO_OTIMA depois de publicada.
 */
export function ModalPublicacaoNaoOtima({ execucao, aoFechar, aoConfirmar }: ModalPublicacaoNaoOtimaProps) {
  const [ciente, setCiente] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const idCiencia = useId();

  // Cada abertura começa sem ciência: o consentimento nunca é herdado (CA-250)
  useEffect(() => setCiente(false), [execucao?.id]);

  const provas = execucao?.painel.provas ?? [];
  const comprovados = provas.filter((p) => p.comprovado).map((p) => nomesNivel[p.nivel]);
  const pendentes = provas.filter((p) => !p.comprovado).map((p) => nomesNivel[p.nivel]);

  async function confirmar() {
    if (!execucao || !ciente) return;
    setConfirmando(true);
    try {
      await aoConfirmar(execucao);
    } catch {
      // O aviso de erro já foi mostrado; o modal continua aberto
    } finally {
      setConfirmando(false);
    }
  }

  return (
    <Modal
      aberto={execucao !== null}
      aoFechar={aoFechar}
      titulo="Publicar grade sem ótimo comprovado?"
      descricao="A grade é completa e foi aprovada pela validação independente, mas a otimalidade completa não foi comprovada no prazo de 600 segundos. Pode existir uma distribuição de preferências melhor."
      rodape={
        <>
          <Botao variante="secundario" onClick={aoFechar} disabled={confirmando}>
            Cancelar
          </Botao>
          <Botao onClick={confirmar} carregando={confirmando} disabled={!ciente}>
            Publicar mesmo assim
          </Botao>
        </>
      }
    >
      <div className={estilos.cienciaNaoOtima}>
        <p>
          <strong>Status técnico:</strong> Válida, sem prova de ótimo. Ele continua assim depois da publicação.
        </p>
        <p>
          <strong>Níveis comprovados:</strong> {comprovados.length ? comprovados.join("; ") : "nenhum"}.
        </p>
        <p>
          <strong>Níveis não comprovados:</strong> {pendentes.length ? pendentes.join("; ") : "nenhum"}.
        </p>
        <label htmlFor={idCiencia} className={estilos.caixaCiencia}>
          <input id={idCiencia} type="checkbox" checked={ciente} onChange={(e) => setCiente(e.target.checked)} />
          <span>{TEXTO_CIENCIA_NAO_OTIMA}</span>
        </label>
      </div>
    </Modal>
  );
}
