import { describe, expect, it } from 'vitest';
import { addDays, edate, eomonth, makeDate } from '../shared/dates';
import {
  PARAMETROS_PADRAO,
  calcularColaborador,
  calcularFerias,
  calendarioAnual,
  diasNoMes,
  duracaoDias,
  periodoConcessivo,
  situacaoLancamento,
  validarLancamento,
  validarParametros,
  type LancamentoFerias,
} from '../shared/ferias/engine';

const p = PARAMETROS_PADRAO;
const lanc = (id: number, dataInicio: string, dataFim: string, aprovacao: LancamentoFerias['aprovacao'] = 'Aprovada'): LancamentoFerias => ({
  id,
  colaboradorId: 1,
  dataInicio,
  dataFim,
  aprovacao,
  observacoes: '',
});

describe('funções de data no padrão do Excel', () => {
  it('DATE normaliza dia excedente e EDATE limita ao fim do mês', () => {
    expect(makeDate(2025, 2, 29)).toBe('2025-03-01');
    expect(makeDate(2024, 2, 29)).toBe('2024-02-29');
    expect(edate('2024-02-29', 12)).toBe('2025-02-28');
    expect(edate('2024-01-31', 1)).toBe('2024-02-29');
    expect(edate('2023-01-31', 1)).toBe('2023-02-28');
    expect(eomonth('2026-04-15')).toBe('2026-04-30');
  });
});

describe('período concessivo', () => {
  it('apresenta Em aquisição antes dos primeiros 12 meses', () => {
    expect(periodoConcessivo('2026-03-02', '2026-11-30')).toBeNull();
    const r = calcularColaborador({ dataAdmissao: '2026-03-02' }, [], p, '2026-11-30');
    expect(r.status).toBe('Em aquisição');
    expect(r.saldoAProgramar).toBeNull();
  });

  it('usa o aniversário de admissão aplicável à referência', () => {
    expect(periodoConcessivo('2019-02-18', '2026-11-30')).toEqual({ inicio: '2026-02-18', limite: '2027-02-17' });
    expect(periodoConcessivo('2021-12-06', '2026-11-30')).toEqual({ inicio: '2025-12-06', limite: '2026-12-05' });
    // exatamente 12 meses: já tem período
    expect(periodoConcessivo('2025-11-30', '2026-11-30')).toEqual({ inicio: '2026-11-30', limite: '2027-11-29' });
  });

  it('reproduz o Excel para admissão em 29/02 e no dia 31', () => {
    // EDATE(29/02/2024;12)=28/02/2025 não é maior que a referência; DATE(2025;2;29) vira 01/03/2025 > ref → ano anterior.
    expect(periodoConcessivo('2024-02-29', '2025-02-28')).toEqual({ inicio: '2024-02-29', limite: '2025-02-27' });
    expect(periodoConcessivo('2024-02-29', '2026-02-28')).toEqual({ inicio: '2025-03-01', limite: '2026-02-28' });
    expect(periodoConcessivo('2024-02-29', '2026-03-01')).toEqual({ inicio: '2026-03-01', limite: '2027-02-28' });
    expect(periodoConcessivo('2023-01-31', '2026-12-04')).toEqual({ inicio: '2026-01-31', limite: '2027-01-30' });
  });
});

describe('lançamentos', () => {
  it('duração em dias corridos (mesmo dia vale 1)', () => {
    expect(duracaoDias('2026-04-28', '2026-05-05')).toBe(8);
    expect(duracaoDias('2026-07-01', '2026-07-01')).toBe(1);
  });

  it('situação por prioridade', () => {
    const l = lanc(1, '2026-11-17', '2026-12-01');
    expect(situacaoLancamento(l, '2026-11-16')).toBe('Agendada');
    expect(situacaoLancamento(l, '2026-11-17')).toBe('Em andamento');
    expect(situacaoLancamento(l, '2026-12-01')).toBe('Em andamento');
    expect(situacaoLancamento(l, '2026-12-02')).toBe('Concluída');
    expect(situacaoLancamento({ ...l, aprovacao: 'Reprovada' }, '2026-11-20')).toBe('Reprovada');
  });

  it('valida datas e aprovação', () => {
    expect(validarLancamento({ dataInicio: '2026-05-05', dataFim: '2026-04-28', aprovacao: 'Aprovada' })[0].campo).toBe('dataFim');
    expect(validarLancamento({ dataInicio: '2026-02-30', dataFim: '2026-03-01', aprovacao: 'Aprovada' })[0].campo).toBe('dataInicio');
    expect(validarLancamento({ dataInicio: '2026-04-28', dataFim: '2026-04-28', aprovacao: 'Talvez' })[0].campo).toBe('aprovacao');
    expect(validarLancamento({ dataInicio: '2026-04-28', dataFim: '2026-04-28', aprovacao: 'Aguardando' })).toEqual([]);
  });
});

describe('critério: férias de 28/04 a 05/05', () => {
  const colab = { id: 1, codigo: 'C900', nome: 'Pessoa Teste', departamento: 'RH', cargo: 'Analista', dataAdmissao: '2020-01-10' };

  it('duração 8, calendário 3 em abril e 5 em maio', () => {
    const l = lanc(1, '2026-04-28', '2026-05-05');
    expect(diasNoMes(l, 2026, 4)).toBe(3);
    expect(diasNoMes(l, 2026, 5)).toBe(5);
    const cal = calendarioAnual({ colaboradores: [colab], lancamentos: [l] }, 2026);
    expect(cal.linhas[0].meses[3]).toBe(3);
    expect(cal.linhas[0].meses[4]).toBe(5);
    expect(cal.linhas[0].total).toBe(8);
    const r = calcularColaborador(colab, [l], p, '2026-11-30');
    expect(r.diasGozados).toBe(8);
    expect(r.saldoAProgramar).toBe(22);
  });

  it('Reprovada retira os 8 dias do calendário e do saldo', () => {
    const l = lanc(1, '2026-04-28', '2026-05-05', 'Reprovada');
    const cal = calendarioAnual({ colaboradores: [colab], lancamentos: [l] }, 2026);
    expect(cal.linhas[0].total).toBe(0);
    const r = calcularColaborador(colab, [l], p, '2026-11-30');
    expect(r.diasGozados).toBe(0);
    expect(r.diasAgendados).toBe(0);
    expect(r.saldoAProgramar).toBe(30);
  });

  it('Aguardando participa do saldo e do calendário', () => {
    const l = lanc(1, '2026-04-28', '2026-05-05', 'Aguardando');
    expect(calendarioAnual({ colaboradores: [colab], lancamentos: [l] }, 2026).linhas[0].total).toBe(8);
    expect(calcularColaborador(colab, [l], p, '2026-11-30').diasGozados).toBe(8);
  });

  it('distribui lançamentos que atravessam o ano', () => {
    const l = lanc(1, '2026-12-21', '2027-01-04');
    expect(calendarioAnual({ colaboradores: [colab], lancamentos: [l] }, 2026).linhas[0].meses[11]).toBe(11);
    expect(calendarioAnual({ colaboradores: [colab], lancamentos: [l] }, 2027).linhas[0].meses[0]).toBe(4);
  });
});

describe('critério: último dia das férias', () => {
  it('aparece Em andamento e os dias já entram como gozados', () => {
    const colab = { dataAdmissao: '2020-01-10' };
    const l = lanc(1, '2026-11-17', '2026-12-01');
    expect(situacaoLancamento(l, '2026-12-01')).toBe('Em andamento');
    const r = calcularColaborador(colab, [l], p, '2026-12-01');
    expect(r.diasGozados).toBe(15);
    expect(r.diasAgendados).toBe(0);
    expect(r.emFeriasNaReferencia).toBe(true);
  });

  it('um lançamento já iniciado com fim posterior conta inteiro como agendado', () => {
    const r = calcularColaborador({ dataAdmissao: '2020-01-10' }, [lanc(1, '2026-11-17', '2026-12-01')], p, '2026-11-20');
    expect(r.diasAgendados).toBe(15);
    expect(r.diasGozados).toBe(0);
  });
});

describe('critério: limites de atenção e crítico com saldo positivo', () => {
  const ref = '2026-12-04';
  // admissão cujo limite para gozo fica exatamente N dias após a referência
  const admissaoPara = (n: number) => edate(addDays(ref, n + 1), -60);
  it.each([
    [30, 'Crítico'],
    [31, 'Atenção'],
    [90, 'Atenção'],
    [91, 'Pendente'],
    [0, 'Crítico'],
  ])('%i dias até o limite → %s', (n, status) => {
    const r = calcularColaborador({ dataAdmissao: admissaoPara(n) }, [], p, ref);
    expect(r.diasAteLimite).toBe(n);
    expect(r.saldoAProgramar).toBe(30);
    expect(r.status).toBe(status);
  });

  it('limites editáveis e validados', () => {
    const r = calcularColaborador({ dataAdmissao: admissaoPara(45) }, [], { ...p, limiteCritico: 45 }, ref);
    expect(r.status).toBe('Crítico');
    expect(validarParametros({ diasDireito: 30, limiteAtencao: 30, limiteCritico: 60 })[0].campo).toBe('limiteCritico');
    expect(validarParametros({ diasDireito: 30, limiteAtencao: 90, limiteCritico: 90 })).toEqual([]);
  });
});

describe('status do colaborador', () => {
  const ref = '2026-11-30';
  const colab = { dataAdmissao: '2020-01-15' }; // período 15/01/2026 a 14/01/2027
  it('Quitado quando os gozados atingem o direito', () => {
    const r = calcularColaborador(colab, [lanc(1, '2026-03-01', '2026-03-30')], p, ref);
    expect(r.status).toBe('Quitado');
  });
  it('Programado quando o saldo chega a zero com dias agendados', () => {
    const r = calcularColaborador(colab, [lanc(1, '2026-03-01', '2026-03-15'), lanc(2, '2026-12-10', '2026-12-24')], p, ref);
    expect(r.saldoAProgramar).toBe(0);
    expect(r.status).toBe('Programado');
  });
  it('ignora lançamentos com início fora do período concessivo', () => {
    const r = calcularColaborador(colab, [lanc(1, '2025-06-01', '2025-06-15')], p, ref);
    expect(r.diasGozados).toBe(0);
    expect(r.composicao[0].classificacao).toBe('fora do período');
  });
});

describe('painel', () => {
  it('conta lançamentos pela situação e soma o saldo por departamento', () => {
    const ds = {
      parametros: p,
      departamentos: ['RH', 'TI'],
      colaboradores: [
        { id: 1, codigo: 'A1', nome: 'A', departamento: 'RH', cargo: '', dataAdmissao: '2020-01-15' },
        { id: 2, codigo: 'B2', nome: 'B', departamento: 'TI', cargo: '', dataAdmissao: '2026-06-01' },
        { id: 3, codigo: 'C3', nome: 'C', departamento: 'Novo', cargo: '', dataAdmissao: '2021-12-06' },
      ],
      lancamentos: [
        { ...lanc(1, '2026-11-25', '2026-12-05'), colaboradorId: 1 },
        { ...lanc(2, '2026-12-20', '2026-12-30'), colaboradorId: 3 },
      ],
    };
    const r = calcularFerias(ds, '2026-11-30');
    expect(r.kpis).toEqual({ colaboradores: 3, deFerias: 1, agendadas: 1, criticos: 1, atencao: 1, saldoAProgramar: 19 + 30 });
    expect(r.porDepartamento.map((d) => d.departamento)).toEqual(['RH', 'TI', 'Novo']);
    expect(r.porDepartamento[2].foraDaLista).toBe(true);
    expect(r.emFerias).toHaveLength(1);
    expect(r.alertas.map((a) => a.codigo)).toEqual(['C3', 'A1']);
  });
});
