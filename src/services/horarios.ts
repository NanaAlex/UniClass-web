import { mapearExecucao, temGradeValidada, type ConfirmacaoNaoOtima, type JsonExecucao } from "@/lib/geracao";
import { chaveBloco } from "@/lib/horario";
import type {
  AcaoEdicao,
  Coordenada,
  DadosAcademicos,
  DiaSemana,
  Execucao,
  HorarioProfessor,
  NivelInteresse,
  ProfessorResumo,
  RespostaFormulario,
  StatusExecucao,
  Trava,
  Turno,
} from "@/types";
import { chamarApi, ErroApi } from "./api";
import { obterDadosAcademicos } from "./administrador";

// Geração do horário pelo motor (F-03): todas as funções chamam as rotas reais /admin/geracoes do
// backend. Nenhuma resposta é simulada: status, provas, custos, grade, travas e publicação vêm da
// API, que repete todas as verificações (RN-28, RN-68, RN-81). A tela nunca declara sucesso antes
// da confirmação do backend.

// ---- Formatos do backend --------------------------------------------------------------------

const DIA: Record<string, DiaSemana> = { SEGUNDA: "seg", TERCA: "ter", QUARTA: "qua", QUINTA: "qui", SEXTA: "sex", SABADO: "sab" };
const TURNO: Record<string, Turno> = { MANHA: "manha", TARDE: "tarde", NOITE: "noite" };
const DIA_API: Record<DiaSemana, string> = { seg: "SEGUNDA", ter: "TERCA", qua: "QUARTA", qui: "QUINTA", sex: "SEXTA", sab: "SABADO" };
const TURNO_API: Record<Turno, string> = { manha: "MANHA", tarde: "TARDE", noite: "NOITE" };

/** Tela usa "2027.1"; o backend, "2027/1" (PERIODO_VALIDO do motor). */
export const periodoParaApi = (periodo: string) => periodo.replace(".", "/");

type JsonCoordenada = { dia: string; turno: string; indice: number };
type JsonTravaRegistrada = {
  trava: { id: string; tipo: Trava["tipo"]; alvo: Record<string, unknown>; valor_fixo: Record<string, string> | null };
  acao_origem: string;
  grade_base_run_id: string;
  criada_em: string;
};
type JsonParticipante = {
  id: string;
  disciplinas_selecionadas_e_notas: { disciplina_id: string; nota: number }[];
  blocos_selecionados: JsonCoordenada[];
  notas_dia_turno: { dia: string; turno: string; nota: number }[];
};
type JsonDetalhe = JsonExecucao & { participantes?: JsonParticipante[] };
type JsonLinhaLista = {
  run_id: string;
  periodo_letivo: string;
  status: StatusExecucao;
  motivo_termino: string | null;
  grade_validada: boolean;
  grade_base_run_id: string | null;
  duracao_ms: number | null;
  iniciada_em: string;
  concluida_em: string | null;
  publicada_em: string | null;
};

/** Falha de rede (backend fora do ar) vira erro com mensagem clara; nunca um sucesso aparente. */
async function api<T>(caminho: string, opcoes: { method?: string; body?: unknown } = {}): Promise<T> {
  try {
    return await chamarApi<T>(caminho, opcoes);
  } catch (erro) {
    if (erro instanceof ErroApi) throw erro;
    throw new ErroApi(0, "Não foi possível falar com o servidor. Nada foi alterado; verifique a conexão e tente novamente.");
  }
}

const coordenada = (c: JsonCoordenada): Coordenada => ({ dia: DIA[c.dia], turno: TURNO[c.turno], indice: c.indice });
const coordenadaApi = (c: Coordenada) => ({ dia: DIA_API[c.dia], turno: TURNO_API[c.turno], indice: c.indice });

/** O detalhe (painel e grade) já veio de GET /admin/geracoes/:runId: a linha da lista tem aulasPorBloco = 0. */
export const detalheCarregado = (e: Execucao) => e.aulasPorBloco > 0;

/** Linha da lista (sem painel nem grade): o detalhe vem de obterExecucao. */
function execucaoDaLista(l: JsonLinhaLista): Execucao {
  return {
    id: l.run_id,
    periodoLetivo: l.periodo_letivo,
    status: l.status,
    iniciadaEm: l.iniciada_em,
    concluidaEm: l.concluida_em,
    publicadaEm: l.publicada_em,
    gradeBaseId: l.grade_base_run_id,
    simulada: false,
    aulasPorBloco: 0,
    snapshotHash: null,
    gradeValidada: l.grade_validada,
    painel: {
      totalTurmas: null, turmasComGradeValidada: null, professoresComAulas: null, participantes: null, professoresAtivos: null,
      respostasEnviadas: null, pendentes: null, geracaoAntecipadaConfirmada: false, custoTotal: null, parcelas: null, piorMedia: null,
      amplitude: null, duracaoSegundos: l.duracao_ms !== null ? l.duracao_ms / 1000 : null, tempoPrimeiraGradeSegundos: null,
      limiteSegundos: null, motivoTermino: l.motivo_termino, provas: null, justificativa: null, diagnosticos: [], publicavel: false,
      publicavelComCiencia: false,
    },
    grade: null,
    travasAplicadas: [],
  };
}

// ---- Contexto do período --------------------------------------------------------------------

export type ContextoGeracao = {
  periodoLetivo: string;
  /** Formulário vigente DO PERÍODO (F-02); null = não há formulário lançado para o período. */
  formularioDoPeriodo: { id: number; nome: string | null; status: string } | null;
  ativos: number;
  enviados: number;
  pendentes: ProfessorResumo[];
};

type JsonContexto = {
  periodoLetivo: string;
  formulario: { id: number; nome: string | null; status: string; periodoLetivo: string | null } | null;
  professores_ativos: number;
  respostas_enviadas: number;
  professores_pendentes: { id: string; nome: string }[];
};

/** RN-36, RN-37: ativos, respostas enviadas e pendentes do formulário vigente do período (GET /admin/geracoes/contexto). */
export async function obterContextoGeracao(periodoLetivo: string): Promise<ContextoGeracao> {
  const c = await api<JsonContexto>(`/admin/geracoes/contexto?periodoLetivo=${encodeURIComponent(periodoParaApi(periodoLetivo))}`);
  return {
    periodoLetivo: c.periodoLetivo,
    formularioDoPeriodo: c.formulario ? { id: c.formulario.id, nome: c.formulario.nome, status: c.formulario.status } : null,
    ativos: c.professores_ativos,
    enviados: c.respostas_enviadas,
    pendentes: c.professores_pendentes.map((p) => ({ id: String(p.id), nome: p.nome })),
  };
}

// ---- Execuções ------------------------------------------------------------------------------

/** GET /admin/geracoes: execuções do período (ou todas, sem período), da mais recente para a mais antiga. */
export async function listarExecucoes(periodoLetivo?: string | null): Promise<Execucao[]> {
  const filtro = periodoLetivo ? `?periodoLetivo=${encodeURIComponent(periodoParaApi(periodoLetivo))}` : "";
  const { geracoes } = await api<{ geracoes: JsonLinhaLista[] }>(`/admin/geracoes${filtro}`);
  return geracoes.map(execucaoDaLista).sort((a, b) => b.iniciadaEm.localeCompare(a.iniciadaEm));
}

/** Semestre do backend (id do banco) → número do semestre na tela (1º, 2º...). */
let semestres: Promise<Map<string, number>> | null = null;
function numerosDosSemestres(): Promise<Map<string, number>> {
  semestres ??= obterDadosAcademicos()
    .then((d) => new Map(d.semestres.map((s) => [s.id, s.numero])))
    .catch((erro) => {
      semestres = null;
      throw erro;
    });
  return semestres;
}

/** GET /admin/geracoes/:runId: painel técnico, provas, publicação e a grade canônica validada (RN-59, ET-12). */
export async function obterExecucao(id: string): Promise<Execucao> {
  const [json, numeros] = await Promise.all([api<JsonDetalhe>(`/admin/geracoes/${encodeURIComponent(id)}`), numerosDosSemestres()]);
  const execucao = mapearExecucao(json);
  if (execucao.grade) {
    execucao.grade.porTurma = execucao.grade.porTurma.map((t, i) => ({
      ...t,
      semestre: numeros.get(String(json.grade!.por_turma[i].semestre_id)) ?? t.semestre,
    }));
  }
  execucao.gradeValidada = temGradeValidada(execucao);
  participantesPorExecucao.set(execucao.id, json.participantes ?? []);
  return execucao;
}

export class ConfirmacaoGeracaoNecessaria extends Error {
  constructor(public pendentes: ProfessorResumo[]) {
    super("Há professores ativos sem resposta enviada; confirme a geração antecipada.");
    this.name = "ConfirmacaoGeracaoNecessaria";
  }
}

/**
 * POST /admin/geracoes. Com professores pendentes, o backend exige confirmação explícita (409,
 * RN-37, CA-83). A execução nasce EM_PROCESSAMENTO (202) e é concluída em segundo plano, com o prazo
 * único de 600 s; sem formulário do período, o backend recusa como ENTRADA_INVALIDA (201, F-02).
 */
export async function gerarHorario({ confirmarGeracaoAntecipada, periodoLetivo }: { confirmarGeracaoAntecipada: boolean; periodoLetivo: string }): Promise<Execucao> {
  try {
    const r = await api<{ runId: string }>("/admin/geracoes", {
      method: "POST",
      body: { periodoLetivo: periodoParaApi(periodoLetivo), ...(confirmarGeracaoAntecipada ? { confirmarGeracaoAntecipada: true } : {}) },
    });
    return await obterExecucao(r.runId);
  } catch (erro) {
    const dados = erro instanceof ErroApi ? (erro.dados as { codigo?: string; professores_pendentes?: { id: string; nome: string }[] } | null) : null;
    if (erro instanceof ErroApi && erro.status === 409 && dados?.codigo === "CONFIRMACAO_GERACAO_ANTECIPADA") {
      throw new ConfirmacaoGeracaoNecessaria((dados.professores_pendentes ?? []).map((p) => ({ id: String(p.id), nome: p.nome })));
    }
    throw erro;
  }
}

// ---- Edição (travas) ------------------------------------------------------------------------

export type DadosEdicao = Pick<DadosAcademicos, "turmas" | "disciplinas" | "estruturas"> & {
  /** Seleções dos participantes congeladas no snapshot da execução (as mesmas que a API usa). */
  respostas: RespostaFormulario[];
  semestres: DadosAcademicos["semestres"];
};

const participantesPorExecucao = new Map<string, JsonParticipante[]>();

function respostaDoSnapshot(execucaoId: string, p: JsonParticipante): RespostaFormulario {
  return {
    id: `${execucaoId}:${p.id}`,
    formularioId: "",
    professorId: String(p.id),
    enviadaEm: "",
    disponibilidade: p.blocos_selecionados.map((c) => chaveBloco(TURNO[c.turno], DIA[c.dia], c.indice)),
    interesses: p.disciplinas_selecionadas_e_notas.map((d) => ({ disciplinaId: String(d.disciplina_id), nivel: d.nota as NivelInteresse })),
    prioridadesPeriodo: Object.fromEntries(p.notas_dia_turno.map((n) => [`${TURNO[n.turno]}:${DIA[n.dia]}`, n.nota as NivelInteresse])),
    edicaoLiberada: false,
  };
}

/** Dados acadêmicos reais (GET /admin/dados) e seleções do snapshot da execução, para conferir cada gesto antes de enviá-lo. */
export async function obterDadosEdicao(execucao: Execucao): Promise<DadosEdicao> {
  const academicos = await obterDadosAcademicos();
  if (!participantesPorExecucao.has(execucao.id)) await obterExecucao(execucao.id);
  return {
    turmas: academicos.turmas,
    disciplinas: academicos.disciplinas,
    estruturas: academicos.estruturas,
    semestres: academicos.semestres,
    respostas: (participantesPorExecucao.get(execucao.id) ?? []).map((p) => respostaDoSnapshot(execucao.id, p)),
  };
}

function travaDaApi(r: JsonTravaRegistrada, numeros: Map<string, number>): Trava {
  const { trava } = r;
  const alvo = trava.alvo as Record<string, string | number>;
  const base = { id: String(trava.id), tipo: trava.tipo, origemExecucaoId: r.grade_base_run_id, acao: r.acao_origem as AcaoEdicao["acao"], criadaEm: r.criada_em };
  const c = alvo.dia ? coordenada(alvo as unknown as JsonCoordenada) : undefined;
  switch (trava.tipo) {
    case "ocupacao":
      return { ...base, turmaId: String(alvo.turma_id), coordenada: c, disciplinaId: trava.valor_fixo?.disciplina_id, professorId: trava.valor_fixo?.professor_id };
    case "vaga_turma":
      return { ...base, turmaId: String(alvo.turma_id), coordenada: c };
    case "vaga_professor":
      return { ...base, professorId: String(alvo.professor_id), coordenada: c };
    default:
      return { ...base, semestre: numeros.get(String(alvo.semestre_id)), disciplinaId: String(alvo.disciplina_id), professorId: trava.valor_fixo?.professor_id };
  }
}

/** GET /admin/geracoes/travas: travas do período (RN-50: não há travas herdadas de outro período). */
export async function listarTravas(periodoLetivo: string): Promise<Trava[]> {
  const [r, numeros] = await Promise.all([
    api<{ travas: JsonTravaRegistrada[] }>(`/admin/geracoes/travas?periodoLetivo=${encodeURIComponent(periodoParaApi(periodoLetivo))}`),
    numerosDosSemestres(),
  ]);
  return r.travas.map((t) => travaDaApi(t, numeros));
}

function corpoDaAcao(acao: AcaoEdicao, semestresDados: DadosAcademicos["semestres"]): Record<string, unknown> {
  switch (acao.acao) {
    case "bloquear_grade_turma":
      return { acao: acao.acao, turma_id: acao.turmaId };
    case "bloquear_grade_professor":
      return { acao: acao.acao, professor_id: acao.professorId };
    case "bloquear_bloco_turma":
      return { acao: acao.acao, turma_id: acao.turmaId, ...coordenadaApi(acao.coordenada) };
    case "bloquear_bloco_professor":
      return { acao: acao.acao, professor_id: acao.professorId, ...coordenadaApi(acao.coordenada) };
    case "fixar_disciplina_professor_semestre": {
      const semestre = semestresDados.find((s) => s.numero === acao.semestre);
      if (!semestre) throw new Error(`Semestre ${acao.semestre}º não encontrado nos dados do curso.`);
      return { acao: acao.acao, semestre_id: semestre.id, disciplina_id: acao.disciplinaId, professor_id: acao.professorId };
    }
    case "trocar_posicoes":
      return {
        acao: acao.acao,
        origem: { turma_id: acao.origem.turmaId, ...coordenadaApi(acao.origem) },
        destino: { turma_id: acao.destino.turmaId, ...coordenadaApi(acao.destino) },
      };
  }
}

/**
 * POST /admin/geracoes/:id/edicoes, uma ação por requisição, na ordem (a API confere cada uma numa
 * transação: RN-64, CA-185). Se uma for recusada, as anteriores já registradas continuam valendo e o
 * erro diz quantas foram gravadas: nada é apresentado como gravado sem a confirmação do backend.
 */
export async function aplicarEdicoes(execucaoId: string, acoes: AcaoEdicao[], semestresDados: DadosAcademicos["semestres"]): Promise<number> {
  let registradas = 0;
  for (const acao of acoes) {
    try {
      await api(`/admin/geracoes/${encodeURIComponent(execucaoId)}/edicoes`, { method: "POST", body: corpoDaAcao(acao, semestresDados) });
      registradas++;
    } catch (erro) {
      const motivo = erro instanceof Error ? erro.message : "Ação recusada.";
      throw new Error(registradas > 0 ? `${motivo} (${registradas} de ${acoes.length} ações já tinham sido registradas pelo servidor.)` : motivo);
    }
  }
  return registradas;
}

// ---- Publicação -----------------------------------------------------------------------------

/**
 * POST /admin/geracoes/:id/publicar. OTIMA_COMPROVADA: corpo vazio. VALIDA_NAO_OTIMA: corpo
 * { confirmacaoNaoOtima: { aceito, texto, snapshotHash } } com o texto de ciência e o hash da proposta
 * exibida (RN-81, ET-25). O backend repete todas as verificações na transação; a tela só mostra a
 * grade como publicada depois de reler a execução. O status técnico nunca muda (CA-252).
 */
export async function publicarExecucao(id: string, confirmacao: ConfirmacaoNaoOtima | null = null): Promise<Execucao> {
  await api(`/admin/geracoes/${encodeURIComponent(id)}/publicar`, { method: "POST", body: confirmacao ? { confirmacaoNaoOtima: confirmacao } : {} });
  return obterExecucao(id);
}

/** Grade vigente: a última execução publicada (de qualquer período), com o detalhe completo. */
export async function obterExecucaoVigente(): Promise<Execucao | null> {
  const publicadas = (await listarExecucoes()).filter((e) => e.publicadaEm).sort((a, b) => (b.publicadaEm ?? "").localeCompare(a.publicadaEm ?? ""));
  return publicadas[0] ? obterExecucao(publicadas[0].id) : null;
}

/** Horário do professor: projeção da grade publicada, com todas as coordenadas (RN-69, CA-190). */
export async function obterHorarioDoProfessor(professorId: string): Promise<HorarioProfessor> {
  const vigente = await obterExecucaoVigente();
  const projecao = vigente?.grade?.porProfessor.find((p) => p.professorId === professorId);
  return { posicoes: projecao?.posicoes ?? [], publicadoEm: vigente?.publicadaEm ?? null, aulasPorBloco: vigente?.aulasPorBloco ?? 2 };
}

// ---- Nomes dos professores ------------------------------------------------------------------

/** GET /admin/professores: professores vinculados ao administrador (só id e nome, para a grade). */
export async function listarProfessoresDaGrade(): Promise<ProfessorResumo[]> {
  const { professores } = await api<{ professores: { id: number; nome: string }[] }>("/admin/professores");
  return professores.map((p) => ({ id: String(p.id), nome: p.nome }));
}
