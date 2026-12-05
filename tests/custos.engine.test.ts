import { describe, expect, it } from 'vitest';
import { PREMISSAS_EXEMPLO, calcularCompetencia, calcularCusto, memoriaCalculo, validarPremissas, type LancamentoCusto } from '../shared/custos/engine';
import { rateFromNumber } from '../shared/decimal';
import { formatBRL, formatPercent, formatRate, parseNumberBR, parsePercentBR, extractCompetencias, formatCompetencia } from '../shared/format';

const base = (over: Partial<LancamentoCusto> = {}): LancamentoCusto => ({
  matricula: '1',
  nome: 'Teste',
  setor: 'Adm',
  cargo: 'Analista',
  salarioBase: '0',
  horasExtras: '0',
  comissoes: '0',
  valeRefeicao: '0',
  valeTransporte: '0',
  planoSaude: '0',
  seguroVida: '0',
  cestaBasica: '0',
  outrosBeneficios: '0',
  ...over,
});

describe('critério: cálculo simples de custo', () => {
  it('R$ 3.600 + 300 + 100 e benefícios de R$ 500', () => {
    const c = calcularCusto(base({ salarioBase: '3600', horasExtras: '300', comissoes: '100', valeRefeicao: '500' }), PREMISSAS_EXEMPLO);
    expect(c.totalProventos.toFixed(2)).toBe('4000.00');
    expect(c.inssRatTerceiros.toFixed(2)).toBe('1072.00');
    expect(c.fgts.toFixed(2)).toBe('320.00');
    expect(c.provisao13.toFixed(2)).toBe('300.00');
    expect(c.provisaoFerias.toFixed(2)).toBe('400.00');
    expect(c.encargosProvisoes.toFixed(2)).toBe('250.60');
    expect(c.totalEncargos.toFixed(2)).toBe('2342.60');
    expect(c.totalBeneficios.toFixed(2)).toBe('500.00');
    expect(c.custoTotal.toFixed(2)).toBe('6842.60');
    expect(formatBRL(c.custoTotal.toFixed())).toBe('R$ 6.842,60');
  });

  it('preserva a precisão intermediária (1/12 e 1/9) como o Excel', () => {
    // Primeira linha do anexo: Camila Cardoso Oliveira — Excel: 5461.517986111111
    const c = calcularCusto(
      base({ salarioBase: '2174.87', horasExtras: '220.94', comissoes: '107.7', valeRefeicao: '660', valeTransporte: '264', planoSaude: '350', seguroVida: '18.5', cestaBasica: '120', outrosBeneficios: '100' }),
      PREMISSAS_EXEMPLO,
    );
    expect(Math.abs(c.custoTotal.toNumber() - 5461.517986111111)).toBeLessThan(1e-9);
    expect(c.provisao13.toFixed(10)).toBe('181.2391666667');
  });

  it('memória de cálculo cobre todos os componentes', () => {
    const m = memoriaCalculo(base({ salarioBase: '1000' }), PREMISSAS_EXEMPLO);
    expect(m.map((x) => x.chave)).toEqual(['totalProventos', 'inssRatTerceiros', 'fgts', 'provisao13', 'provisaoFerias', 'encargosProvisoes', 'totalEncargos', 'totalBeneficios', 'custoTotal']);
  });
});

describe('resumo por setor', () => {
  it('participação, médias, divisões por zero e conferência', () => {
    const r = calcularCompetencia(
      [
        base({ matricula: '1', setor: 'A', salarioBase: '1000', valeRefeicao: '100' }),
        base({ matricula: '2', setor: 'B', salarioBase: '3000' }),
        base({ matricula: '3', setor: 'A', salarioBase: '2000' }),
      ],
      PREMISSAS_EXEMPLO,
    );
    expect(r.setores.map((s) => [s.setor, s.colaboradores])).toEqual([
      ['A', 2],
      ['B', 1],
    ]);
    const totalPart = r.setores.reduce((s, x) => s + Number(x.participacao), 0);
    expect(totalPart).toBeCloseTo(1, 12);
    expect(r.conferencia.ok).toBe(true);
    expect(r.dashboard.colaboradores).toBe(3);
    expect(r.setores[1].beneficiosPercentualCusto).toBe('0');
    const vazio = calcularCompetencia([], PREMISSAS_EXEMPLO);
    expect(vazio.total.custoMedio).toBe('0');
    expect(vazio.total.participacao).toBe('0');
  });
});

describe('premissas e formatação', () => {
  it('reconhece frações do Excel', () => {
    expect(rateFromNumber(0.08333333333333333)).toBe('1/12');
    expect(rateFromNumber(0.1111111111111111)).toBe('1/9');
    expect(rateFromNumber(0.268)).toBe('0.268');
    expect(formatRate('1/12')).toBe('8,3333% (1/12)');
    expect(formatRate('0.268')).toBe('26,80%');
  });

  it('valida premissas', () => {
    expect(validarPremissas(PREMISSAS_EXEMPLO)).toEqual([]);
    expect(validarPremissas({ ...PREMISSAS_EXEMPLO, fgts: 'abc' })[0].campo).toBe('fgts');
    expect(validarPremissas({ ...PREMISSAS_EXEMPLO, fgts: '1.5' })[0].campo).toBe('fgts');
  });

  it('lê números e percentuais no padrão brasileiro', () => {
    expect(parseNumberBR('R$ 1.234,56')).toBe('1234.56');
    expect(parseNumberBR('1234,5')).toBe('1234.5');
    expect(parseNumberBR('1.234')).toBe('1234');
    expect(parseNumberBR('1234.56')).toBe('1234.56');
    expect(parseNumberBR('(10,00)')).toBe('-10');
    expect(parseNumberBR('abc')).toBeNull();
    expect(parsePercentBR('26,8%')).toBe('0.268');
    expect(parsePercentBR('1/12')).toBe('1/12');
    expect(formatPercent('0.19747110043308197')).toBe('19,7%');
  });

  it('competências', () => {
    expect(extractCompetencias('Competência: Novembro/2026 — dados fictícios')).toEqual(['2026-11']);
    expect(extractCompetencias('Ref. 03/2027')).toEqual(['2027-03']);
    expect(formatCompetencia('2026-11')).toBe('novembro/2026');
  });
});
