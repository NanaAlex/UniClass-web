"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ConfirmacaoNaoOtima } from "@/lib/geracao";
import { criarNomes, execucaoSelecionada, type Nomes } from "@/lib/gestaoHorario";
import { encerrarFormulario, obterDadosAcademicos, obterFormularioAtual } from "@/services/administrador";
import {
  gerarHorario,
  listarExecucoes,
  listarProfessoresDaGrade,
  listarTravas,
  obterContextoGeracao,
  obterExecucao,
  publicarExecucao,
  type ContextoGeracao,
} from "@/services/horarios";
import type { Execucao, Formulario, Solicitacao, Trava, Turma } from "@/types";

export type DadosHorarios = {
  /** Formulário mais recente do administrador (GET /admin/formularios); define o período da tela. */
  formulario: Formulario | null;
  /** Período letivo da tela ("2027.1"); null quando o formulário não tem período. */
  periodo: string | null;
  /** Contexto do formulário vigente do período (null sem período). */
  contexto: ContextoGeracao | null;
  /** Execuções do período; a exibida vem com o detalhe completo (painel e grade). */
  execucoes: Execucao[];
  travas: Trava[];
  turmas: Turma[];
  nomes: Nomes;
  /**
   * Pedidos de alteração de horário (RF 3.4, RF 4.4): o backend não tem rota agregada para eles, e a
   * tela não exibe mais dados simulados. Fica vazio até existir a integração (ver relatório da correção).
   */
  solicitacoes: Solicitacao[];
};

const INTERVALO_ACOMPANHAMENTO_MS = 3000;
const periodoDoFormulario = (f: Formulario | null) => (f && /^\d{4}\.[12]$/.test(f.periodoLetivo) ? f.periodoLetivo : null);

/**
 * Tudo o que a aba Horários precisa, vindo da API real (F-03). Enquanto houver execução em
 * processamento, acompanha o status pelo backend (GET /admin/geracoes/:runId).
 */
export function useGestaoHorario(aoConcluirExecucao: (execucao: Execucao) => void, execucaoId?: string) {
  const [dados, setDados] = useState<DadosHorarios | null>(null);
  const [falhou, setFalhou] = useState(false);
  const aoConcluir = useRef(aoConcluirExecucao);
  aoConcluir.current = aoConcluirExecucao;
  const execucaoDaUrl = useRef(execucaoId);
  execucaoDaUrl.current = execucaoId;
  /** Execuções cujo detalhe (GET /admin/geracoes/:runId) já foi carregado. */
  const detalhadas = useRef(new Set<string>());

  /** Troca, na lista, a execução pelo seu detalhe completo. */
  const comDetalhe = (execucoes: Execucao[], detalhe: Execucao) => {
    detalhadas.current.add(detalhe.id);
    const existe = execucoes.some((e) => e.id === detalhe.id);
    return existe ? execucoes.map((e) => (e.id === detalhe.id ? detalhe : e)) : [detalhe, ...execucoes];
  };

  const carregar = useCallback(async () => {
    setFalhou(false);
    setDados(null);
    detalhadas.current = new Set();
    const execucaoId = execucaoDaUrl.current;
    try {
      const formulario = await obterFormularioAtual();
      const periodo = periodoDoFormulario(formulario);
      const [contexto, lista, travas, academicos, professores] = await Promise.all([
        periodo ? obterContextoGeracao(periodo) : Promise.resolve(null),
        listarExecucoes(periodo),
        periodo ? listarTravas(periodo) : Promise.resolve([]),
        obterDadosAcademicos(),
        listarProfessoresDaGrade(),
      ]);
      const selecionada = execucaoSelecionada(lista, execucaoId);
      const execucoes = selecionada ? comDetalhe(lista, await obterExecucao(selecionada.id)) : lista;
      const nomes = criarNomes(academicos.disciplinas, professores, academicos.turmas);
      // A lista de formulários do backend não traz K: vem dos dados acadêmicos reais (RN-09)
      const comK = formulario ? { ...formulario, aulasPorBloco: academicos.aulasPorBloco } : null;
      setDados({ formulario: comK, periodo, contexto, execucoes, travas, turmas: academicos.turmas, nomes, solicitacoes: [] });
    } catch {
      setFalhou(true);
    }
  }, []);

  useEffect(() => {
    carregar();
  }, [carregar]);

  // Execução escolhida na URL: carrega o detalhe dela (painel e grade) uma vez
  useEffect(() => {
    if (!dados || !execucaoId || detalhadas.current.has(execucaoId)) return;
    if (dados.execucoes.some((e) => e.id === execucaoId)) {
      detalhadas.current.add(execucaoId);
      obterExecucao(execucaoId)
        .then((detalhe) => setDados((atual) => atual && { ...atual, execucoes: comDetalhe(atual.execucoes, detalhe) }))
        .catch(() => setFalhou(true));
    }
  }, [dados, execucaoId]);

  const emProcessamento = dados?.execucoes.find((e) => e.status === "EM_PROCESSAMENTO")?.id;

  useEffect(() => {
    if (!emProcessamento) return;
    const timer = setInterval(async () => {
      try {
        const detalhe = await obterExecucao(emProcessamento);
        setDados((atual) => atual && { ...atual, execucoes: comDetalhe(atual.execucoes, detalhe) });
        if (detalhe.status !== "EM_PROCESSAMENTO") aoConcluir.current(detalhe);
      } catch {
        // Falha momentânea de rede: tenta de novo no próximo ciclo, sem inventar status
      }
    }, INTERVALO_ACOMPANHAMENTO_MS);
    return () => clearInterval(timer);
  }, [emProcessamento]);

  async function gerar(confirmarGeracaoAntecipada: boolean) {
    if (!dados?.periodo) throw new Error("O formulário vigente não tem período letivo; lance o formulário do período antes de gerar.");
    const nova = await gerarHorario({ confirmarGeracaoAntecipada, periodoLetivo: dados.periodo });
    setDados((atual) => atual && { ...atual, execucoes: comDetalhe(atual.execucoes, nova) });
    return nova;
  }

  /** Só depois da confirmação do backend a execução aparece como publicada (relida da API). */
  async function publicar(id: string, confirmacao: ConfirmacaoNaoOtima | null = null) {
    const publicada = await publicarExecucao(id, confirmacao);
    setDados((atual) => atual && { ...atual, execucoes: comDetalhe(atual.execucoes, publicada) });
  }

  async function encerrar() {
    if (!dados?.formulario) return;
    const encerrado = await encerrarFormulario(dados.formulario.id);
    const formulario = { ...encerrado, aulasPorBloco: dados.formulario.aulasPorBloco };
    const contexto = dados.periodo ? await obterContextoGeracao(dados.periodo) : null;
    setDados((atual) => atual && { ...atual, formulario, contexto });
  }

  return { dados, falhou, recarregar: carregar, gerar, publicar, encerrar };
}
