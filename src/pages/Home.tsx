import { Link } from 'react-router-dom';
import { useAuth } from '../auth';
import { useApi } from '../api';
import { Icon } from '../components/ui';
import { formatCompetencia } from '../../shared/format';

interface Inicio {
  ferias?: { colaboradores: number };
  custos?: { competencias: number; ultima: string | null };
}

export function Home() {
  const { usuario, sair } = useAuth();
  const { data } = useApi<Inicio>('/api/inicio');

  const sistemas = [
    {
      chave: 'ferias' as const,
      linha: 'NEXO DP',
      nome: 'Controle de Férias',
      to: '/ferias',
      info: data?.ferias ? (data.ferias.colaboradores ? `${data.ferias.colaboradores} colaboradores cadastrados` : 'Base vazia — importe ou cadastre') : '',
    },
    {
      chave: 'custos' as const,
      linha: 'NEXO Gestão',
      nome: 'Custo de Pessoal',
      to: data?.custos?.ultima ? `/custos?competencia=${data.custos.ultima}` : '/custos',
      info: data?.custos ? (data.custos.ultima ? `Última competência: ${formatCompetencia(data.custos.ultima)}` : 'Base vazia — importe ou cadastre') : '',
    },
  ];

  return (
    <main className="home">
      <div className="home-top">
        <Link to="/" className="home-logo" aria-label="NEXO Gestão">
          <img src="/brand/logo-nexo-gestao.png" alt="NEXO Gestão" />
        </Link>
        <div className="home-actions">
          <Link to="/importar" className="btn-outline-light">
            {Icon.importar()} Importar planilha
          </Link>
          <div className="home-user">
            <span>
              {usuario?.nome} · {usuario?.empresa}
            </span>
            <button className="link-light" onClick={() => void sair()}>
              Sair
            </button>
          </div>
        </div>
      </div>

      <section className="home-hero">
        <h1 className="home-title">
          Seu espaço
          <br />
          de gestão
        </h1>
        <div className="home-mono" aria-hidden="true">
          <img src="/brand/monograma-n.png" alt="" />
        </div>
      </section>

      <section className="home-sistemas" aria-labelledby="meus-sistemas">
        <h2 id="meus-sistemas">Meus sistemas</h2>
        <div className="sistemas">
          {sistemas.map((s) =>
            usuario?.permissoes[s.chave] ? (
              <Link key={s.chave} to={s.to} className="sistema">
                <span className="sistema-linha">{s.linha}</span>
                <span className="sistema-nome">
                  {s.nome} {Icon.seta()}
                </span>
                <span className="sistema-info">{s.info}</span>
              </Link>
            ) : (
              <div key={s.chave} className="sistema" aria-disabled="true">
                <span className="sistema-linha">{s.linha}</span>
                <span className="sistema-nome">
                  {s.nome} {Icon.cadeado()}
                </span>
                <span className="sistema-info">Acesso não liberado para o seu usuário</span>
              </div>
            ),
          )}
        </div>
      </section>
    </main>
  );
}
