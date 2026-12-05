import type { ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { useAuth } from '../auth';
import { Icon } from './ui';

/** Barra superior das áreas de trabalho: verde profundo para navegação, dourado só no detalhe. */
export function TopBar({ linha, modulo }: { linha?: string; modulo?: string }) {
  const { usuario, sair } = useAuth();
  return (
    <header className="topbar">
      <Link to="/" className="topbar-brand" aria-label="NEXO Gestão — início">
        <img src="/brand/marca-n.png" alt="" />
        <strong>NEXO</strong>
      </Link>
      {modulo && (
        <>
          <span className="topbar-sep" />
          <div className="topbar-modulo">
            <small>{linha}</small>
            <span>{modulo}</span>
          </div>
        </>
      )}
      <span className="topbar-spacer" />
      <Link to="/importar" className="btn-ghost-light">
        {Icon.importar(18)} <span>Importar planilha</span>
      </Link>
      <div className="topbar-user">
        <span>{usuario?.nome}</span>
        <button className="link-light" onClick={() => void sair()}>
          Sair
        </button>
      </div>
    </header>
  );
}

export function ModuleHeader({ titulo, contexto, abas }: { titulo: string; contexto?: ReactNode; abas: { to: string; rotulo: string; end?: boolean }[] }) {
  const { search } = useLocation();
  return (
    <div className="modhead">
      <div className="modhead-row">
        <h1>{titulo}</h1>
        {contexto && <div className="modhead-ctx">{contexto}</div>}
      </div>
      <nav className="tabs" aria-label={`Áreas de ${titulo}`}>
        {abas.map((a) => (
          <NavLink key={a.to} to={{ pathname: a.to, search }} end={a.end} className={({ isActive }) => (isActive ? 'active' : '')}>
            {a.rotulo}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
