/**
 * Motor de cálculo do módulo Custo de Pessoal (NEXO Gestão).
 *
 * Reproduz as fórmulas da planilha Custo_Folha_e_Beneficios_por_Colaborador_e_Setor.xlsx
 * (aba Colaboradores, colunas H a V; aba Resumo por Setor; Dashboard) com aritmética decimal.
 * A unidade de análise é um colaborador em uma competência mensal.
 */
import { D, type Dec, ZERO, money, parseRate, safeDiv, ser, isValidRate } from '../decimal';

export interface Premissas {
  inssRatTerceiros: string;
  fgts: string;
  provisao13: string;
  provisaoFerias: string;
  encargosProvisoes: string;
}
export type PremissaChave = keyof Premissas;

export const PREMISSAS_CAMPOS: { chave: PremissaChave; rotulo: string; base: string; observacao: string }[] = [
  { chave: 'inssRatTerceiros', rotulo: 'INSS patronal, RAT e terceiros', base: 'sobre o total de proventos', observacao: 'Inclui INSS, RAT e terceiros' },
  { chave: 'fgts', rotulo: 'FGTS', base: 'sobre o total de proventos', observacao: 'Alíquota padrão de FGTS' },
  { chave: 'provisao13', rotulo: 'Provisão de 13º salário', base: 'sobre o salário base', observacao: '1/12 do salário base' },
  { chave: 'provisaoFerias', rotulo: 'Provisão de férias + 1/3', base: 'sobre o salário base', observacao: '1/12 + 1/3 constitucional' },
  { chave: 'encargosProvisoes', rotulo: 'Encargos sobre provisões de 13º e férias', base: 'sobre as provisões', observacao: 'INSS + FGTS incidentes sobre as provisões' },
];

/** Percentuais do exemplo fictício da aba Premissas. Precisam ser conferidos pela empresa. */
export const PREMISSAS_EXEMPLO: Premissas = {
  inssRatTerceiros: '0.268',
  fgts: '0.08',
  provisao13: '1/12',
  provisaoFerias: '1/9',
  encargosProvisoes: '0.358',
};

export const CAMPOS_REMUNERACAO = [
  { chave: 'salarioBase', rotulo: 'Salário base' },
  { chave: 'horasExtras', rotulo: 'Horas extras e adicionais' },
  { chave: 'comissoes', rotulo: 'Comissões e prêmios' },
] as const;

export const CAMPOS_BENEFICIOS = [
  { chave: 'valeRefeicao', rotulo: 'Vale-refeição' },
  { chave: 'valeTransporte', rotulo: 'Vale-transporte' },
  { chave: 'planoSaude', rotulo: 'Plano de saúde' },
  { chave: 'seguroVida', rotulo: 'Seguro de vida' },
  { chave: 'cestaBasica', rotulo: 'Cesta básica' },
  { chave: 'outrosBeneficios', rotulo: 'Outros benefícios' },
] as const;

export type CampoValor = (typeof CAMPOS_REMUNERACAO)[number]['chave'] | (typeof CAMPOS_BENEFICIOS)[number]['chave'];
export const CAMPOS_VALOR: CampoValor[] = [...CAMPOS_REMUNERACAO.map((c) => c.chave), ...CAMPOS_BENEFICIOS.map((c) => c.chave)];

export interface LancamentoCusto extends Record<CampoValor, string> {
  id?: number;
  matricula: string;
  nome: string;
  setor: string;
  cargo: string;
}

export interface CustoCalculado {
  totalProventos: Dec;
  inssRatTerceiros: Dec;
  fgts: Dec;
  provisao13: Dec;
  provisaoFerias: Dec;
  encargosProvisoes: Dec;
  totalEncargos: Dec;
  totalBeneficios: Dec;
  custoTotal: Dec;
}
export type CustoSerializado = Record<keyof CustoCalculado, string>;

export function calcularCusto(l: Pick<LancamentoCusto, CampoValor>, p: Premissas): CustoCalculado {
  const salario = money(l.salarioBase);
  const totalProventos = salario.plus(money(l.horasExtras)).plus(money(l.comissoes));
  const inssRatTerceiros = totalProventos.times(parseRate(p.inssRatTerceiros));
  const fgts = totalProventos.times(parseRate(p.fgts));
  const provisao13 = salario.times(parseRate(p.provisao13));
  const provisaoFerias = salario.times(parseRate(p.provisaoFerias));
  const encargosProvisoes = provisao13.plus(provisaoFerias).times(parseRate(p.encargosProvisoes));
  const totalEncargos = inssRatTerceiros.plus(fgts).plus(provisao13).plus(provisaoFerias).plus(encargosProvisoes);
  const totalBeneficios = CAMPOS_BENEFICIOS.reduce((s, c) => s.plus(money(l[c.chave])), ZERO);
  const custoTotal = totalProventos.plus(totalEncargos).plus(totalBeneficios);
  return { totalProventos, inssRatTerceiros, fgts, provisao13, provisaoFerias, encargosProvisoes, totalEncargos, totalBeneficios, custoTotal };
}

export function serializarCusto(c: CustoCalculado): CustoSerializado {
  return Object.fromEntries(Object.entries(c).map(([k, v]) => [k, ser(v)])) as CustoSerializado;
}

export interface LinhaMemoria {
  chave: keyof CustoCalculado;
  rotulo: string;
  formula: string;
  termos: { rotulo: string; valor: string; tipo: 'valor' | 'taxa' | 'resultado' }[];
  valor: string;
}

/** Memória de cálculo: cada resultado com a fórmula e os termos usados (valores com precisão total). */
export function memoriaCalculo(l: Pick<LancamentoCusto, CampoValor>, p: Premissas): LinhaMemoria[] {
  const c = calcularCusto(l, p);
  const v = (x: string | Dec) => ser(typeof x === 'string' ? money(x) : x);
  return [
    {
      chave: 'totalProventos',
      rotulo: 'Total de proventos',
      formula: 'Salário base + horas extras e adicionais + comissões e prêmios',
      termos: [
        { rotulo: 'Salário base', valor: v(l.salarioBase), tipo: 'valor' },
        { rotulo: 'Horas extras e adicionais', valor: v(l.horasExtras), tipo: 'valor' },
        { rotulo: 'Comissões e prêmios', valor: v(l.comissoes), tipo: 'valor' },
      ],
      valor: ser(c.totalProventos),
    },
    {
      chave: 'inssRatTerceiros',
      rotulo: 'INSS patronal, RAT e terceiros',
      formula: 'Total de proventos × taxa de INSS patronal, RAT e terceiros',
      termos: [
        { rotulo: 'Total de proventos', valor: ser(c.totalProventos), tipo: 'resultado' },
        { rotulo: 'Taxa', valor: p.inssRatTerceiros, tipo: 'taxa' },
      ],
      valor: ser(c.inssRatTerceiros),
    },
    {
      chave: 'fgts',
      rotulo: 'FGTS',
      formula: 'Total de proventos × taxa de FGTS',
      termos: [
        { rotulo: 'Total de proventos', valor: ser(c.totalProventos), tipo: 'resultado' },
        { rotulo: 'Taxa', valor: p.fgts, tipo: 'taxa' },
      ],
      valor: ser(c.fgts),
    },
    {
      chave: 'provisao13',
      rotulo: 'Provisão de 13º',
      formula: 'Salário base × taxa de provisão de 13º',
      termos: [
        { rotulo: 'Salário base', valor: v(l.salarioBase), tipo: 'valor' },
        { rotulo: 'Taxa', valor: p.provisao13, tipo: 'taxa' },
      ],
      valor: ser(c.provisao13),
    },
    {
      chave: 'provisaoFerias',
      rotulo: 'Provisão de férias + 1/3',
      formula: 'Salário base × taxa de provisão de férias',
      termos: [
        { rotulo: 'Salário base', valor: v(l.salarioBase), tipo: 'valor' },
        { rotulo: 'Taxa', valor: p.provisaoFerias, tipo: 'taxa' },
      ],
      valor: ser(c.provisaoFerias),
    },
    {
      chave: 'encargosProvisoes',
      rotulo: 'Encargos sobre provisões',
      formula: '(Provisão de 13º + provisão de férias) × taxa sobre provisões',
      termos: [
        { rotulo: 'Provisão de 13º', valor: ser(c.provisao13), tipo: 'resultado' },
        { rotulo: 'Provisão de férias + 1/3', valor: ser(c.provisaoFerias), tipo: 'resultado' },
        { rotulo: 'Taxa', valor: p.encargosProvisoes, tipo: 'taxa' },
      ],
      valor: ser(c.encargosProvisoes),
    },
    {
      chave: 'totalEncargos',
      rotulo: 'Total de encargos e provisões',
      formula: 'INSS patronal, RAT e terceiros + FGTS + provisão de 13º + provisão de férias + encargos sobre provisões',
      termos: [
        { rotulo: 'INSS patronal, RAT e terceiros', valor: ser(c.inssRatTerceiros), tipo: 'resultado' },
        { rotulo: 'FGTS', valor: ser(c.fgts), tipo: 'resultado' },
        { rotulo: 'Provisão de 13º', valor: ser(c.provisao13), tipo: 'resultado' },
        { rotulo: 'Provisão de férias + 1/3', valor: ser(c.provisaoFerias), tipo: 'resultado' },
        { rotulo: 'Encargos sobre provisões', valor: ser(c.encargosProvisoes), tipo: 'resultado' },
      ],
      valor: ser(c.totalEncargos),
    },
    {
      chave: 'totalBeneficios',
      rotulo: 'Total de benefícios',
      formula: 'Soma dos seis benefícios informados',
      termos: CAMPOS_BENEFICIOS.map((b) => ({ rotulo: b.rotulo, valor: v(l[b.chave]), tipo: 'valor' as const })),
      valor: ser(c.totalBeneficios),
    },
    {
      chave: 'custoTotal',
      rotulo: 'Custo total',
      formula: 'Total de proventos + total de encargos e provisões + total de benefícios',
      termos: [
        { rotulo: 'Total de proventos', valor: ser(c.totalProventos), tipo: 'resultado' },
        { rotulo: 'Total de encargos e provisões', valor: ser(c.totalEncargos), tipo: 'resultado' },
        { rotulo: 'Total de benefícios', valor: ser(c.totalBeneficios), tipo: 'resultado' },
      ],
      valor: ser(c.custoTotal),
    },
  ];
}

export interface LinhaSetor {
  setor: string;
  colaboradores: number;
  totalProventos: string;
  encargosProvisoes: string;
  totalBeneficios: string;
  custoTotal: string;
  participacao: string;
  custoMedio: string;
  beneficiosPorColaborador: string;
  beneficiosPercentualCusto: string;
}

export interface CompetenciaCalculada<T extends LancamentoCusto = LancamentoCusto> {
  lancamentos: (T & { calculo: CustoSerializado })[];
  setores: LinhaSetor[];
  total: LinhaSetor;
  dashboard: { colaboradores: number; custoTotal: string; custoMedio: string; totalBeneficios: string };
  conferencia: { somaSetores: string; somaIndividuais: string; diferenca: string; ok: boolean };
}

/**
 * Consolida uma competência: custos individuais, Resumo por Setor (10 colunas), Dashboard e a
 * conferência entre a soma dos setores e a soma dos custos individuais. Setores em ordem de primeira aparição.
 */
export function calcularCompetencia<T extends LancamentoCusto>(lancamentos: T[], p: Premissas): CompetenciaCalculada<T> {
  const calculados = lancamentos.map((l) => ({ l, c: calcularCusto(l, p) }));

  const ordem: string[] = [];
  const grupos = new Map<string, CustoCalculado[]>();
  for (const { l, c } of calculados) {
    const setor = l.setor.trim();
    if (!grupos.has(setor)) {
      grupos.set(setor, []);
      ordem.push(setor);
    }
    grupos.get(setor)!.push(c);
  }

  const somaIndividuais = calculados.reduce((s, x) => s.plus(x.c.custoTotal), ZERO);
  const somaSetoresDec = ordem.reduce((s, setor) => s.plus(grupos.get(setor)!.reduce((a, c) => a.plus(c.custoTotal), ZERO)), ZERO);

  const linha = (setor: string, n: number, prov: Dec, enc: Dec, ben: Dec, custo: Dec, participacao: Dec): LinhaSetor => ({
    setor,
    colaboradores: n,
    totalProventos: ser(prov),
    encargosProvisoes: ser(enc),
    totalBeneficios: ser(ben),
    custoTotal: ser(custo),
    participacao: ser(participacao),
    custoMedio: ser(safeDiv(custo, new D(n))),
    beneficiosPorColaborador: ser(safeDiv(ben, new D(n))),
    beneficiosPercentualCusto: ser(safeDiv(ben, custo)),
  });

  const sum = (arr: CustoCalculado[], k: keyof CustoCalculado) => arr.reduce((s, c) => s.plus(c[k]), ZERO);
  const participacoes: Dec[] = [];
  const setores = ordem.map((setor) => {
    const g = grupos.get(setor)!;
    const custo = sum(g, 'custoTotal');
    const part = safeDiv(custo, somaSetoresDec);
    participacoes.push(part);
    return linha(setor, g.length, sum(g, 'totalProventos'), sum(g, 'totalEncargos'), sum(g, 'totalBeneficios'), custo, part);
  });

  const todos = calculados.map((x) => x.c);
  // A linha TOTAL da planilha soma as participações (SUM(G5:G11)) e recalcula as médias a partir dos totais.
  const total = linha(
    'TOTAL',
    todos.length,
    sum(todos, 'totalProventos'),
    sum(todos, 'totalEncargos'),
    sum(todos, 'totalBeneficios'),
    somaSetoresDec,
    participacoes.reduce((s, x) => s.plus(x), ZERO),
  );

  const diferenca = somaSetoresDec.minus(somaIndividuais);
  return {
    lancamentos: calculados.map(({ l, c }) => ({ ...l, calculo: serializarCusto(c) })),
    setores,
    total,
    dashboard: {
      colaboradores: todos.length,
      custoTotal: total.custoTotal,
      custoMedio: total.custoMedio,
      totalBeneficios: total.totalBeneficios,
    },
    conferencia: {
      somaSetores: ser(somaSetoresDec),
      somaIndividuais: ser(somaIndividuais),
      diferenca: ser(diferenca),
      ok: diferenca.toDecimalPlaces(2).isZero(),
    },
  };
}

// ---------------------------------------------------------------- validação

export interface ErroCampo {
  campo: string;
  mensagem: string;
}

export function validarPremissas(p: Partial<Record<PremissaChave, unknown>>): ErroCampo[] {
  const erros: ErroCampo[] = [];
  for (const campo of PREMISSAS_CAMPOS) {
    const v = p[campo.chave];
    if (typeof v !== 'string' || !isValidRate(v)) {
      erros.push({ campo: campo.chave, mensagem: `Informe um percentual válido para ${campo.rotulo} (ex.: 26,8% ou 1/12).` });
      continue;
    }
    if (parseRate(v).greaterThan(1)) erros.push({ campo: campo.chave, mensagem: `${campo.rotulo} deve estar entre 0% e 100%.` });
  }
  return erros;
}

export function validarLancamentoCusto(l: Partial<Record<string, unknown>>): ErroCampo[] {
  const erros: ErroCampo[] = [];
  const texto = (v: unknown) => typeof v === 'string' && v.trim().length > 0;
  if (!texto(l.matricula)) erros.push({ campo: 'matricula', mensagem: 'Informe a matrícula.' });
  if (!texto(l.nome)) erros.push({ campo: 'nome', mensagem: 'Informe o nome.' });
  if (!texto(l.setor)) erros.push({ campo: 'setor', mensagem: 'Informe o setor.' });
  for (const campo of [...CAMPOS_REMUNERACAO, ...CAMPOS_BENEFICIOS]) {
    const v = l[campo.chave];
    if (v === undefined || v === null || v === '') continue;
    let dec: Dec | null = null;
    try {
      dec = new D(String(v));
    } catch {
      dec = null;
    }
    if (!dec || !dec.isFinite()) erros.push({ campo: campo.chave, mensagem: `${campo.rotulo}: informe um valor numérico (ex.: 1.234,56).` });
    else if (dec.isNegative()) erros.push({ campo: campo.chave, mensagem: `${campo.rotulo}: o valor não pode ser negativo.` });
  }
  return erros;
}

/** Normaliza valores monetários de entrada para texto decimal canônico ("" vira "0"). */
export function normalizarValores<T extends Partial<Record<CampoValor, unknown>>>(l: T): Record<CampoValor, string> {
  const out = {} as Record<CampoValor, string>;
  for (const k of CAMPOS_VALOR) {
    const v = l[k];
    out[k] = v === undefined || v === null || v === '' ? '0' : new D(String(v)).toFixed();
  }
  return out;
}
