import type { Aprovacao, FeriasParametros, StatusColaborador, Situacao } from '../../shared/ferias/engine';
import type { CampoValor, Premissas } from '../../shared/custos/engine';

export interface Problema {
  tipo: 'erro' | 'conflito' | 'aviso';
  aba: string;
  linha: number | null;
  campo: string;
  mensagem: string;
  correcao: string;
}

// ---------------------------------------------------------------- férias

export interface FeriasColabImport {
  linha: number;
  codigo: string;
  nome: string;
  departamento: string;
  cargo: string;
  dataAdmissao: string;
}

export interface FeriasLancImport {
  linha: number;
  codigo: string;
  dataInicio: string;
  dataFim: string;
  aprovacao: Aprovacao;
  observacoes: string;
}

export interface FeriasConfigImport {
  referenciaModo: 'hoje' | 'fixa';
  referenciaData: string | null;
  referenciaFormula: string | null;
  parametros: FeriasParametros;
  departamentos: string[];
}

/** Resultados que o Excel salvou no arquivo — usados apenas para conferência, nunca como fonte. */
export interface FeriasCacheArquivo {
  referencia: string | null;
  colaboradores: Record<string, { linha: number; diasGozados: number | null; diasAgendados: number | null; saldo: number | null; diasAteLimite: number | null; status: StatusColaborador | string | null }>;
  lancamentos: { linha: number; codigo: string; dataInicio: string; dias: number | null; situacao: Situacao | string | null }[];
  kpis: Record<string, number | null> | null;
}

export interface FeriasPayload {
  modulo: 'ferias';
  config: FeriasConfigImport | null;
  colaboradores: FeriasColabImport[];
  lancamentos: FeriasLancImport[];
  problemas: Problema[];
  cache: FeriasCacheArquivo;
}

// ---------------------------------------------------------------- custos

export interface CustosLancImport extends Record<CampoValor, string> {
  linha: number;
  matricula: string;
  nome: string;
  setor: string;
  cargo: string;
}

export interface CustosCacheArquivo {
  linhas: Record<string, { linha: number; custoTotal: number | null }>;
  totalGeral: { linha: number; totalProventos: number | null; totalEncargos: number | null; totalBeneficios: number | null; custoTotal: number | null } | null;
  dashboard: { colaboradores: number | null; custoTotal: number | null; custoMedio: number | null; totalBeneficios: number | null } | null;
}

export interface CustosPayload {
  modulo: 'custos';
  competenciasEncontradas: { competencia: string; aba: string; linha: number; texto: string }[];
  premissas: Premissas | null;
  premissasAusentes: (keyof Premissas)[];
  lancamentos: CustosLancImport[];
  problemas: Problema[];
  cache: CustosCacheArquivo;
}

export type ImportPayload = FeriasPayload | CustosPayload;

export interface Diferenca {
  tipo: string;
  chave: string;
  descricao: string;
  linha: number | null;
  campos: { campo: string; rotulo: string; atual: string; novo: string }[];
}

export interface ContagemRegistros {
  noArquivo: number;
  novos: number;
  iguais: number;
  alterados: number;
  conflitos: number;
  erros: number;
  naBaseForaDoArquivo: number;
}
