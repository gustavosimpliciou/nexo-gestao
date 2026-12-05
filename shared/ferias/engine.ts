/**
 * Motor de cálculo do módulo Controle de Férias (NEXO DP).
 *
 * Reproduz as fórmulas da planilha Controle_de_Ferias.xlsx:
 *  - Colaboradores!G  início do período concessivo  (DATE/EDATE)
 *  - Colaboradores!H  limite para gozo              EDATE(G;12) − 1
 *  - Colaboradores!J  dias gozados                  SUMIFS(..., fim <= ref, G <= início <= H, aprovação <> Reprovada)
 *  - Colaboradores!K  dias agendados                SUMIFS(..., fim >  ref, ...)
 *  - Colaboradores!L  saldo a programar             MAX(0; I − J − K)
 *  - Colaboradores!M  dias até o limite             H − ref
 *  - Colaboradores!N  status
 *  - Férias!G/I       duração e situação do lançamento
 *  - Calendário       interseção de cada lançamento com cada mês
 * Todas as telas, o importador e os testes usam estas funções.
 */
import { type ISODate, addDays, diffDays, edate, eomonth, isValidISODate, makeDate, parseISO, yearOf } from '../dates';

export const APROVACOES = ['Aprovada', 'Aguardando', 'Reprovada'] as const;
export type Aprovacao = (typeof APROVACOES)[number];

export const SITUACOES = ['Em andamento', 'Agendada', 'Concluída', 'Reprovada'] as const;
export type Situacao = (typeof SITUACOES)[number];

export const STATUS = ['Crítico', 'Atenção', 'Pendente', 'Programado', 'Quitado', 'Em aquisição'] as const;
export type StatusColaborador = (typeof STATUS)[number];

export interface FeriasParametros {
  diasDireito: number;
  limiteAtencao: number;
  limiteCritico: number;
}

/** Parâmetros iniciais do modelo (aba Config). */
export const PARAMETROS_PADRAO: FeriasParametros = { diasDireito: 30, limiteAtencao: 90, limiteCritico: 30 };

/** Primeira data aceita pela validação de dados da planilha (série 18264). */
export const DATA_MINIMA = '1950-01-01';

export interface ColaboradorFerias {
  id: number;
  codigo: string;
  nome: string;
  departamento: string;
  cargo: string;
  dataAdmissao: ISODate;
}

export interface LancamentoFerias {
  id: number;
  colaboradorId: number;
  dataInicio: ISODate;
  dataFim: ISODate;
  aprovacao: Aprovacao;
  observacoes: string;
}

export interface FeriasDataset {
  parametros: FeriasParametros;
  departamentos: string[];
  colaboradores: ColaboradorFerias[];
  lancamentos: LancamentoFerias[];
}

export type Classificacao = 'gozado' | 'agendado' | 'fora do período' | 'reprovada';

export interface ResultadoColaborador {
  inicioPeriodo: ISODate | null;
  limiteGozo: ISODate | null;
  diasDireito: number | null;
  diasGozados: number;
  diasAgendados: number;
  saldoAProgramar: number | null;
  diasAteLimite: number | null;
  status: StatusColaborador;
  emFeriasNaReferencia: boolean;
  composicao: { lancamentoId: number; dias: number; classificacao: Classificacao }[];
}

/** Duração em dias corridos: fim − início + 1. */
export function duracaoDias(inicio: ISODate, fim: ISODate): number {
  return diffDays(fim, inicio) + 1;
}

/** Situação calculada do lançamento (Férias!I), na ordem de prioridade da planilha. */
export function situacaoLancamento(l: Pick<LancamentoFerias, 'dataInicio' | 'dataFim' | 'aprovacao'>, ref: ISODate): Situacao {
  if (l.aprovacao === 'Reprovada') return 'Reprovada';
  if (l.dataFim < ref) return 'Concluída';
  if (l.dataInicio <= ref) return 'Em andamento';
  return 'Agendada';
}

/**
 * Período concessivo corrente (Colaboradores!G e H).
 * Retorna null enquanto a pessoa não completou 12 meses (status "Em aquisição").
 */
export function periodoConcessivo(admissao: ISODate, ref: ISODate): { inicio: ISODate; limite: ISODate } | null {
  if (edate(admissao, 12) > ref) return null;
  const { m, d } = parseISO(admissao);
  const anoRef = yearOf(ref);
  const ano = makeDate(anoRef, m, d) > ref ? anoRef - 1 : anoRef;
  const inicio = makeDate(ano, m, d);
  const limite = addDays(edate(inicio, 12), -1);
  return { inicio, limite };
}

export function calcularColaborador(
  colaborador: Pick<ColaboradorFerias, 'dataAdmissao'>,
  lancamentos: LancamentoFerias[],
  p: FeriasParametros,
  ref: ISODate,
): ResultadoColaborador {
  const emFerias = lancamentos.some((l) => situacaoLancamento(l, ref) === 'Em andamento');
  const periodo = periodoConcessivo(colaborador.dataAdmissao, ref);
  const composicao: ResultadoColaborador['composicao'] = [];

  if (!periodo) {
    for (const l of lancamentos) {
      composicao.push({
        lancamentoId: l.id,
        dias: duracaoDias(l.dataInicio, l.dataFim),
        classificacao: l.aprovacao === 'Reprovada' ? 'reprovada' : 'fora do período',
      });
    }
    return {
      inicioPeriodo: null,
      limiteGozo: null,
      diasDireito: null,
      diasGozados: 0,
      diasAgendados: 0,
      saldoAProgramar: null,
      diasAteLimite: null,
      status: 'Em aquisição',
      emFeriasNaReferencia: emFerias,
      composicao,
    };
  }

  let gozados = 0;
  let agendados = 0;
  for (const l of lancamentos) {
    const dias = duracaoDias(l.dataInicio, l.dataFim);
    let classificacao: Classificacao;
    if (l.aprovacao === 'Reprovada') classificacao = 'reprovada';
    else if (l.dataInicio < periodo.inicio || l.dataInicio > periodo.limite) classificacao = 'fora do período';
    else if (l.dataFim <= ref) {
      // Regra da planilha: o lançamento inteiro conta como gozado quando termina até a referência.
      gozados += dias;
      classificacao = 'gozado';
    } else {
      // Fim posterior à referência: o lançamento inteiro conta como agendado, mesmo se já começou.
      agendados += dias;
      classificacao = 'agendado';
    }
    composicao.push({ lancamentoId: l.id, dias, classificacao });
  }

  const saldo = Math.max(0, p.diasDireito - gozados - agendados);
  const diasAteLimite = diffDays(periodo.limite, ref);
  let status: StatusColaborador;
  if (gozados >= p.diasDireito) status = 'Quitado';
  else if (saldo <= 0) status = 'Programado';
  else if (diasAteLimite <= p.limiteCritico) status = 'Crítico';
  else if (diasAteLimite <= p.limiteAtencao) status = 'Atenção';
  else status = 'Pendente';

  return {
    inicioPeriodo: periodo.inicio,
    limiteGozo: periodo.limite,
    diasDireito: p.diasDireito,
    diasGozados: gozados,
    diasAgendados: agendados,
    saldoAProgramar: saldo,
    diasAteLimite,
    status,
    emFeriasNaReferencia: emFerias,
    composicao,
  };
}

/** Dias de um lançamento dentro de um mês (interseção real entre os intervalos). */
export function diasNoMes(l: Pick<LancamentoFerias, 'dataInicio' | 'dataFim'>, ano: number, mes: number): number {
  const inicioMes = makeDate(ano, mes, 1);
  const fimMes = eomonth(inicioMes);
  if (l.dataInicio > fimMes || l.dataFim < inicioMes) return 0;
  const a = l.dataInicio > inicioMes ? l.dataInicio : inicioMes;
  const b = l.dataFim < fimMes ? l.dataFim : fimMes;
  return diffDays(b, a) + 1;
}

export interface ColaboradorCalculado extends ColaboradorFerias, ResultadoColaborador {}

export interface LancamentoCalculado extends LancamentoFerias {
  codigo: string;
  nome: string;
  departamento: string;
  dias: number;
  situacao: Situacao;
}

export interface ResumoDepartamento {
  departamento: string;
  colaboradores: number;
  diasGozados: number;
  diasAgendados: number;
  saldoAProgramar: number;
  foraDaLista: boolean;
}

export interface FeriasResultado {
  referencia: ISODate;
  parametros: FeriasParametros;
  departamentos: string[];
  colaboradores: ColaboradorCalculado[];
  lancamentos: LancamentoCalculado[];
  kpis: {
    colaboradores: number;
    deFerias: number;
    agendadas: number;
    criticos: number;
    atencao: number;
    saldoAProgramar: number;
  };
  porDepartamento: ResumoDepartamento[];
  totalDepartamentos: Omit<ResumoDepartamento, 'departamento' | 'foraDaLista'>;
  emFerias: { lancamentoId: number; colaboradorId: number; codigo: string; nome: string; departamento: string; dataInicio: ISODate; dataFim: ISODate; aprovacao: Aprovacao }[];
  alertas: { colaboradorId: number; codigo: string; nome: string; departamento: string; saldoAProgramar: number; limiteGozo: ISODate; diasAteLimite: number; status: StatusColaborador }[];
}

/** Cálculo completo do módulo para uma data de referência. Fonte única para painel, cadastros e alertas. */
export function calcularFerias(ds: FeriasDataset, ref: ISODate): FeriasResultado {
  const porColab = new Map<number, LancamentoFerias[]>();
  for (const l of ds.lancamentos) {
    const arr = porColab.get(l.colaboradorId) ?? [];
    arr.push(l);
    porColab.set(l.colaboradorId, arr);
  }
  const colabById = new Map(ds.colaboradores.map((c) => [c.id, c]));

  const colaboradores: ColaboradorCalculado[] = ds.colaboradores.map((c) => ({
    ...c,
    ...calcularColaborador(c, porColab.get(c.id) ?? [], ds.parametros, ref),
  }));

  const lancamentos: LancamentoCalculado[] = ds.lancamentos.map((l) => {
    const c = colabById.get(l.colaboradorId);
    return {
      ...l,
      codigo: c?.codigo ?? '',
      nome: c?.nome ?? 'ID não encontrado',
      departamento: c?.departamento ?? '',
      dias: duracaoDias(l.dataInicio, l.dataFim),
      situacao: situacaoLancamento(l, ref),
    };
  });

  const kpis = {
    colaboradores: colaboradores.length,
    // Paridade com a planilha: os cartões contam lançamentos pela situação calculada.
    deFerias: lancamentos.filter((l) => l.situacao === 'Em andamento').length,
    agendadas: lancamentos.filter((l) => l.situacao === 'Agendada').length,
    criticos: colaboradores.filter((c) => c.status === 'Crítico').length,
    atencao: colaboradores.filter((c) => c.status === 'Atenção').length,
    saldoAProgramar: colaboradores.reduce((s, c) => s + (c.saldoAProgramar ?? 0), 0),
  };

  const deptos = [...ds.departamentos];
  for (const c of colaboradores) {
    if (c.departamento && !deptos.includes(c.departamento)) deptos.push(c.departamento);
  }
  const porDepartamento: ResumoDepartamento[] = deptos.map((d) => {
    const doDepto = colaboradores.filter((c) => c.departamento === d);
    return {
      departamento: d,
      colaboradores: doDepto.length,
      diasGozados: doDepto.reduce((s, c) => s + c.diasGozados, 0),
      diasAgendados: doDepto.reduce((s, c) => s + c.diasAgendados, 0),
      saldoAProgramar: doDepto.reduce((s, c) => s + (c.saldoAProgramar ?? 0), 0),
      foraDaLista: !ds.departamentos.includes(d),
    };
  });
  const totalDepartamentos = {
    colaboradores: porDepartamento.reduce((s, d) => s + d.colaboradores, 0),
    diasGozados: porDepartamento.reduce((s, d) => s + d.diasGozados, 0),
    diasAgendados: porDepartamento.reduce((s, d) => s + d.diasAgendados, 0),
    saldoAProgramar: porDepartamento.reduce((s, d) => s + d.saldoAProgramar, 0),
  };

  const emFerias = lancamentos
    .filter((l) => l.situacao === 'Em andamento')
    .map((l) => ({
      lancamentoId: l.id,
      colaboradorId: l.colaboradorId,
      codigo: l.codigo,
      nome: l.nome,
      departamento: l.departamento,
      dataInicio: l.dataInicio,
      dataFim: l.dataFim,
      aprovacao: l.aprovacao,
    }));

  const alertas = colaboradores
    .filter((c) => c.status === 'Crítico' || c.status === 'Atenção')
    .map((c) => ({
      colaboradorId: c.id,
      codigo: c.codigo,
      nome: c.nome,
      departamento: c.departamento,
      saldoAProgramar: c.saldoAProgramar ?? 0,
      limiteGozo: c.limiteGozo as ISODate,
      diasAteLimite: c.diasAteLimite as number,
      status: c.status,
    }))
    .sort((a, b) => a.diasAteLimite - b.diasAteLimite || a.nome.localeCompare(b.nome, 'pt-BR'));

  return {
    referencia: ref,
    parametros: ds.parametros,
    departamentos: ds.departamentos,
    colaboradores,
    lancamentos,
    kpis,
    porDepartamento,
    totalDepartamentos,
    emFerias,
    alertas,
  };
}

export interface CalendarioLinha {
  colaboradorId: number;
  codigo: string;
  nome: string;
  departamento: string;
  meses: number[];
  total: number;
}

/** Calendário anual: inclui Aprovada e Aguardando, exclui Reprovada. */
export function calendarioAnual(ds: Pick<FeriasDataset, 'colaboradores' | 'lancamentos'>, ano: number) {
  const linhas: CalendarioLinha[] = ds.colaboradores.map((c) => {
    const meses = Array.from({ length: 12 }, () => 0);
    for (const l of ds.lancamentos) {
      if (l.colaboradorId !== c.id || l.aprovacao === 'Reprovada') continue;
      for (let m = 1; m <= 12; m++) meses[m - 1] += diasNoMes(l, ano, m);
    }
    return { colaboradorId: c.id, codigo: c.codigo, nome: c.nome, departamento: c.departamento, meses, total: meses.reduce((a, b) => a + b, 0) };
  });
  const pessoasNoMes = Array.from({ length: 12 }, (_, i) => linhas.filter((l) => l.meses[i] > 0).length);
  const diasNoMesTotal = Array.from({ length: 12 }, (_, i) => linhas.reduce((s, l) => s + l.meses[i], 0));
  return { ano, linhas, pessoasNoMes, diasNoMesTotal, total: diasNoMesTotal.reduce((a, b) => a + b, 0) };
}

// ---------------------------------------------------------------- validação

export interface ErroCampo {
  campo: string;
  mensagem: string;
}

export function validarParametros(p: Partial<Record<keyof FeriasParametros, unknown>>): ErroCampo[] {
  const erros: ErroCampo[] = [];
  const inteiro = (v: unknown) => typeof v === 'number' && Number.isInteger(v);
  if (!inteiro(p.diasDireito) || (p.diasDireito as number) < 1 || (p.diasDireito as number) > 60)
    erros.push({ campo: 'diasDireito', mensagem: 'Informe um número inteiro de dias entre 1 e 60.' });
  if (!inteiro(p.limiteAtencao) || (p.limiteAtencao as number) < 0)
    erros.push({ campo: 'limiteAtencao', mensagem: 'Informe um número inteiro de dias, zero ou maior.' });
  if (!inteiro(p.limiteCritico) || (p.limiteCritico as number) < 0)
    erros.push({ campo: 'limiteCritico', mensagem: 'Informe um número inteiro de dias, zero ou maior.' });
  if (!erros.length && (p.limiteCritico as number) > (p.limiteAtencao as number))
    erros.push({ campo: 'limiteCritico', mensagem: 'O limite crítico deve ser menor ou igual ao limite de atenção.' });
  return erros;
}

export function validarColaborador(c: Partial<Record<keyof ColaboradorFerias, unknown>>): ErroCampo[] {
  const erros: ErroCampo[] = [];
  const texto = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
  if (!texto(c.codigo)) erros.push({ campo: 'codigo', mensagem: 'Informe o ID do colaborador.' });
  if (!texto(c.nome)) erros.push({ campo: 'nome', mensagem: 'Informe o nome.' });
  if (!texto(c.departamento)) erros.push({ campo: 'departamento', mensagem: 'Informe o departamento.' });
  if (!isValidISODate(c.dataAdmissao)) erros.push({ campo: 'dataAdmissao', mensagem: 'Informe uma data de admissão válida (dd/mm/aaaa).' });
  else if (c.dataAdmissao < DATA_MINIMA) erros.push({ campo: 'dataAdmissao', mensagem: 'A data de admissão deve ser a partir de 01/01/1950.' });
  return erros;
}

export function validarLancamento(l: Partial<Record<keyof LancamentoFerias, unknown>>): ErroCampo[] {
  const erros: ErroCampo[] = [];
  if (!isValidISODate(l.dataInicio)) erros.push({ campo: 'dataInicio', mensagem: 'Informe uma data inicial válida (dd/mm/aaaa).' });
  else if (l.dataInicio < DATA_MINIMA) erros.push({ campo: 'dataInicio', mensagem: 'A data inicial deve ser a partir de 01/01/1950.' });
  if (!isValidISODate(l.dataFim)) erros.push({ campo: 'dataFim', mensagem: 'Informe uma data final válida (dd/mm/aaaa).' });
  if (isValidISODate(l.dataInicio) && isValidISODate(l.dataFim) && l.dataFim < l.dataInicio)
    erros.push({ campo: 'dataFim', mensagem: 'A data final deve ser igual ou posterior à data inicial.' });
  if (!APROVACOES.includes(l.aprovacao as Aprovacao))
    erros.push({ campo: 'aprovacao', mensagem: 'Escolha Aprovada, Aguardando ou Reprovada.' });
  return erros;
}
