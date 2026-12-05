import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { readWorkbook } from '../server/import/workbook';
import { detectarModelo } from '../server/import/detect';
import { parseFerias } from '../server/import/feriasParser';
import { parseCustos } from '../server/import/custosParser';
import { calcularCompetencia } from '../shared/custos/engine';

const FERIAS = readFileSync(join(__dirname, '..', 'fixtures', 'Controle_de_Ferias.xlsx'));
const CUSTOS = readFileSync(join(__dirname, '..', 'fixtures', 'Custo_Folha_e_Beneficios_por_Colaborador_e_Setor.xlsx'));

async function xlsx(build: (wb: ExcelJS.Workbook) => void): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  build(wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('detecção do modelo', () => {
  it('identifica cada anexo pelo conjunto de abas e cabeçalhos', async () => {
    expect(detectarModelo(await readWorkbook(FERIAS)).modulo).toBe('ferias');
    expect(detectarModelo(await readWorkbook(CUSTOS)).modulo).toBe('custos');
  });

  it('a aba Colaboradores sozinha não identifica o modelo', async () => {
    const buf = await xlsx((wb) => {
      const ws = wb.addWorksheet('Colaboradores');
      ws.addRow(['Código', 'Pessoa']);
    });
    const d = detectarModelo(await readWorkbook(buf));
    expect(d.modulo).toBeNull();
    expect(d.motivo).toMatch(/existe nos dois modelos/);
  });
});

describe('leitura do anexo Controle_de_Ferias.xlsx', () => {
  it('lê Config, Colaboradores (linha 5) e Férias (linha 5) sem erros', async () => {
    const p = parseFerias(await readWorkbook(FERIAS));
    expect(p.problemas.filter((x) => x.tipo !== 'aviso')).toEqual([]);
    expect(p.colaboradores).toHaveLength(15);
    expect(p.lancamentos).toHaveLength(25);
    expect(p.colaboradores[0]).toMatchObject({ linha: 6, codigo: 'C001', nome: 'Ana Beatriz Souza', departamento: 'RH', dataAdmissao: '2019-02-18' });
    expect(p.lancamentos[0]).toMatchObject({ linha: 6, codigo: 'C001', dataInicio: '2025-09-01', dataFim: '2025-09-15', aprovacao: 'Aprovada' });
    expect(p.config).toMatchObject({ referenciaModo: 'hoje', parametros: { diasDireito: 30, limiteAtencao: 90, limiteCritico: 30 } });
    expect(p.config!.departamentos).toEqual(['Comercial', 'Financeiro', 'Marketing', 'Operações', 'RH', 'TI']);
    // TODAY() foi salvo pelo Excel em 30/11/2026 — usado só para a conferência.
    expect(p.cache.referencia).toBe('2026-11-30');
    expect(p.cache.kpis).toEqual({ colaboradores: 15, deFerias: 2, agendadas: 6, criticos: 1, atencao: 1, saldoAProgramar: 180 });
  });
});

describe('leitura do anexo de custos', () => {
  it('lê Premissas e Colaboradores (linha 4), extrai a competência e ignora TOTAL GERAL', async () => {
    const p = parseCustos(await readWorkbook(CUSTOS));
    expect(p.problemas.filter((x) => x.tipo !== 'aviso')).toEqual([]);
    expect(p.lancamentos).toHaveLength(37);
    expect(p.lancamentos.some((l) => /total/i.test(l.nome))).toBe(false);
    expect(p.lancamentos[0]).toMatchObject({ linha: 5, matricula: '1001', nome: 'Camila Cardoso Oliveira', setor: 'Produção', salarioBase: '2174.87' });
    expect(new Set(p.competenciasEncontradas.map((c) => c.competencia))).toEqual(new Set(['2026-11']));
    expect(p.premissas).toEqual({ inssRatTerceiros: '0.268', fgts: '0.08', provisao13: '1/12', provisaoFerias: '1/9', encargosProvisoes: '0.358' });
    expect(p.cache.totalGeral?.linha).toBe(42);
  });

  it('os totais recalculados coincidem com o arquivo na precisão exibida', async () => {
    const p = parseCustos(await readWorkbook(CUSTOS));
    const r = calcularCompetencia(p.lancamentos, p.premissas!);
    const c2 = (s: string) => Number(s).toFixed(2);
    expect(r.dashboard.colaboradores).toBe(37);
    expect(c2(r.dashboard.custoTotal)).toBe('278494.92');
    expect(c2(r.dashboard.custoMedio)).toBe('7526.89');
    expect(c2(r.dashboard.totalBeneficios)).toBe('44569.20');
    expect(r.setores.map((s) => s.setor)).toEqual(['Produção', 'Logística', 'Manutenção', 'Administrativo', 'RH e Segurança', 'Comercial', 'Qualidade']);
    expect(c2(r.setores[0].custoTotal)).toBe('54994.70');
    expect(Number(r.setores[0].participacao).toFixed(6)).toBe('0.197471');
    expect(r.conferencia.ok).toBe(true);
    // Precisão total contra o valor salvo pelo Excel (dupla precisão)
    expect(Math.abs(Number(r.dashboard.custoTotal) - 278494.9185416667)).toBeLessThan(1e-6);
  });
});

describe('problemas apontam aba, linha, campo e correção', () => {
  it('férias com datas inválidas, IDs repetidos e aprovação desconhecida', async () => {
    const buf = await xlsx((wb) => {
      const c = wb.addWorksheet('Colaboradores');
      c.getRow(5).values = [, 'ID', 'Nome', 'Departamento', 'Cargo', 'Data de admissão'];
      c.getRow(6).values = [, 'X1', 'Pessoa Um', 'RH', 'Analista', new Date(Date.UTC(2020, 0, 10))];
      c.getRow(7).values = [, 'X2', 'Pessoa Dois', 'TI', 'Dev', '31/02/2020'];
      c.getRow(8).values = [, 'X1', 'Pessoa Repetida', 'RH', 'Analista', '10/01/2020'];
      c.getRow(9).values = [, '007', 'Zero à esquerda', 'TI', 'Dev', '15/03/2021'];
      const f = wb.addWorksheet('Férias');
      f.getRow(5).values = [, 'ID do colaborador', 'Colaborador', 'Departamento', 'Início', 'Fim', 'Dias', 'Aprovação', 'Situação', 'Observações'];
      f.getRow(6).values = [, 'X1', '', '', '05/05/2026', '28/04/2026', '', 'Aprovada'];
      f.getRow(7).values = [, 'X1', '', '', '28/04/2026', '05/05/2026', '', 'Talvez'];
      f.getRow(8).values = [, '007', '', '', '28/04/2026', '05/05/2026', '', 'aguardando'];
    });
    const wb = await readWorkbook(buf);
    expect(detectarModelo(wb).modulo).toBe('ferias');
    const p = parseFerias(wb);
    const pick = (aba: string, linha: number) => p.problemas.find((x) => x.aba === aba && x.linha === linha);
    expect(pick('Colaboradores', 7)).toMatchObject({ tipo: 'erro', campo: 'Data de admissão' });
    expect(pick('Colaboradores', 8)).toMatchObject({ tipo: 'conflito', campo: 'ID' });
    expect(pick('Férias', 6)).toMatchObject({ tipo: 'erro', campo: 'Fim' });
    expect(pick('Férias', 7)).toMatchObject({ tipo: 'erro', campo: 'Aprovação' });
    expect(p.problemas.every((x) => x.correcao.length > 0)).toBe(true);
    expect(p.colaboradores.map((c) => c.codigo)).toEqual(['X1', '007']);
    expect(p.lancamentos).toEqual([expect.objectContaining({ codigo: '007', aprovacao: 'Aguardando', dataInicio: '2026-04-28' })]);
  });

  it('custos com matrícula textual, valores brasileiros, negativos e competência ausente', async () => {
    const buf = await xlsx((wb) => {
      const c = wb.addWorksheet('Colaboradores');
      c.getRow(4).values = ['Matrícula', 'Nome', 'Setor', 'Cargo', 'Salário base', 'Horas extras e adicionais', 'Comissões e prêmios', 'Vale refeição'];
      c.getRow(5).values = ['00123', 'Pessoa A', 'Adm', 'Analista', 'R$ 3.600,00', '300', '100,00', '500'];
      c.getRow(6).values = ['00124', 'Pessoa B', 'Adm', 'Analista', '-10', '', '', ''];
      c.getRow(7).values = ['', 'TOTAL GERAL', '', '', 3590];
      wb.addWorksheet('Premissas');
    });
    const wb = await readWorkbook(buf);
    expect(detectarModelo(wb).modulo).toBe('custos');
    const p = parseCustos(wb);
    expect(p.competenciasEncontradas).toEqual([]);
    expect(p.lancamentos).toHaveLength(1);
    expect(p.lancamentos[0]).toMatchObject({ matricula: '00123', salarioBase: '3600', comissoes: '100', valeRefeicao: '500', planoSaude: '0' });
    expect(p.problemas.find((x) => x.linha === 6)).toMatchObject({ aba: 'Colaboradores', campo: 'Salário base', tipo: 'erro' });
  });
});
