import { findHeader, type Workbook } from './workbook';

export const FERIAS_HEADERS = {
  colaboradores: {
    codigo: ['id', 'id do colaborador'],
    nome: ['nome', 'colaborador'],
    departamento: ['departamento', 'depto'],
    cargo: ['cargo'],
    dataAdmissao: ['data de admissao', 'admissao'],
  },
  ferias: {
    codigo: ['id do colaborador', 'id'],
    dataInicio: ['inicio', 'data inicial', 'data de inicio'],
    dataFim: ['fim', 'data final', 'data de fim'],
    aprovacao: ['aprovacao'],
    observacoes: ['observacoes', 'observacao'],
  },
};

export const CUSTOS_HEADERS = {
  matricula: ['matricula'],
  nome: ['nome'],
  setor: ['setor'],
  cargo: ['cargo'],
  salarioBase: ['salario base'],
  horasExtras: ['horas extras e adicionais', 'horas extras'],
  comissoes: ['comissoes e premios', 'comissoes'],
  valeRefeicao: ['vale refeicao', 'vale-refeicao'],
  valeTransporte: ['vale transporte', 'vale-transporte'],
  planoSaude: ['plano de saude'],
  seguroVida: ['seguro de vida'],
  cestaBasica: ['cesta basica'],
  outrosBeneficios: ['outros beneficios'],
  // colunas calculadas: usadas só para conferir o resultado salvo no arquivo
  totalProventos: ['total proventos', 'total de proventos'],
  totalEncargos: ['total encargos e provisoes', 'total de encargos e provisoes'],
  totalBeneficios: ['total beneficios', 'total de beneficios'],
  custoTotal: ['custo total (folha + beneficios)', 'custo total'],
};

export interface Deteccao {
  modulo: 'ferias' | 'custos' | null;
  evidencias: string[];
  motivo?: string;
}

/**
 * Identifica o modelo pelas abas e pelos cabeçalhos. A aba Colaboradores existe nos dois arquivos,
 * então ela só conta junto com os cabeçalhos próprios de cada modelo.
 */
export function detectarModelo(wb: Workbook): Deteccao {
  const colab = wb.sheet('Colaboradores');
  const ferias = wb.sheet('Férias');
  const config = wb.sheet('Config');
  const premissas = wb.sheet('Premissas');

  const evF: string[] = [];
  const evC: string[] = [];
  const hColabF = colab && findHeader(colab, FERIAS_HEADERS.colaboradores, ['codigo', 'nome', 'dataAdmissao']);
  const hFerias = ferias && findHeader(ferias, FERIAS_HEADERS.ferias, ['codigo', 'dataInicio', 'dataFim']);
  const hColabC = colab && findHeader(colab, CUSTOS_HEADERS, ['matricula', 'nome', 'setor', 'salarioBase']);

  if (hColabF) evF.push(`aba Colaboradores com cabeçalhos de férias na linha ${hColabF.row}`);
  if (hFerias) evF.push(`aba Férias com cabeçalhos na linha ${hFerias.row}`);
  if (config) evF.push('aba Config');
  if (hColabC) evC.push(`aba Colaboradores com cabeçalhos de custo na linha ${hColabC.row}`);
  if (premissas) evC.push('aba Premissas');
  if (wb.sheet('Resumo por Setor')) evC.push('aba Resumo por Setor');

  const isFerias = !!hColabF && !!hFerias;
  const isCustos = !!hColabC;
  if (isFerias && !isCustos) return { modulo: 'ferias', evidencias: evF };
  if (isCustos && !isFerias) return { modulo: 'custos', evidencias: evC };
  if (isFerias && isCustos) return { modulo: null, evidencias: [...evF, ...evC], motivo: 'O arquivo tem cabeçalhos dos dois modelos. Separe férias e custos em arquivos diferentes.' };

  const nomes = wb.sheets.map((s) => s.name).join(', ') || 'nenhuma';
  let motivo = `Modelo não reconhecido. Abas encontradas: ${nomes}.`;
  if (colab && !hColabF && !hColabC)
    motivo +=
      ' A aba Colaboradores existe nos dois modelos e, sozinha, não identifica o arquivo: para Férias, use os cabeçalhos ID, Nome, Departamento, Cargo e Data de admissão (linha 5) junto com a aba Férias; para Custos, use Matrícula, Nome, Setor, Cargo e Salário base (linha 4).';
  else if (hColabF && !hFerias) motivo += ' Encontramos o cadastro de férias, mas falta a aba Férias com ID do colaborador, Início, Fim e Aprovação.';
  else motivo += ' Use os modelos Controle_de_Ferias.xlsx ou Custo_Folha_e_Beneficios_por_Colaborador_e_Setor.xlsx.';
  return { modulo: null, evidencias: [...evF, ...evC], motivo };
}
