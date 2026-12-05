import { normalizeLabel } from '../../shared/format';
import { APROVACOES, DATA_MINIMA, PARAMETROS_PADRAO, validarParametros, type Aprovacao } from '../../shared/ferias/engine';
import { formatDateBR } from '../../shared/dates';
import { FERIAS_HEADERS } from './detect';
import { cellText, findHeader, readDate, readId, readNumber, type Sheet, type Workbook } from './workbook';
import type { FeriasCacheArquivo, FeriasColabImport, FeriasConfigImport, FeriasLancImport, FeriasPayload, Problema } from './types';

const COLAB_CACHE = {
  ...FERIAS_HEADERS.colaboradores,
  diasGozados: ['dias gozados'],
  diasAgendados: ['dias agendados'],
  saldo: ['saldo a programar'],
  diasAteLimite: ['dias ate o limite'],
  status: ['status'],
};
const FERIAS_CACHE = { ...FERIAS_HEADERS.ferias, dias: ['dias'], situacao: ['situacao'] };

const num = (s: Sheet, r: number, c: number | undefined): number | null => {
  if (!c) return null;
  const cell = s.cell(r, c);
  return cell.t === 'number' ? cell.v : null;
};
const txt = (s: Sheet, r: number, c: number | undefined): string => (c ? cellText(s.cell(r, c)) : '');

function lerConfig(wb: Workbook, problemas: Problema[], cache: FeriasCacheArquivo): FeriasConfigImport | null {
  const sheet = wb.sheet('Config');
  if (!sheet) {
    problemas.push({
      tipo: 'aviso',
      aba: 'Config',
      linha: null,
      campo: 'Aba Config',
      mensagem: 'A aba Config não foi encontrada. A configuração atual da empresa será mantida.',
      correcao: 'Inclua a aba Config se quiser importar parâmetros e departamentos.',
    });
    return null;
  }
  const found: Record<string, { r: number; c: number }> = {};
  const labels: [string, string][] = [
    ['referencia', 'data de referencia'],
    ['diasDireito', 'dias de direito'],
    ['limiteAtencao', 'alerta atencao'],
    ['limiteCritico', 'alerta critico'],
    ['departamentos', 'departamentos'],
    ['aprovacao', 'aprovacao'],
  ];
  for (let r = 1; r <= Math.min(sheet.maxRow, 40); r++) {
    for (let c = 1; c <= Math.max(sheet.maxCol, 1); c++) {
      const label = normalizeLabel(cellText(sheet.cell(r, c)));
      if (!label) continue;
      for (const [k, prefix] of labels) if (!found[k] && label.startsWith(prefix)) found[k] = { r, c };
    }
  }

  // Data de referência: TODAY() vira referência dinâmica; data digitada vira data fixa.
  let referenciaModo: 'hoje' | 'fixa' = 'hoje';
  let referenciaData: string | null = null;
  let referenciaFormula: string | null = null;
  if (found.referencia) {
    const cell = sheet.cell(found.referencia.r, found.referencia.c + 1);
    const lido = readDate(cell);
    referenciaFormula = cell.formula ?? null;
    if (cell.formula && /^\s*=?\s*(TODAY|HOJE)\s*\(\s*\)\s*$/i.test(cell.formula)) {
      referenciaModo = 'hoje';
      cache.referencia = lido.ok ? lido.valor : null;
    } else if (lido.ok && lido.valor) {
      referenciaModo = 'fixa';
      referenciaData = lido.valor;
      cache.referencia = lido.valor;
    } else {
      problemas.push({
        tipo: 'aviso',
        aba: 'Config',
        linha: found.referencia.r,
        campo: 'Data de referência',
        mensagem: 'A data de referência está vazia ou não foi reconhecida. Será usado o dia atual.',
        correcao: 'Use =TODAY() (referência dinâmica) ou digite uma data dd/mm/aaaa.',
      });
    }
  }

  const parametros = { ...PARAMETROS_PADRAO };
  for (const k of ['diasDireito', 'limiteAtencao', 'limiteCritico'] as const) {
    const pos = found[k];
    const rotulo = k === 'diasDireito' ? 'Dias de direito por período' : k === 'limiteAtencao' ? 'Alerta Atenção' : 'Alerta Crítico';
    if (!pos) {
      problemas.push({ tipo: 'aviso', aba: 'Config', linha: null, campo: rotulo, mensagem: `${rotulo} não encontrado; será usado ${parametros[k]}.`, correcao: `Inclua a linha "${rotulo}" com o valor ao lado.` });
      continue;
    }
    const lido = readNumber(sheet.cell(pos.r, pos.c + 1));
    if (lido.ok && lido.valor !== null && Number.isInteger(Number(lido.valor))) parametros[k] = Number(lido.valor);
    else
      problemas.push({
        tipo: 'erro',
        aba: 'Config',
        linha: pos.r,
        campo: rotulo,
        mensagem: lido.ok ? 'Valor vazio ou não inteiro.' : `Valor inválido: ${lido.motivo}.`,
        correcao: 'Informe um número inteiro de dias.',
      });
  }
  for (const e of validarParametros(parametros))
    problemas.push({ tipo: 'erro', aba: 'Config', linha: found[e.campo]?.r ?? null, campo: e.campo === 'limiteCritico' ? 'Alerta Crítico' : e.campo, mensagem: e.mensagem, correcao: 'Ajuste os limites na aba Config.' });

  const departamentos: string[] = [];
  if (found.departamentos) {
    for (let r = found.departamentos.r + 1; r <= sheet.maxRow; r++) {
      const v = cellText(sheet.cell(r, found.departamentos.c));
      if (!v) break;
      if (!departamentos.includes(v)) departamentos.push(v);
    }
  }
  if (found.aprovacao) {
    const lista: string[] = [];
    for (let r = found.aprovacao.r + 1; r <= sheet.maxRow; r++) {
      const v = cellText(sheet.cell(r, found.aprovacao.c));
      if (!v) break;
      lista.push(v);
    }
    const extras = lista.filter((v) => !APROVACOES.some((a) => normalizeLabel(a) === normalizeLabel(v)));
    if (extras.length)
      problemas.push({
        tipo: 'aviso',
        aba: 'Config',
        linha: found.aprovacao.r,
        campo: 'Aprovação',
        mensagem: `Valores de aprovação não suportados na lista: ${extras.join(', ')}.`,
        correcao: 'O sistema usa Aprovada, Aguardando e Reprovada.',
      });
  }
  return { referenciaModo, referenciaData, referenciaFormula, parametros, departamentos };
}

export function parseFerias(wb: Workbook): FeriasPayload {
  const problemas: Problema[] = [];
  const cache: FeriasCacheArquivo = { referencia: null, colaboradores: {}, lancamentos: [], kpis: null };
  const config = lerConfig(wb, problemas, cache);

  // ---------------------------------------------------------------- Colaboradores
  const colaboradores: FeriasColabImport[] = [];
  const sColab = wb.sheet('Colaboradores')!;
  const hColab = findHeader(sColab, COLAB_CACHE, ['codigo', 'nome', 'dataAdmissao'])!;
  const vistos = new Map<string, number>();
  for (let r = hColab.row + 1; r <= sColab.maxRow; r++) {
    const c = hColab.cols;
    const codigo = readId(sColab.cell(r, c.codigo));
    const nome = txt(sColab, r, c.nome);
    const departamento = txt(sColab, r, c.departamento);
    const cargo = txt(sColab, r, c.cargo);
    const admCell = sColab.cell(r, c.dataAdmissao);
    if (!codigo && !nome && !departamento && !cargo && admCell.t === 'empty') continue; // linha vazia ou só com fórmulas
    if (/^total/i.test(normalizeLabel(nome)) || /^total/i.test(normalizeLabel(codigo))) continue;

    const erroAntes = problemas.length;
    const add = (campo: string, mensagem: string, correcao: string, tipo: Problema['tipo'] = 'erro') =>
      problemas.push({ tipo, aba: sColab.name, linha: r, campo, mensagem, correcao });
    if (!codigo) add('ID', 'ID vazio.', 'Preencha o ID do colaborador (ex.: C016).');
    if (!nome) add('Nome', 'Nome vazio.', 'Preencha o nome do colaborador.');
    if (!departamento) add('Departamento', 'Departamento vazio.', 'Escolha um departamento da lista da aba Config.');
    const adm = readDate(admCell);
    if (!adm.ok) add('Data de admissão', `Data inválida: ${adm.motivo}.`, 'Digite a data como dd/mm/aaaa ou use uma célula de data do Excel.');
    else if (!adm.valor) add('Data de admissão', 'Data de admissão vazia.', 'Informe a data de admissão (dd/mm/aaaa).');
    else if (adm.valor < DATA_MINIMA) add('Data de admissão', `Data ${formatDateBR(adm.valor)} anterior a 01/01/1950.`, 'Confira o ano da data de admissão.');
    if (codigo && vistos.has(codigo))
      problemas.push({ tipo: 'conflito', aba: sColab.name, linha: r, campo: 'ID', mensagem: `O ID ${codigo} já aparece na linha ${vistos.get(codigo)}.`, correcao: 'Use um ID diferente para cada pessoa ou remova a linha repetida.' });
    if (problemas.length > erroAntes && problemas.slice(erroAntes).some((p) => p.tipo !== 'aviso')) continue;
    vistos.set(codigo, r);
    if (config && departamento && !config.departamentos.includes(departamento))
      add('Departamento', `"${departamento}" não está na lista de departamentos da aba Config.`, 'O departamento será adicionado à lista da empresa.', 'aviso');
    colaboradores.push({ linha: r, codigo, nome, departamento, cargo, dataAdmissao: adm.ok ? (adm.valor as string) : '' });
    cache.colaboradores[codigo] = {
      linha: r,
      diasGozados: num(sColab, r, c.diasGozados),
      diasAgendados: num(sColab, r, c.diasAgendados),
      saldo: num(sColab, r, c.saldo),
      diasAteLimite: num(sColab, r, c.diasAteLimite),
      status: txt(sColab, r, c.status) || null,
    };
  }

  // ---------------------------------------------------------------- Férias
  const lancamentos: FeriasLancImport[] = [];
  const sFerias = wb.sheet('Férias')!;
  const hFerias = findHeader(sFerias, FERIAS_CACHE, ['codigo', 'dataInicio', 'dataFim'])!;
  const chaves = new Map<string, number>();
  for (let r = hFerias.row + 1; r <= sFerias.maxRow; r++) {
    const c = hFerias.cols;
    const codigo = readId(sFerias.cell(r, c.codigo));
    const iniCell = sFerias.cell(r, c.dataInicio);
    const fimCell = sFerias.cell(r, c.dataFim);
    const aprovTxt = txt(sFerias, r, c.aprovacao);
    const obs = txt(sFerias, r, c.observacoes);
    if (!codigo && iniCell.t === 'empty' && fimCell.t === 'empty' && !aprovTxt && !obs) continue;

    const antes = problemas.length;
    const add = (campo: string, mensagem: string, correcao: string, tipo: Problema['tipo'] = 'erro') =>
      problemas.push({ tipo, aba: sFerias.name, linha: r, campo, mensagem, correcao });
    if (!codigo) add('ID do colaborador', 'ID do colaborador vazio.', 'Informe o ID cadastrado na aba Colaboradores.');
    const ini = readDate(iniCell);
    const fim = readDate(fimCell);
    if (!ini.ok || !ini.valor) add('Início', ini.ok ? 'Data de início vazia.' : `Data inválida: ${ini.motivo}.`, 'Informe a data de início (dd/mm/aaaa).');
    else if (ini.valor < DATA_MINIMA) add('Início', 'Data anterior a 01/01/1950.', 'Confira o ano da data de início.');
    if (!fim.ok || !fim.valor) add('Fim', fim.ok ? 'Data de fim vazia.' : `Data inválida: ${fim.motivo}.`, 'Informe a data de fim (dd/mm/aaaa).');
    if (ini.ok && fim.ok && ini.valor && fim.valor && fim.valor < ini.valor)
      add('Fim', `O fim (${formatDateBR(fim.valor)}) é anterior ao início (${formatDateBR(ini.valor)}).`, 'Corrija para uma data final igual ou posterior à data inicial.');
    const aprovacao = APROVACOES.find((a) => normalizeLabel(a) === normalizeLabel(aprovTxt)) as Aprovacao | undefined;
    if (!aprovacao) add('Aprovação', aprovTxt ? `Aprovação "${aprovTxt}" não reconhecida.` : 'Aprovação vazia.', 'Use Aprovada, Aguardando ou Reprovada.');
    if (problemas.length > antes) continue;
    const chave = `${codigo}|${ini.ok && ini.valor}`;
    if (chaves.has(chave)) {
      add(
        'Início',
        `Já existe um lançamento do ID ${codigo} iniciando em ${formatDateBR(ini.ok ? ini.valor! : '')} (linha ${chaves.get(chave)}).`,
        'Mantenha um único lançamento por pessoa e data de início; ajuste ou remova a linha repetida.',
        'conflito',
      );
      continue;
    }
    chaves.set(chave, r);
    lancamentos.push({ linha: r, codigo, dataInicio: ini.ok ? ini.valor! : '', dataFim: fim.ok ? fim.valor! : '', aprovacao: aprovacao!, observacoes: obs.slice(0, 500) });
    cache.lancamentos.push({ linha: r, codigo, dataInicio: ini.ok ? ini.valor! : '', dias: num(sFerias, r, c.dias), situacao: txt(sFerias, r, c.situacao) || null });
  }

  // ---------------------------------------------------------------- Painel (apenas conferência)
  const painel = wb.sheet('Painel');
  if (painel) {
    const alvos: Record<string, string> = {
      colaboradores: 'colaboradores',
      deFerias: 'de ferias hoje',
      agendadas: 'ferias agendadas',
      criticos: 'status critico',
      atencao: 'status atencao',
      saldoAProgramar: 'saldo a programar (dias)',
    };
    const kpis: Record<string, number | null> = {};
    for (let r = 1; r <= Math.min(painel.maxRow, 12); r++)
      for (let c = 1; c <= painel.maxCol; c++) {
        const label = normalizeLabel(cellText(painel.cell(r, c)));
        for (const [k, alvo] of Object.entries(alvos)) if (label === alvo && !(k in kpis)) kpis[k] = num(painel, r + 1, c);
      }
    cache.kpis = Object.keys(kpis).length ? kpis : null;
  }

  return { modulo: 'ferias', config, colaboradores, lancamentos, problemas, cache };
}
