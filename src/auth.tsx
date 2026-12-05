import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api } from './api';
import { Loading } from './components/ui';

export interface Usuario {
  nome: string;
  email: string;
  empresa: string;
  admin: boolean;
  permissoes: { ferias: boolean; custos: boolean };
}

interface AuthCtx {
  usuario: Usuario | null;
  carregando: boolean;
  recarregar: () => Promise<void>;
  sair: () => Promise<void>;
}

const Ctx = createContext<AuthCtx>(null as never);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [carregando, setCarregando] = useState(true);
  const navigate = useNavigate();

  const recarregar = useCallback(async () => {
    try {
      const r = await api<{ usuario: Usuario }>('/api/auth/me');
      setUsuario(r.usuario);
    } catch {
      setUsuario(null);
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    void recarregar();
    const onUnauth = () => {
      setUsuario(null);
      navigate('/login', { replace: true });
    };
    window.addEventListener('nexo:nao-autenticado', onUnauth);
    return () => window.removeEventListener('nexo:nao-autenticado', onUnauth);
  }, [recarregar, navigate]);

  const sair = useCallback(async () => {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    setUsuario(null);
    navigate('/login', { replace: true });
  }, [navigate]);

  return <Ctx.Provider value={{ usuario, carregando, recarregar, sair }}>{children}</Ctx.Provider>;
}

export function RequireAuth() {
  const { usuario, carregando } = useAuth();
  const loc = useLocation();
  if (carregando) return <Loading />;
  if (!usuario) return <Navigate to="/login" replace state={{ de: loc.pathname + loc.search }} />;
  return <Outlet />;
}

export function RequirePerm({ modulo, children }: { modulo: 'ferias' | 'custos'; children: ReactNode }) {
  const { usuario } = useAuth();
  if (!usuario?.permissoes[modulo])
    return (
      <div className="page">
        <div className="notice danger">
          <div>
            <strong>Acesso não liberado</strong>
            Seu usuário não tem permissão para o módulo {modulo === 'ferias' ? 'Controle de Férias' : 'Custo de Pessoal'}. Peça a liberação ao administrador.
          </div>
        </div>
        <a className="btn" href="/">
          Voltar ao início
        </a>
      </div>
    );
  return <>{children}</>;
}
