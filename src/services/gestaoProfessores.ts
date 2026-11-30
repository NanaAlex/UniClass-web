import { aulasDoBloco, chaveBloco, rotuloTurma } from "@/lib/horario";
import type {
  BlocoGrade,
  ChaveBloco,
  DiaSemana,
  Disciplina,
  EstruturaTurno,
  Formulario,
  HorarioProfessor,
  NivelInteresse,
  ProfessorComSituacao,
  RespostaFormulario,
  Solicitacao,
  StatusSolicitacao,
  Turno,
} from "@/types";
import { obterDadosAcademicos, obterFormularioAtual, urlFotoProfessor } from "./administrador";
import { chamarApi, ErroApi } from "./api";
import { ErroNaoEncontrado } from "./simulacao";

/*
   Aba Professores do administrador ligada ao back (CU-005, CU-007 a CU-011)
   Mesmo padrão de services/administrador.ts (Adapter, ADR 010): cada
   função chama a rota e converte para ProfessorComSituacao, o formato
   que as telas já usam. services/professores.ts (mocks) continua para
   a tela Horários, que ainda usa ids simulados.
*/

/*
   Formatos que o back devolve
   Datas em "AAAA-MM-DDTHH:MM:SS", horário de Brasília.
*/
type ProfessorApi = {
  id: number;
  nome: string;
  email: string;
  ativo: boolean;
  dataVinculo: string | null;
  dataResposta: string | null;
  /** Informados pelo professor na tela de perfil (task 20); null se ele não informou. */
  telefone: string | null;
  /** Resumo da foto (muda quando ela muda); a imagem vem de /admin/professores/:id/foto. */
  fotoVersao: string | null;
  respostaPendente: boolean;
  solicitouAlteracaoFormulario: boolean;
  solicitouAlteracaoHorario: boolean;
};

type ConviteApi = {
  idConvite: number;
  email: string;
  tipo: "CRIACAO_CONTA" | "VINCULO";
  dataEnvio: string;
  dataExpiracao: string;
};

type ResultadoConviteApi = { email: string; enviado: boolean; tipo?: ConviteApi["tipo"]; error?: string };

const deBrasilia = (dataHora: string) => `${dataHora}-03:00`;

/*
   Id do convidado na tela: "convite-" + e-mail em base64url.
   O id_convite do back muda a cada reenvio; o e-mail não, então o
   perfil aberto continua o mesmo depois de "Reenviar convite".
*/
const PREFIXO_CONVITE = "convite-";

function idDoConvite(email: string) {
  const bytes = new TextEncoder().encode(email);
  const base64 = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
  return PREFIXO_CONVITE + base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function emailDoConvite(id: string): string | null {
  if (!id.startsWith(PREFIXO_CONVITE)) return null;
  try {
    const base64 = id.slice(PREFIXO_CONVITE.length).replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/*
   Back -> front
   Áreas não existem no banco (fora desta task).
   A versão da foto entra na URL: o back manda a imagem com cache longo,
   então a URL muda quando o professor troca a foto.
   Os pedidos abertos vêm como indicadores; a tela só confere "> 0".
*/
function deProfessor(professor: ProfessorApi): ProfessorComSituacao {
  return {
    id: String(professor.id),
    nome: professor.nome,
    email: professor.email,
    telefone: professor.telefone ?? undefined,
    fotoUrl: urlFotoProfessor(professor.id, professor.fotoVersao),
    statusConta: professor.ativo ? "ativa" : "desativada",
    areas: [],
    criadoEm: professor.dataVinculo ? deBrasilia(professor.dataVinculo) : "",
    formularioRespondidoEm: professor.dataResposta ? deBrasilia(professor.dataResposta) : null,
    respostaPendente: professor.respostaPendente,
    pedidosAbertos: {
      horario: professor.solicitouAlteracaoHorario ? 1 : 0,
      formulario: professor.solicitouAlteracaoFormulario ? 1 : 0,
    },
  };
}

/** Convidado sem nome: de quem já tem conta, o nome só aparece depois do aceite (RF 6.4). */
function deConvite(convite: ConviteApi): ProfessorComSituacao {
  return {
    id: idDoConvite(convite.email),
    nome: "",
    email: convite.email,
    statusConta: "convidado",
    areas: [],
    criadoEm: deBrasilia(convite.dataEnvio),
    formularioRespondidoEm: null,
    respostaPendente: false,
    pedidosAbertos: { horario: 0, formulario: 0 },
  };
}

/** RF 8.2: professores vinculados e convites pendentes. Busca e filtros (RF 8.3, RF 8.4) continuam na tela. */
export async function listarProfessores(): Promise<ProfessorComSituacao[]> {
  const { professores, convites } = await chamarApi<{ professores: ProfessorApi[]; convites?: ConviteApi[] }>(
    "/admin/professores",
  );
  return [...professores.map(deProfessor), ...(convites ?? []).map(deConvite)];
}

/** RF 8.6 (CU-011). O convidado não tem rota própria: vem da lista. */
export async function obterProfessor(id: string): Promise<ProfessorComSituacao> {
  const email = emailDoConvite(id);
  if (email !== null) {
    const convidado = (await listarProfessores()).find((p) => p.id === id);
    if (!convidado) throw new ErroNaoEncontrado("Professor", id);
    return convidado;
  }

  if (!/^[1-9]\d*$/.test(id)) throw new ErroNaoEncontrado("Professor", id);
  try {
    const { professor } = await chamarApi<{ professor: ProfessorApi }>(`/admin/professores/${id}`);
    return deProfessor(professor);
  } catch (erro) {
    if (erro instanceof ErroApi && erro.status === 404) throw new ErroNaoEncontrado("Professor", id);
    throw erro;
  }
}

/** RF 8.10 / RF 1.8 (CU-008) */
export async function alterarStatusConta(id: string, ativa: boolean): Promise<ProfessorComSituacao> {
  await chamarApi(`/admin/professores/${id}/status`, { method: "PUT", body: { ativo: ativa } });
  return obterProfessor(id);
}

export type ResultadoConvite = { professor: ProfessorComSituacao; jaTinhaConta: boolean };
export type ConviteRecusado = { email: string; motivo: string };
export type ResultadoConvites = { enviados: ResultadoConvite[]; recusados: ConviteRecusado[] };

/**
 * RF 8.1, RF 1.13 (CU-005, CU-007): quem já tem conta recebe convite de vínculo.
 * Com todos recusados, o back responde 400 e o erro traz o motivo.
 */
export async function convidarProfessores(emails: string[]): Promise<ResultadoConvites> {
  const { resultados } = await chamarApi<{ resultados: ResultadoConviteApi[] }>("/admin/convites", {
    method: "POST",
    body: { emails },
  });
  const agora = new Date().toISOString();
  return {
    enviados: resultados
      .filter((r) => r.enviado)
      .map((r) => ({
        jaTinhaConta: r.tipo === "VINCULO",
        professor: { ...deConvite({ idConvite: 0, email: r.email, tipo: "CRIACAO_CONTA", dataEnvio: "", dataExpiracao: "" }), criadoEm: agora },
      })),
    recusados: resultados.filter((r) => !r.enviado).map((r) => ({ email: r.email, motivo: r.error ?? "Não enviado" })),
  };
}

/** RF 5.9: um novo convite para o mesmo e-mail invalida o anterior (RNF 8). */
export async function reenviarConvite(id: string): Promise<void> {
  const email = emailDoConvite(id);
  if (email === null) throw new ErroNaoEncontrado("Convite", id);
  await chamarApi("/admin/convites", { method: "POST", body: { emails: [email] } });
}

/*
   Abas do perfil: Formulário (CU-012, RF 8.7) e Solicitações (RF 8.9)
*/
const DIAS: Record<string, DiaSemana> = {
  SEGUNDA: "seg",
  TERCA: "ter",
  QUARTA: "qua",
  QUINTA: "qui",
  SEXTA: "sex",
  SABADO: "sab",
};

const TURNOS: Record<string, Turno> = { MANHA: "manha", TARDE: "tarde", NOITE: "noite" };

const STATUS: Record<string, StatusSolicitacao> = {
  PENDENTE: "pendente",
  APROVADA: "aprovada",
  REJEITADA: "rejeitada",
};

type RespostaApi = {
  status: "ENVIADA" | "LIBERADA_PARA_ALTERACAO";
  dataEnvio: string;
  disponibilidades: { diaSemana: string; turno: string; posicao: number; disponivel: boolean }[];
  preferenciasTurno: { diaSemana: string; turno: string; nota: number }[];
  interesses: { idMateria: number; nota: number }[];
};

type SolicitacoesApi = {
  formulario: {
    id: number;
    motivo: string;
    status: string;
    dataSolicitacao: string;
    dataAnalise: string | null;
    resposta: string | null;
  }[];
  horario: {
    id: number;
    aula: {
      materia: string;
      dia: string;
      turno: string;
      posicao: number;
      turma: { nome: string; numeroSemestre: number };
    } | null;
    motivo: string;
    dataEnvio: string;
    dataLeitura: string | null;
    resposta: string | null;
  }[];
};

/*
   Disponibilidade por aula (back) -> blocos selecionados (tela), como em
   services/professor.ts: o bloco i reúne as aulas ((i−1)·K+1) a i·K do turno
   (posição = aula contando o turno inteiro). RN-11, RN-16: o bloco só conta
   como selecionado se TODAS as suas K aulas estiverem disponíveis naquele dia,
   a mesma regra do snapshot do motor (snapshotMysql). Seleção parcial não vira bloco.
*/
function blocosDisponiveis(disponibilidades: RespostaApi["disponibilidades"], K: number): ChaveBloco[] {
  if (K <= 0) return [];
  const contagem = new Map<ChaveBloco, number>();
  for (const item of disponibilidades) {
    if (!item.disponivel) continue;
    const chave = chaveBloco(TURNOS[item.turno], DIAS[item.diaSemana], Math.ceil(item.posicao / K));
    contagem.set(chave, (contagem.get(chave) ?? 0) + 1);
  }
  return Array.from(contagem).filter(([, n]) => n === K).map(([chave]) => chave);
}

/** Resposta do back -> RespostaFormulario (mesmas chaves de bloco "noite:seg:2" da área do professor). */
function converterResposta(resposta: RespostaApi, formularioId: string, professorId: string, K: number): RespostaFormulario {
  return {
    id: formularioId,
    formularioId,
    professorId,
    enviadaEm: resposta.dataEnvio,
    disponibilidade: blocosDisponiveis(resposta.disponibilidades, K),
    interesses: resposta.interesses.map((item) => ({
      disciplinaId: String(item.idMateria),
      nivel: item.nota as NivelInteresse,
    })),
    prioridadesPeriodo: Object.fromEntries(
      resposta.preferenciasTurno.map((item) => [`${TURNOS[item.turno]}:${DIAS[item.diaSemana]}`, item.nota as NivelInteresse]),
    ),
    edicaoLiberada: resposta.status === "LIBERADA_PARA_ALTERACAO",
  };
}

export type RespostaDoProfessor = {
  formulario: Formulario;
  resposta: RespostaFormulario | null;
  disciplinas: Disciplina[];
};

/**
 * RF 8.7 (CU-012): resposta ao formulário mais recente do admin, com a grade e as
 * disciplinas da aba Dados (o formulário cobre o curso inteiro). Sem formulário
 * lançado, a aba mostra "Formulário ainda não publicado"; sem resposta, os avisos dela.
 */
export async function obterRespostaDoProfessor(professorId: string): Promise<RespostaDoProfessor> {
  const [atual, dados] = await Promise.all([obterFormularioAtual(), obterDadosAcademicos()]);
  const disciplinas = dados.disciplinas;
  // EstruturaTurno.blocos é a quantidade de blocos ordinais do turno (RN-10)
  const estruturas = dados.estruturas.filter((e) => e.dias.length > 0 && e.blocos > 0);
  const agora = new Date().toISOString();
  // K vem dos dados acadêmicos: a lista de formulários do back não o traz (RN-09)
  const K = dados.aulasPorBloco;

  const formulario: Formulario = atual
    ? { ...atual, estruturas, aulasPorBloco: K, disciplinaIds: disciplinas.map((d) => d.id) }
    : { id: "", nome: "", periodoLetivo: "—", edicao: 0, status: "rascunho", inicio: agora, fim: agora, aulasPorBloco: K, estruturas, disciplinaIds: [] };

  // Convidado ainda não tem conta, então não tem resposta
  if (!atual || !/^[1-9]\d*$/.test(professorId)) return { formulario, resposta: null, disciplinas };

  try {
    const resposta = await chamarApi<RespostaApi>(
      `/admin/professores/${professorId}/formularios/${atual.id}/resposta`,
    );
    return { formulario, resposta: converterResposta(resposta, atual.id, professorId, K), disciplinas };
  } catch (erro) {
    // CU-012 A1: 404 = o professor não respondeu este formulário
    if (erro instanceof ErroApi && erro.status === 404) return { formulario, resposta: null, disciplinas };
    throw erro;
  }
}

/*
   Os pedidos vêm de duas tabelas com ids próprios: o id da tela leva o
   tipo ("formulario-12", "horario-5") para não repetir.
*/
const numeroDoPedido = (solicitacao: Solicitacao) => solicitacao.id.slice(solicitacao.tipo.length + 1);

/** RF 8.9: pedidos de alteração do formulário e do horário feitos pelo professor. */
export async function listarSolicitacoesDoProfessor(professorId: string): Promise<Solicitacao[]> {
  if (!/^[1-9]\d*$/.test(professorId)) return []; // convidado

  // K situa a aula citada no seu bloco ordinal (⌈posição/K⌉); sem K, o pedido fica sem bloco, nunca com um presumido
  const [{ formulario, horario }, dados] = await Promise.all([
    chamarApi<SolicitacoesApi>(`/admin/professores/${professorId}/solicitacoes`),
    obterDadosAcademicos(),
  ]);
  const K = dados.aulasPorBloco;
  const professor = { id: professorId, nome: "" }; // a aba não mostra o nome

  return [
    ...formulario.map(
      (pedido): Solicitacao => ({
        id: `formulario-${pedido.id}`,
        tipo: "formulario",
        status: STATUS[pedido.status] ?? "pendente",
        professor,
        descricao: pedido.motivo,
        criadaEm: pedido.dataSolicitacao,
        respondidaEm: pedido.dataAnalise ?? undefined,
        resposta: pedido.resposta ?? undefined,
      }),
    ),
    ...horario.map(
      (pedido): Solicitacao => ({
        id: `horario-${pedido.id}`,
        tipo: "horario",
        status: "pendente", // descritivo (RF 3.4): o que muda é a leitura
        professor,
        descricao: pedido.motivo,
        criadaEm: pedido.dataEnvio,
        lidaEm: pedido.dataLeitura ?? undefined,
        resposta: pedido.resposta ?? undefined,
        aula: pedido.aula && K > 0
          ? {
              dia: DIAS[pedido.aula.dia],
              turno: TURNOS[pedido.aula.turno],
              indice: Math.ceil(pedido.aula.posicao / K),
              disciplina: pedido.aula.materia,
              turma: rotuloTurma({
                id: "",
                nome: pedido.aula.turma.nome,
                semestre: pedido.aula.turma.numeroSemestre,
                turno: TURNOS[pedido.aula.turno],
              }),
            }
          : undefined,
      }),
    ),
  ];
}

/** RF 9.6 (CU-037): aprovar libera a resposta para um novo envio; a resposta é opcional nas duas decisões (sem ela, o back manda a mensagem padrão). */
export async function responderSolicitacao(
  solicitacao: Solicitacao,
  decisao: "aprovada" | "rejeitada",
  resposta: string,
): Promise<Solicitacao> {
  // O back devolve a mensagem que gravou para o professor (a padrão, se veio sem texto): a tela mostra a mesma depois de recarregar
  const { resposta: mensagem } = await chamarApi<{ resposta?: string }>(`/admin/solicitacoes/formulario/${numeroDoPedido(solicitacao)}`, {
    method: "PUT",
    body: { decisao: decisao === "aprovada" ? "APROVADA" : "REJEITADA", resposta },
  });
  return { ...solicitacao, status: decisao, respondidaEm: new Date().toISOString(), resposta: mensagem ?? (resposta.trim() || undefined) };
}

/** RF 9.5, RF 3.4: o pedido de horário não tem aceite; o admin o marca como lido. */
export async function marcarComoLida(solicitacao: Solicitacao, resposta: string): Promise<Solicitacao> {
  await chamarApi(`/admin/solicitacoes/horario/${numeroDoPedido(solicitacao)}/lida`, {
    method: "PUT",
    body: { resposta },
  });
  return { ...solicitacao, lidaEm: new Date().toISOString(), resposta: resposta.trim() || undefined };
}

/*
   Aba Horário do perfil (CU-013, RF 8.8)
*/
type AulaApi = {
  idAula: number;
  idGeracao: number;
  geradaEm: string;
  numeroSemestre: number;
  idTurma: number;
  turma: string;
  idMateria: number;
  materia: string;
  aulasPorSemana: number;
  qtdProfessores: number;
  dia: string;
  turno: string;
  posicao: number;
  bloqueada: boolean;
};

/*
   Aulas do back -> blocos da grade (RN-10), a mesma conversão de
   services/professor.ts: o índice do bloco de uma aula é ⌈posição/K⌉, e
   aulas do mesmo dia, turno e bloco formam um bloco só.
*/
function blocosDasAulas(aulas: AulaApi[], K: number, professorId: string): BlocoGrade[] {
  const blocos = new Map<string, BlocoGrade>();
  for (const aula of aulas) {
    const indice = Math.ceil(aula.posicao / K);
    const chave = `${aula.dia}|${aula.turno}|${indice}`;
    if (blocos.has(chave)) continue;
    blocos.set(chave, {
      dia: DIAS[aula.dia],
      turno: TURNOS[aula.turno],
      indice,
      aulas: aulasDoBloco(K, indice),
      turmaId: String(aula.idTurma),
      disciplinaId: String(aula.idMateria),
      professorId,
      travas: [],
    });
  }
  return Array.from(blocos.values());
}

export type HorarioDoProfessor = { horario: HorarioProfessor; estruturas: EstruturaTurno[] };

/**
 * RF 8.8: em cada semestre, a prévia (inclusive a ainda oculta para o professor) ou,
 * sem prévia, o definitivo. A grade usa os dias e blocos da aba Dados.
 */
export async function obterHorarioDoProfessor(professorId: string): Promise<HorarioDoProfessor> {
  const comAulas = /^[1-9]\d*$/.test(professorId); // convidado não tem aulas

  const [horario, dados] = await Promise.all([
    comAulas
      ? chamarApi<{ previa: AulaApi[]; definitivo: AulaApi[] }>(`/admin/professores/${professorId}/horario`)
      : Promise.resolve({ previa: [], definitivo: [] }),
    obterDadosAcademicos(),
  ]);
  const estruturas = dados.estruturas.filter((e) => e.dias.length > 0 && e.blocos > 0);
  const K = dados.aulasPorBloco;

  const semestresComPrevia = new Set(horario.previa.map((aula) => aula.numeroSemestre));
  const aulas = [
    ...horario.previa,
    ...horario.definitivo.filter((aula) => !semestresComPrevia.has(aula.numeroSemestre)),
  ];
  if (aulas.length === 0 || K <= 0) return { horario: { posicoes: [], publicadoEm: null, aulasPorBloco: K }, estruturas };

  return {
    horario: {
      posicoes: blocosDasAulas(aulas, K, professorId),
      publicadoEm: aulas.map((aula) => aula.geradaEm).sort().at(-1) ?? null,
      aulasPorBloco: K,
    },
    estruturas,
  };
}
