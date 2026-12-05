import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Field, normalizarBusca, useSort } from '../../components/ui';
import { formatBRL, formatCompetencia } from '../../../shared/format';
import { D } from '../../../shared/decimal';
import { AvisoPremissas, SemLancamentos } from './Dashboard';
import { useCustos } from './CustosLayout';

export function CustosColaboradores() {
  const { dados, competencia } = useCustos();
  const navigate = useNavigate();
  const [busca, setBusca] = useState('');
  const [setor, setSetor] = useState('');
  const setores = dados.setores.map((s) => s.setor);
  const filtrados = useMemo(() => {
    const q = normalizarBusca(busca);
    return dados.lancamentos.filter((l) => (!q || normalizarBusca(`${l.matricula} ${l.nome}`).includes(q)) && (!setor || l.setor === setor));
  }, [dados, busca, setor]);
  const { sorted, th } = useSort(filtrados, { chave: 'matricula' }, {
    matricula: (l) => l.matricula,
    nome: (l) => l.nome,
    setor: (l) => l.setor,
    cargo: (l) => l.cargo,
    custo: (l) => Number(l.calculo.custoTotal),
  });
  const total = filtrados.reduce((s, l) => s.plus(l.calculo.custoTotal), new D(0));

  if (dados.lancamentos.length === 0)
    return (
      <>
        <AvisoPremissas dados={dados} />
        <SemLancamentos competencia={competencia} />
      </>
    );
  const abrir = (id: number) => navigate(`/custos/colaboradores/${id}?competencia=${competencia}`);
  return (
    <>
      <AvisoPremissas dados={dados} />
      <div className="toolbar">
        <Field label="Buscar por matrícula ou nome" className="grow">
          <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </Field>
        <Field label="Setor">
          <select value={setor} onChange={(e) => setSetor(e.target.value)}>
            <option value="">Todos</option>
            {setores.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </Field>
        <Link className="btn btn-primary" to={`/custos/colaboradores/novo?competencia=${competencia}`}>
          + Novo lançamento
        </Link>
      </div>
      <p className="muted small">
        {sorted.length} de {dados.lancamentos.length} lançamentos em {formatCompetencia(competencia)}. Abra uma pessoa para ver todos os componentes do custo e a memória de cálculo.
      </p>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              {th('matricula', 'Matrícula', { className: 'th-input' })}
              {th('nome', 'Nome', { className: 'th-input' })}
              {th('setor', 'Setor', { className: 'th-input' })}
              {th('cargo', 'Cargo', { className: 'th-input' })}
              {th('custo', 'Custo total', { className: 'th-calc num' })}
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 && (
              <tr className="empty-row">
                <td colSpan={5}>Nenhum lançamento com esses filtros.</td>
              </tr>
            )}
            {sorted.map((l) => (
              <tr key={l.id} className="clickable" onClick={() => abrir(l.id)}>
                <td>
                  <Link to={`/custos/colaboradores/${l.id}?competencia=${competencia}`} onClick={(e) => e.stopPropagation()}>
                    {l.matricula}
                  </Link>
                </td>
                <td>{l.nome}</td>
                <td>{l.setor}</td>
                <td>{l.cargo}</td>
                <td className="calc num">{formatBRL(l.calculo.custoTotal)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={4}>Total {setor || busca ? 'filtrado' : 'da competência'}</td>
              <td className="num">{formatBRL(total.toFixed())}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </>
  );
}
