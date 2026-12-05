import { extractCompetencias, normalizeLabel, parsePercentBR } from '../../shared/format';
import { rateFromNumber, parseRate } from '../../shared/decimal';
import { CAMPOS_BENEFICIOS, CAMPOS_REMUNERACAO, CAMPOS_VALOR, PREMISSAS_CAMPOS, type CampoValor, type Premissas } from '../../shared/custos/engine';
import { CUSTOS_HEADERS } from './detect';
import { cellText, findHeader, readId, readNumber, type Sheet, type Workbook } from './workbook';
import type { CustosCacheArquivo, CustosLancImport, CustosPayload, Problema } from './types';

const ROTULOS: Record<string, string> = Object.fromEntries([...CAMPOS_REMUNERACAO, ...CAMPOS_BENEFICIOS].map((c) => [c.chave, c.rotulo]));

const num = (s: Sheet, r: number, c: number | undefined): number | null => {
  if (!c) return null;
  const cell = s.cell(r, c);
  return cell.t === 'number' ? cell.v : null;
};

function premissaPorRotulo(label: string): keyof Premissas | null {
  const l = normalizeLabel(label);
  if (l.includes('encargos') && l.includes('provis')) return 'encargosProvisoes';
  if (l.includes('inss')) return 'inssRatTerceiros';
  if (l.startsWith('fgts')) return 'fgts';
  if (l.includes('13')) return 'provisao13';
  if (l.includes('ferias')) return 'provisaoFerias';
  return null;
}

export function parseCustos(wb: Workbook): CustosPayload {
  const problemas: Problema[] = [];
  const cache: CustosCacheArquivo = { linhas: {}, totalGeral: null, dashboard: null };

  // ---------------------------------------------------------------- competência (subtítulos)
  const competenciasEncontradas: CustosPayload['competenciasEncontradas'] = [];
  for (const s of wb.sheets) {
    for (let r = 1; r <= Math.min(s.maxRow, 3); r++)
      for (let c = 1; c <= Math.min(Math.max(s.maxCol, 1), 6); c++) {
        const t = cellText(s.cell(r, c));
        if (!t || !normalizeLabel(t).includes('competencia')) continue;
        for (const comp of extractCompetencias(t)) competenciasEncontradas.push({ competencia: comp, aba: s.name, linha: r, texto: t });
      }
  }

  // ---------------------------------------------------------------- premissas
  let premissas: Premissas | null = null;
  const premissasAusentes: (keyof Premissas)[] = [];
  const sPrem = wb.sheet('Premissas');
  if (!sPrem) {
    problemas.push({
      tipo: 'aviso',
      aba: 'Premissas',
      linha: null,
      campo: 'Aba Premissas',
      mensagem: 'A aba Premissas não foi encontrada.',
      correcao: 'As premissas atuais da competência (ou as do exemplo, se for nova) serão usadas. Confira na tela Premissas.',
    });
  } else {
    const h = findHeader(sPrem, { rotulo: ['premissa'], valor: ['valor'] }, ['rotulo', 'valor']);
    const lidas: Partial<Premissas> = {};
    if (h) {
      for (let r = h.row + 1; r <= sPrem.maxRow; r++) {
        const rotulo = cellText(sPrem.cell(r, h.cols.rotulo));
        if (!rotulo) continue;
        const chave = premissaPorRotulo(rotulo);
        if (!chave || lidas[chave]) continue;
        const cell = sPrem.cell(r, h.cols.valor);
        let taxa: string | null = null;
        if (cell.t === 'number') taxa = rateFromNumber(cell.v);
        else if (cell.t === 'string') {
          taxa = parsePercentBR(cell.v);
          // Texto "26,8" sem % é ambíguo: valores acima de 1 são tratados como pontos percentuais.
          if (taxa && !cell.v.includes('%') && !taxa.includes('/') && parseRate(taxa).greaterThan(1)) taxa = rateFromNumber(parseRate(taxa).div(100).toNumber());
        }
        if (taxa === null || parseRate(taxa).isNegative() || parseRate(taxa).greaterThan(1)) {
          problemas.push({
            tipo: 'erro',
            aba: sPrem.name,
            linha: r,
            campo: rotulo,
            mensagem: `Percentual não reconhecido: "${cellText(cell) || 'vazio'}".`,
            correcao: 'Informe o percentual como número (0,268), percentual (26,8%) ou fração (1/12).',
          });
          continue;
        }
        lidas[chave] = taxa;
      }
    }
    for (const p of PREMISSAS_CAMPOS) if (!lidas[p.chave]) premissasAusentes.push(p.chave);
    if (premissasAusentes.length === 0) premissas = lidas as Premissas;
    else
      problemas.push({
        tipo: 'aviso',
        aba: sPrem.name,
        linha: h?.row ?? null,
        campo: 'Premissas',
        mensagem: `Premissas não encontradas: ${premissasAusentes.map((k) => PREMISSAS_CAMPOS.find((p) => p.chave === k)!.rotulo).join(', ')}.`,
        correcao: 'As premissas atuais da competência (ou as do exemplo, se for nova) serão usadas. Confira na tela Premissas.',
      });
  }

  // ---------------------------------------------------------------- colaboradores
  const sColab = wb.sheet('Colaboradores')!;
  const h = findHeader(sColab, CUSTOS_HEADERS, ['matricula', 'nome', 'setor', 'salarioBase'])!;
  for (const k of CAMPOS_VALOR)
    if (h.cols[k] === undefined)
      problemas.push({
        tipo: 'aviso',
        aba: sColab.name,
        linha: h.row,
        campo: ROTULOS[k],
        mensagem: `Coluna "${ROTULOS[k]}" não encontrada.`,
        correcao: 'Os valores dessa coluna serão considerados zero.',
      });

  const lancamentos: CustosLancImport[] = [];
  const vistos = new Map<string, number>();
  for (let r = h.row + 1; r <= sColab.maxRow; r++) {
    const c = h.cols;
    const matCell = sColab.cell(r, c.matricula);
    const nome = cellText(sColab.cell(r, c.nome));
    const nomeNorm = normalizeLabel(nome);
    // Linha TOTAL GERAL, subtotais e auxiliares nunca viram colaborador.
    if (/^(total|subtotal)/.test(nomeNorm) || /^(total|subtotal)/.test(normalizeLabel(cellText(matCell)))) {
      if (nomeNorm.startsWith('total geral') || nomeNorm === 'total')
        cache.totalGeral = { linha: r, totalProventos: num(sColab, r, c.totalProventos), totalEncargos: num(sColab, r, c.totalEncargos), totalBeneficios: num(sColab, r, c.totalBeneficios), custoTotal: num(sColab, r, c.custoTotal) };
      continue;
    }
    if (matCell.formula) continue; // células calculadas (ex.: COUNTA) não são matrícula digitada
    const matricula = readId(matCell);
    const setor = cellText(sColab.cell(r, c.setor));
    const cargo = c.cargo ? cellText(sColab.cell(r, c.cargo)) : '';
    const temValor = CAMPOS_VALOR.some((k) => c[k] && sColab.cell(r, c[k]).t !== 'empty' && !sColab.cell(r, c[k]).formula);
    if (!matricula && !nome && !setor && !cargo && !temValor) continue;

    const antes = problemas.length;
    const add = (campo: string, mensagem: string, correcao: string, tipo: Problema['tipo'] = 'erro') =>
      problemas.push({ tipo, aba: sColab.name, linha: r, campo, mensagem, correcao });
    if (!matricula) add('Matrícula', 'Matrícula vazia.', 'Preencha a matrícula do colaborador.');
    if (!nome) add('Nome', 'Nome vazio.', 'Preencha o nome do colaborador.');
    if (!setor) add('Setor', 'Setor vazio.', 'Informe o setor do colaborador nesta competência.');
    const valores = {} as Record<CampoValor, string>;
    for (const k of CAMPOS_VALOR) {
      if (!c[k]) {
        valores[k] = '0';
        continue;
      }
      const lido = readNumber(sColab.cell(r, c[k]));
      if (!lido.ok) add(ROTULOS[k], `Valor inválido: ${lido.motivo}.`, 'Informe um número (ex.: 1.234,56) ou deixe em branco para zero.');
      else if (lido.valor !== null && lido.valor.startsWith('-')) add(ROTULOS[k], 'Valor negativo.', 'Informe um valor igual ou maior que zero.');
      else valores[k] = lido.valor ?? '0';
    }
    if (matricula && vistos.has(matricula))
      add('Matrícula', `A matrícula ${matricula} já aparece na linha ${vistos.get(matricula)}.`, 'Cada matrícula deve aparecer uma única vez por competência.', 'conflito');
    if (problemas.length > antes) continue;
    vistos.set(matricula, r);
    lancamentos.push({ linha: r, matricula, nome, setor, cargo, ...valores });
    cache.linhas[matricula] = { linha: r, custoTotal: num(sColab, r, c.custoTotal) };
  }

  // ---------------------------------------------------------------- dashboard (apenas conferência)
  const dash = wb.sheet('Dashboard');
  if (dash) {
    const alvos: Record<string, string> = {
      colaboradores: 'colaboradores',
      custoTotal: 'custo total do mes',
      custoMedio: 'custo medio por colaborador',
      totalBeneficios: 'total de beneficios',
    };
    const d: Record<string, number | null> = {};
    for (let r = 1; r <= Math.min(dash.maxRow, 10); r++)
      for (let c = 1; c <= dash.maxCol; c++) {
        const label = normalizeLabel(cellText(dash.cell(r, c)));
        for (const [k, alvo] of Object.entries(alvos)) if (label === alvo && !(k in d)) d[k] = num(dash, r + 1, c);
      }
    if (Object.keys(d).length) cache.dashboard = { colaboradores: d.colaboradores ?? null, custoTotal: d.custoTotal ?? null, custoMedio: d.custoMedio ?? null, totalBeneficios: d.totalBeneficios ?? null };
  }

  return { modulo: 'custos', competenciasEncontradas, premissas, premissasAusentes, lancamentos, problemas, cache };
}
