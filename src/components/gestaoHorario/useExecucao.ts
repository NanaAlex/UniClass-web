"use client";

import { useCallback, useEffect, useState } from "react";
import { criarNomes, type Nomes } from "@/lib/gestaoHorario";
import { ErroApi } from "@/services/api";
import {
  aplicarEdicoes,
  listarProfessoresDaGrade,
  listarTravas,
  obterDadosEdicao,
  obterExecucao,
  type DadosEdicao,
} from "@/services/horarios";
import type { AcaoEdicao, Execucao, ProfessorResumo, Solicitacao, Trava } from "@/types";

export type DadosExecucao = {
  execucao: Execucao;
  travas: Trava[];
  edicao: DadosEdicao;
  professores: ProfessorResumo[];
  nomes: Nomes;
  /** Pedidos de alteração de horário: sem rota agregada no backend, não são exibidos (nada simulado). */
  solicitacoes: Solicitacao[];
};

/** Uma execução real (GET /admin/geracoes/:runId), as travas do período dela e o que a edição precisa. */
export function useExecucao(execucaoId: string) {
  const [dados, setDados] = useState<DadosExecucao | null>(null);
  const [estado, setEstado] = useState<"carregando" | "pronto" | "nao_encontrada" | "falhou">("carregando");

  const carregar = useCallback(async () => {
    setEstado("carregando");
    try {
      const execucao = await obterExecucao(execucaoId);
      const [travas, edicao, professores] = await Promise.all([
        listarTravas(execucao.periodoLetivo),
        obterDadosEdicao(execucao),
        listarProfessoresDaGrade(),
      ]);
      setDados({ execucao, travas, edicao, professores, nomes: criarNomes(edicao.disciplinas, professores, edicao.turmas), solicitacoes: [] });
      setEstado("pronto");
    } catch (erro) {
      setEstado(erro instanceof ErroApi && erro.status === 404 ? "nao_encontrada" : "falhou");
    }
  }, [execucaoId]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  /**
   * Envia as ações à API (que repete as conferências) e relê as travas do período: devolve só as que
   * o servidor de fato criou.
   */
  async function registrar(acoes: AcaoEdicao[]) {
    if (!dados) return [];
    const antes = new Set(dados.travas.map((t) => t.id));
    let falha: unknown = null;
    try {
      await aplicarEdicoes(execucaoId, acoes, dados.edicao.semestres);
    } catch (erro) {
      falha = erro;
    }
    // Mesmo com recusa no meio, a tela passa a mostrar o que o servidor gravou
    const travas = await listarTravas(dados.execucao.periodoLetivo);
    setDados((atual) => atual && { ...atual, travas });
    if (falha) throw falha;
    return travas.filter((t) => !antes.has(t.id));
  }

  return { dados, estado, recarregar: carregar, registrar };
}
