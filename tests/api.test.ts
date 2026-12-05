import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, type DB } from '../server/db';
import { createApp } from '../server/app';
import { SENHA_TESTE, seed } from '../server/seed';
import { hashPassword } from '../server/auth';

const FERIAS = readFileSync(join(__dirname, '..', 'fixtures', 'Controle_de_Ferias.xlsx'));
const CUSTOS = readFileSync(join(__dirname, '..', 'fixtures', 'Custo_Folha_e_Beneficios_por_Colaborador_e_Setor.xlsx'));
const NOME_CUSTOS = 'Custo_Folha_e_Beneficios_por_Colaborador_e_Setor.xlsx';

type Agent = ReturnType<typeof request.agent>;

async function login(app: ReturnType<typeof createApp>, email: string): Promise<Agent> {
  const agent = request.agent(app);
  const r = await agent.post('/api/auth/login').send({ email, senha: SENHA_TESTE });
  expect(r.status).toBe(200);
  return agent;
}

async function importar(agent: Agent, buffer: Buffer, nome: string, competencia?: string) {
  const prev = await agent.post('/api/importacao/analisar').set('Content-Type', 'application/octet-stream').set('X-Arquivo-Nome', encodeURIComponent(nome)).send(buffer);
  expect(prev.status, JSON.stringify(prev.body)).toBe(200);
  const conf = await agent.post(`/api/importacao/${prev.body.id}/confirmar`).send({ competencia, atualizarExistentes: true });
  return { previa: prev.body, confirmacao: conf };
}

let db: DB;
let app: ReturnType<typeof createApp>;
beforeEach(() => {
  db = openDb(':memory:');
  seed(db);
  app = createApp(db);
});

describe('acesso', () => {
  it('exige sessão em todas as rotas de dados', async () => {
    expect((await request(app).get('/api/ferias/resumo')).status).toBe(401);
    expect((await request(app).get('/api/custos/competencias')).status).toBe(401);
    expect((await request(app).post('/api/importacao/analisar').send(Buffer.from('x'))).status).toBe(401);
    expect((await request(app).post('/api/auth/login').send({ email: 'admin@nexo.local', senha: 'errada' })).status).toBe(401);
  });

  it('usuário só de férias não consulta remuneração nem por requisição direta', async () => {
    const admin = await login(app, 'admin@nexo.local');
    const imp = await importar(admin, CUSTOS, NOME_CUSTOS, '2026-11');
    expect(imp.confirmacao.status).toBe(200);
    const comp = await admin.get('/api/custos/competencias/2026-11');
    const lancId = comp.body.lancamentos[0].id;

    const ferias = await login(app, 'ferias@nexo.local');
    for (const url of ['/api/custos/competencias', '/api/custos/competencias/2026-11', `/api/custos/lancamentos/${lancId}`, '/api/custos/competencias/2026-11/historico']) {
      const r = await ferias.get(url);
      expect(r.status, url).toBe(403);
      expect(JSON.stringify(r.body)).not.toMatch(/2174|salario/i);
    }
    expect((await ferias.put(`/api/custos/lancamentos/${lancId}`).send({ salarioBase: '1' })).status).toBe(403);
    // importar o arquivo de custos também é bloqueado, sem devolver a prévia
    const prev = await ferias.post('/api/importacao/analisar').set('X-Arquivo-Nome', NOME_CUSTOS).set('Content-Type', 'application/octet-stream').send(CUSTOS);
    expect(prev.status).toBe(403);
    expect(prev.body.id).toBeUndefined();
    const inicio = await ferias.get('/api/inicio');
    expect(inicio.body.custos).toBeUndefined();
    expect((await ferias.get('/api/importacao/historico')).body.every((h: { modulo: string }) => h.modulo === 'ferias')).toBe(true);

    const custos = await login(app, 'custos@nexo.local');
    expect((await custos.get('/api/ferias/resumo')).status).toBe(403);
    expect((await custos.get('/api/custos/competencias')).status).toBe(200);
  });

  it('empresas diferentes não enxergam os dados uma da outra', async () => {
    const admin = await login(app, 'admin@nexo.local');
    await importar(admin, FERIAS, 'Controle_de_Ferias.xlsx');
    const outra = Number(db.prepare("INSERT INTO companies (name) VALUES ('Outra')").run().lastInsertRowid);
    db.prepare('INSERT INTO users (company_id, email, name, password_hash, perm_ferias, perm_custos) VALUES (?, ?, ?, ?, 1, 1)').run(outra, 'outra@nexo.local', 'Outra', hashPassword(SENHA_TESTE));
    const agente = await login(app, 'outra@nexo.local');
    const r = await agente.get('/api/ferias/colaboradores');
    expect(r.body.colaboradores).toEqual([]);
    const idAlheio = (await admin.get('/api/ferias/colaboradores')).body.colaboradores[0].id;
    expect((await agente.put(`/api/ferias/colaboradores/${idAlheio}`).send({ nome: 'x' })).status).toBe(404);
  });
});

describe('importação de férias pela API', () => {
  it('detecta, mostra prévia, grava e reproduz o painel da planilha', async () => {
    const admin = await login(app, 'admin@nexo.local');
    const { previa, confirmacao } = await importar(admin, FERIAS, 'Controle_de_Ferias.xlsx');
    expect(previa.modulo).toBe('ferias');
    expect(previa.contagens.Colaboradores).toMatchObject({ noArquivo: 15, novos: 15, iguais: 0, alterados: 0, erros: 0, conflitos: 0 });
    expect(previa.contagens['Lançamentos de férias']).toMatchObject({ noArquivo: 25, novos: 25 });
    expect(previa.referencia.modo).toBe('hoje');
    expect(previa.conferencia.ok).toBe(true);
    expect(previa.conferencia.divergencias).toEqual([]);
    expect(confirmacao.status).toBe(200);
    expect(confirmacao.body.destino).toBe('/ferias');

    // Na data em que o arquivo foi salvo, o painel coincide com os cartões da planilha.
    const r = await admin.get('/api/ferias/resumo?ref=2026-11-30');
    expect(r.body.kpis).toEqual({ colaboradores: 15, deFerias: 2, agendadas: 6, criticos: 1, atencao: 1, saldoAProgramar: 180 });
    expect(r.body.totalDepartamentos).toEqual({ colaboradores: 15, diasGozados: 110, diasAgendados: 130, saldoAProgramar: 180 });
    expect(r.body.emFerias.map((e: { nome: string }) => e.nome)).toEqual(['Patrícia Almeida', 'Lucas Ferreira']);
    expect(r.body.alertas.map((a: { nome: string; status: string }) => `${a.nome}:${a.status}`)).toEqual(['Roberto Nogueira:Crítico', 'Carlos Eduardo Lima:Atenção']);

    const cal = await admin.get('/api/ferias/calendario?ano=2026&ref=2026-11-30');
    expect(cal.body.linhas[0]).toMatchObject({ codigo: 'C001', total: 30 });
    expect(cal.body.pessoasNoMes).toEqual([2, 1, 2, 1, 2, 1, 2, 2, 1, 2, 2, 3]);

    // Sem ?ref= usa o dia atual (TODAY()).
    const hoje = await admin.get('/api/ferias/resumo');
    expect(hoje.body.referencia.origem).toBe('hoje');
  });

  it('reimportar o mesmo arquivo mantém quantidades e saldos', async () => {
    const admin = await login(app, 'admin@nexo.local');
    await importar(admin, FERIAS, 'Controle_de_Ferias.xlsx');
    const antes = (await admin.get('/api/ferias/resumo?ref=2026-11-30')).body;
    const { previa, confirmacao } = await importar(admin, FERIAS, 'Controle_de_Ferias.xlsx');
    expect(previa.contagens.Colaboradores).toMatchObject({ novos: 0, iguais: 15, alterados: 0 });
    expect(previa.contagens['Lançamentos de férias']).toMatchObject({ novos: 0, iguais: 25, alterados: 0 });
    expect(previa.diferencas).toEqual([]);
    expect(confirmacao.status).toBe(200);
    const depois = (await admin.get('/api/ferias/resumo?ref=2026-11-30')).body;
    expect(depois.kpis).toEqual(antes.kpis);
    expect(depois.totalLancamentos).toBe(25);
  });

  it('mostra diferenças antes de atualizar um registro existente', async () => {
    const admin = await login(app, 'admin@nexo.local');
    await importar(admin, FERIAS, 'Controle_de_Ferias.xlsx');
    const lancs = (await admin.get('/api/ferias/lancamentos')).body.lancamentos;
    const alvo = lancs.find((l: { codigo: string; dataInicio: string }) => l.codigo === 'C008' && l.dataInicio === '2026-12-14');
    await admin.put(`/api/ferias/lancamentos/${alvo.id}`).send({ aprovacao: 'Aprovada' });
    const prev = await admin.post('/api/importacao/analisar').set('Content-Type', 'application/octet-stream').set('X-Arquivo-Nome', 'Controle_de_Ferias.xlsx').send(FERIAS);
    expect(prev.body.contagens['Lançamentos de férias']).toMatchObject({ alterados: 1, iguais: 24 });
    expect(prev.body.diferencas[0].campos).toEqual([{ campo: 'aprovacao', rotulo: 'Aprovação', atual: 'Aprovada', novo: 'Reprovada' }]);
  });
});

describe('edição de férias e base vazia', () => {
  it('cadastro manual, lançamento 28/04–05/05 e Reprovada retirando os dias', async () => {
    const admin = await login(app, 'admin@nexo.local');
    expect((await admin.get('/api/ferias/resumo')).body.kpis.colaboradores).toBe(0);
    const c = await admin.post('/api/ferias/colaboradores').send({ codigo: 'N001', nome: 'Primeira Pessoa', departamento: 'Financeiro', cargo: 'Analista', dataAdmissao: '2020-01-10' });
    expect(c.status).toBe(201);
    const l = await admin.post('/api/ferias/lancamentos').send({ colaboradorId: c.body.id, dataInicio: '2026-04-28', dataFim: '2026-05-05', aprovacao: 'Aprovada', observacoes: '' });
    expect(l.status).toBe(201);
    let cal = (await admin.get('/api/ferias/calendario?ano=2026')).body;
    expect(cal.linhas[0].meses.slice(3, 5)).toEqual([3, 5]);
    let col = (await admin.get(`/api/ferias/colaboradores/${c.body.id}?ref=2026-11-30`)).body.colaborador;
    expect(col).toMatchObject({ diasGozados: 8, saldoAProgramar: 22 });
    expect((await admin.get('/api/ferias/config')).body.departamentos).toEqual(['Financeiro']);

    await admin.put(`/api/ferias/lancamentos/${l.body.id}`).send({ aprovacao: 'Reprovada' });
    cal = (await admin.get('/api/ferias/calendario?ano=2026')).body;
    expect(cal.linhas[0].total).toBe(0);
    col = (await admin.get(`/api/ferias/colaboradores/${c.body.id}?ref=2026-11-30`)).body.colaborador;
    expect(col).toMatchObject({ diasGozados: 0, saldoAProgramar: 30 });
  });

  it('valida lançamentos e configurações no servidor', async () => {
    const admin = await login(app, 'admin@nexo.local');
    const c = await admin.post('/api/ferias/colaboradores').send({ codigo: 'N001', nome: 'P', departamento: 'RH', dataAdmissao: '2020-01-10' });
    const bad = await admin.post('/api/ferias/lancamentos').send({ colaboradorId: c.body.id, dataInicio: '2026-05-05', dataFim: '2026-04-28', aprovacao: 'Aprovada' });
    expect(bad.status).toBe(400);
    expect(bad.body.campos[0].campo).toBe('dataFim');
    expect((await admin.post('/api/ferias/lancamentos').send({ colaboradorId: 9999, dataInicio: '2026-05-05', dataFim: '2026-05-06', aprovacao: 'Aprovada' })).body.campos[0].campo).toBe('colaboradorId');
    expect((await admin.post('/api/ferias/colaboradores').send({ codigo: 'N001', nome: 'Dup', departamento: 'RH', dataAdmissao: '2020-01-10' })).status).toBe(400);
    const cfg = await admin.put('/api/ferias/config').send({ limiteCritico: 100, limiteAtencao: 90 });
    expect(cfg.status).toBe(400);
    expect((await admin.put('/api/ferias/config').send({ referenciaModo: 'fixa', referenciaData: '2026-11-30' })).body.referenciaModo).toBe('fixa');
    expect((await admin.get('/api/ferias/resumo')).body.referencia).toMatchObject({ data: '2026-11-30', origem: 'fixa' });
  });
});

describe('importação de custos e competências', () => {
  it('pede a competência, grava e reproduz o dashboard da planilha', async () => {
    const admin = await login(app, 'admin@nexo.local');
    const prev = await admin.post('/api/importacao/analisar').set('Content-Type', 'application/octet-stream').set('X-Arquivo-Nome', NOME_CUSTOS).send(CUSTOS);
    expect(prev.body.modulo).toBe('custos');
    expect(prev.body.competencia).toMatchObject({ sugerida: '2026-11', escolhida: '2026-11', ambigua: false, existe: false });
    expect(prev.body.contagens['Lançamentos de custo']).toMatchObject({ noArquivo: 37, novos: 37 });
    expect(prev.body.conferencia.ok).toBe(true);
    // sem competência confirmada não grava
    expect((await admin.post(`/api/importacao/${prev.body.id}/confirmar`).send({})).status).toBe(400);
    const conf = await admin.post(`/api/importacao/${prev.body.id}/confirmar`).send({ competencia: '2026-11' });
    expect(conf.status).toBe(200);

    const comp = (await admin.get('/api/custos/competencias/2026-11')).body;
    const c2 = (s: string) => Number(s).toFixed(2);
    expect(comp.dashboard.colaboradores).toBe(37);
    expect(c2(comp.dashboard.custoTotal)).toBe('278494.92');
    expect(c2(comp.dashboard.custoMedio)).toBe('7526.89');
    expect(c2(comp.dashboard.totalBeneficios)).toBe('44569.20');
    expect(comp.setores).toHaveLength(7);
    expect(comp.conferencia.ok).toBe(true);
    expect(comp.premissas.provisao13).toBe('1/12');
    expect(comp.premissasOrigem).toMatch(/Importadas do arquivo/);

    // reimportação idempotente
    const again = await importar(admin, CUSTOS, NOME_CUSTOS, '2026-11');
    expect(again.previa.contagens['Lançamentos de custo']).toMatchObject({ novos: 0, iguais: 37, alterados: 0 });
    const comp2 = (await admin.get('/api/custos/competencias/2026-11')).body;
    expect(comp2.dashboard).toEqual(comp.dashboard);
    expect((await admin.get('/api/importacao/historico')).body).toHaveLength(2);
  });

  it('alterar o mês seguinte não altera o mês anterior (setor, valores e premissas)', async () => {
    const admin = await login(app, 'admin@nexo.local');
    await importar(admin, CUSTOS, NOME_CUSTOS, '2026-11');
    const nov = (await admin.get('/api/custos/competencias/2026-11')).body;
    const dez = await admin.post('/api/custos/competencias').send({ competencia: '2026-12', copiarDe: '2026-11' });
    expect(dez.status).toBe(201);
    const dezDados = (await admin.get('/api/custos/competencias/2026-12')).body;
    expect(dezDados.dashboard).toEqual(nov.dashboard);
    const alvo = dezDados.lancamentos[0];
    const upd = await admin.put(`/api/custos/lancamentos/${alvo.id}`).send({ setor: 'Logística', salarioBase: '3000' });
    expect(upd.status).toBe(200);
    expect(upd.body.lancamento.setor).toBe('Logística');
    await admin.put('/api/custos/competencias/2026-12/premissas').send({ fgts: '0.09' });
    const dez2 = (await admin.get('/api/custos/competencias/2026-12')).body;
    const nov2 = (await admin.get('/api/custos/competencias/2026-11')).body;
    expect(dez2.dashboard.custoTotal).not.toBe(nov.dashboard.custoTotal);
    expect(nov2.dashboard).toEqual(nov.dashboard);
    expect(nov2.setores).toEqual(nov.setores);
    expect(nov2.lancamentos[0].setor).toBe('Produção');
    expect(nov2.premissas.fgts).toBe('0.08');
    const hist = (await admin.get('/api/custos/competencias/2026-12/historico')).body;
    expect(hist[0]).toMatchObject({ entidade: 'premissas', usuario: 'Analista Admin' });
    // a auditoria de lançamentos nunca guarda valores
    const logs = db.prepare("SELECT detalhes FROM audit_log WHERE entidade = 'lancamento'").all() as { detalhes: string }[];
    expect(logs.map((l) => l.detalhes).join(' ')).not.toMatch(/3000/);
  });

  it('cadastro manual de custo com memória de cálculo', async () => {
    const admin = await login(app, 'admin@nexo.local');
    await admin.post('/api/custos/competencias').send({ competencia: '2027-01' });
    const r = await admin
      .post('/api/custos/competencias/2027-01/lancamentos')
      .send({ matricula: '0042', nome: 'Pessoa', setor: 'Adm', cargo: 'Analista', salarioBase: '3600', horasExtras: '300', comissoes: '100', valeRefeicao: '500' });
    expect(r.status).toBe(201);
    expect(r.body.lancamento.matricula).toBe('0042');
    expect(Number(r.body.calculo.totalEncargos).toFixed(2)).toBe('2342.60');
    expect(Number(r.body.calculo.custoTotal).toFixed(2)).toBe('6842.60');
    expect(r.body.memoria).toHaveLength(9);
    expect(r.body.premissasOrigem).toMatch(/Exemplo fictício/);
    const dup = await admin.post('/api/custos/competencias/2027-01/lancamentos').send({ matricula: '0042', nome: 'Outra', setor: 'Adm' });
    expect(dup.status).toBe(400);
  });
});

describe('gravação transacional e persistência', () => {
  it('uma falha no meio da importação deixa a base como estava', async () => {
    const admin = await login(app, 'admin@nexo.local');
    const prev = await admin.post('/api/importacao/analisar').set('Content-Type', 'application/octet-stream').set('X-Arquivo-Nome', NOME_CUSTOS).send(CUSTOS);
    // Injeta uma falha no 20º INSERT de lançamento de custo.
    const original = db.prepare.bind(db);
    let inserts = 0;
    (db as unknown as { prepare: typeof db.prepare }).prepare = ((sql: string) => {
      const stmt = original(sql);
      if (!/INSERT INTO custos_lancamentos/.test(sql)) return stmt;
      return new Proxy(stmt, {
        get(t, p) {
          if (p === 'run')
            return (...args: unknown[]) => {
              if (++inserts === 20) throw new Error('falha simulada');
              return (t.run as (...a: unknown[]) => unknown)(...args);
            };
          const v = Reflect.get(t, p);
          return typeof v === 'function' ? v.bind(t) : v;
        },
      });
    }) as typeof db.prepare;
    const conf = await admin.post(`/api/importacao/${prev.body.id}/confirmar`).send({ competencia: '2026-11' });
    (db as unknown as { prepare: typeof db.prepare }).prepare = original;
    expect(conf.status).toBe(500);
    expect(conf.body.erro).toMatch(/Nada foi alterado/);
    expect((db.prepare('SELECT COUNT(*) AS n FROM custos_lancamentos').get() as { n: number }).n).toBe(0);
    expect((db.prepare('SELECT COUNT(*) AS n FROM custos_competencias').get() as { n: number }).n).toBe(0);
    expect((db.prepare('SELECT COUNT(*) AS n FROM importacoes').get() as { n: number }).n).toBe(0);
    // a prévia continua disponível para tentar de novo
    expect((await admin.post(`/api/importacao/${prev.body.id}/confirmar`).send({ competencia: '2026-11' })).status).toBe(200);
  });

  it('os dados continuam disponíveis após reiniciar o servidor', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexo-'));
    const file = join(dir, 'nexo.db');
    try {
      const db1 = openDb(file);
      seed(db1);
      const app1 = createApp(db1);
      const a1 = await login(app1, 'admin@nexo.local');
      await importar(a1, FERIAS, 'Controle_de_Ferias.xlsx');
      const lanc = (await a1.get('/api/ferias/lancamentos')).body.lancamentos[0];
      await a1.put(`/api/ferias/lancamentos/${lanc.id}`).send({ observacoes: 'editado' });
      db1.close();

      const db2 = openDb(file);
      const app2 = createApp(db2);
      const a2 = await login(app2, 'admin@nexo.local');
      const r = (await a2.get('/api/ferias/lancamentos')).body.lancamentos;
      expect(r).toHaveLength(25);
      expect(r[0].observacoes).toBe('editado');
      db2.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
