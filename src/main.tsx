import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import '@fontsource-variable/figtree';
import './styles.css';
import { AuthProvider, RequireAuth, RequirePerm } from './auth';
import { ErrorBoundary } from './components/ui';
import { Home } from './pages/Home';
import { Login } from './pages/Login';
import { Importar } from './pages/Importar';
import { FeriasLayout } from './pages/ferias/FeriasLayout';
import { FeriasPainel } from './pages/ferias/Painel';
import { FeriasColaboradores } from './pages/ferias/Colaboradores';
import { FeriasLancamentos } from './pages/ferias/Lancamentos';
import { FeriasCalendario } from './pages/ferias/Calendario';
import { FeriasConfig } from './pages/ferias/Config';
import { CustosLayout } from './pages/custos/CustosLayout';
import { CustosDashboard } from './pages/custos/Dashboard';
import { CustosColaboradores } from './pages/custos/Colaboradores';
import { CustosDetalhe } from './pages/custos/Detalhe';
import { CustosSetores } from './pages/custos/Setores';
import { CustosPremissas } from './pages/custos/Premissas';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route element={<RequireAuth />}>
            <Route path="/" element={<Home />} />
            <Route path="/importar" element={<Importar />} />
            <Route
              path="/ferias"
              element={
                <RequirePerm modulo="ferias">
                  <FeriasLayout />
                </RequirePerm>
              }
            >
              <Route index element={<FeriasPainel />} />
              <Route path="colaboradores" element={<FeriasColaboradores />} />
              <Route path="lancamentos" element={<FeriasLancamentos />} />
              <Route path="calendario" element={<FeriasCalendario />} />
              <Route path="config" element={<FeriasConfig />} />
            </Route>
            <Route
              path="/custos"
              element={
                <RequirePerm modulo="custos">
                  <CustosLayout />
                </RequirePerm>
              }
            >
              <Route index element={<CustosDashboard />} />
              <Route path="colaboradores" element={<CustosColaboradores />} />
              <Route path="colaboradores/:id" element={<CustosDetalhe />} />
              <Route path="setores" element={<CustosSetores />} />
              <Route path="premissas" element={<CustosPremissas />} />
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>,
);
