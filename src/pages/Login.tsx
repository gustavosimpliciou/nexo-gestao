import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ApiError, api } from '../api';
import { useAuth } from '../auth';
import { Field } from '../components/ui';

export function Login() {
  const { usuario, recarregar } = useAuth();
  const navigate = useNavigate();
  const loc = useLocation();
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  if (usuario) return <Navigate to="/" replace />;

  async function entrar(e: FormEvent) {
    e.preventDefault();
    setErro('');
    setEnviando(true);
    try {
      await api('/api/auth/login', { body: { email, senha } });
      await recarregar();
      navigate((loc.state as { de?: string } | null)?.de ?? '/', { replace: true });
    } catch (err) {
      setErro(err instanceof ApiError ? err.message : 'Falha de conexão.');
    } finally {
      setEnviando(false);
    }
  }

  return (
    <main className="login">
      <form className="login-card" onSubmit={entrar} noValidate>
        <div className="login-brandbox">
          <img src="/brand/logo-nexo-gestao.png" alt="NEXO Gestão" style={{ height: 110 }} />
        </div>
        <h1 style={{ fontSize: 20, margin: '0 0 16px', color: 'var(--green)' }}>Entrar</h1>
        <div className="stack">
          <Field label="E-mail">
            <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
          </Field>
          <Field label="Senha">
            <input type="password" autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} required />
          </Field>
        </div>
        {erro && (
          <p className="form-error" role="alert">
            {erro}
          </p>
        )}
        <button className="btn btn-primary" style={{ width: '100%', marginTop: 18 }} disabled={enviando}>
          {enviando ? 'Entrando…' : 'Entrar'}
        </button>
        {(import.meta.env.DEV || import.meta.env.VITE_NEXO_DEMO === '1') && (
          <p className="muted small" style={{ marginTop: 16 }}>
            {import.meta.env.DEV ? 'Ambiente de desenvolvimento' : 'Demonstração com dados fictícios — não cadastre dados reais aqui'} — usuários de teste em{' '}
            <code>server/seed.ts</code>: admin@nexo.local (férias e custos), ferias@nexo.local (só férias), custos@nexo.local (só custos).
          </p>
        )}
      </form>
    </main>
  );
}
