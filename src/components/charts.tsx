import { useEffect, useRef, useState } from 'react';

export interface Serie {
  chave: string;
  rotulo: string;
  cor: string;
}
export interface LinhaGrafico {
  rotulo: string;
  valores: Record<string, number>;
}

function niceStep(max: number, alvo = 4) {
  if (max <= 0) return 1;
  const bruto = max / alvo;
  const pot = 10 ** Math.floor(Math.log10(bruto));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * pot >= bruto) return m * pot;
  return 10 * pot;
}

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.floor(e.contentRect.width))));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return { ref, w };
}

/** Barra com a ponta de dados arredondada (4px) e a base reta. */
function barPath(x: number, y: number, w: number, h: number, arredondar: boolean) {
  if (w <= 0) return '';
  const r = arredondar ? Math.min(4, w, h / 2) : 0;
  return `M${x},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h - r} Q${x + w},${y + h} ${x + w - r},${y + h} H${x} Z`;
}

/**
 * Barras horizontais (simples ou empilhadas) com eixo único, legenda para 2+ séries,
 * dica ao passar o mouse/foco e alternância para tabela.
 */
export function BarrasHorizontais({
  series,
  linhas,
  formatar,
  formatarEixo,
  descricao,
  rotuloTotal = 'Total',
}: {
  series: Serie[];
  linhas: LinhaGrafico[];
  formatar: (n: number) => string;
  formatarEixo?: (n: number) => string;
  descricao: string;
  rotuloTotal?: string;
}) {
  const { ref, w } = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [tabela, setTabela] = useState(false);
  const labelW = Math.min(170, Math.max(96, Math.floor(w * 0.24)));
  const valorW = 112;
  const plotW = Math.max(80, w - labelW - valorW);
  const banda = 40;
  const barH = 22;
  const top = 8;
  const eixoH = 24;
  const totais = linhas.map((l) => series.reduce((s, x) => s + (l.valores[x.chave] ?? 0), 0));
  const max = Math.max(0, ...totais);
  const step = niceStep(max);
  const dominio = Math.max(step, Math.ceil(max / step) * step);
  const x = (v: number) => (v / dominio) * plotW;
  const ticks: number[] = [];
  for (let t = 0; t <= dominio + 1e-9; t += step) ticks.push(t);
  const h = top + linhas.length * banda + eixoH;
  const fmtEixo = formatarEixo ?? formatar;

  return (
    <div className="chart" ref={ref}>
      <div className="card-head" style={{ alignItems: 'center' }}>
        {series.length > 1 ? (
          <div className="chart-legend" aria-label="Legenda">
            {series.map((s) => (
              <span key={s.chave}>
                <i style={{ background: s.cor }} /> {s.rotulo}
              </span>
            ))}
          </div>
        ) : (
          <span />
        )}
        <button className="btn-link small" onClick={() => setTabela((t) => !t)} aria-pressed={tabela}>
          {tabela ? 'Ver gráfico' : 'Ver tabela'}
        </button>
      </div>
      {tabela ? (
        <div className="table-wrap flat">
          <table className="table">
            <caption className="sr-only">{descricao}</caption>
            <thead>
              <tr>
                <th>Categoria</th>
                {series.map((s) => (
                  <th key={s.chave} className="num">
                    {s.rotulo}
                  </th>
                ))}
                {series.length > 1 && <th className="num">{rotuloTotal}</th>}
              </tr>
            </thead>
            <tbody>
              {linhas.map((l, i) => (
                <tr key={l.rotulo}>
                  <td>{l.rotulo}</td>
                  {series.map((s) => (
                    <td key={s.chave} className="num">
                      {formatar(l.valores[s.chave] ?? 0)}
                    </td>
                  ))}
                  {series.length > 1 && <td className="num">{formatar(totais[i])}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <svg viewBox={`0 0 ${w} ${h}`} height={h} role="img" aria-label={descricao}>
            <g className="grid" transform={`translate(${labelW},${top})`}>
              {ticks.map((t) => (
                <line key={t} x1={x(t)} x2={x(t)} y1={0} y2={linhas.length * banda} />
              ))}
            </g>
            <g className="axis" transform={`translate(${labelW},${top + linhas.length * banda + 16})`}>
              {ticks.map((t, i) => (
                <text key={t} x={x(t)} textAnchor={i === 0 ? 'start' : 'middle'}>
                  {fmtEixo(t)}
                </text>
              ))}
            </g>
            {linhas.map((l, i) => {
              const y = top + i * banda + (banda - barH) / 2;
              let acc = 0;
              const visiveis = series.filter((s) => (l.valores[s.chave] ?? 0) > 0);
              const ultima = visiveis[visiveis.length - 1]?.chave;
              const rotulo = l.rotulo.length > 22 ? `${l.rotulo.slice(0, 21)}…` : l.rotulo;
              return (
                <g key={l.rotulo}>
                  <text className="lbl" x={labelW - 10} y={y + barH / 2 + 4} textAnchor="end">
                    <title>{l.rotulo}</title>
                    {rotulo}
                  </text>
                  {series.map((s) => {
                    const v = l.valores[s.chave] ?? 0;
                    if (v <= 0) return null;
                    const x0 = labelW + x(acc);
                    const wSeg = x(v);
                    acc += v;
                    const eUltima = s.chave === ultima;
                    // 2px de superfície entre segmentos empilhados
                    return <path key={s.chave} d={barPath(x0, y, eUltima ? wSeg : Math.max(0, wSeg - 2), barH, eUltima)} fill={s.cor} />;
                  })}
                  <text className="val" x={labelW + x(totais[i]) + 8} y={y + barH / 2 + 4}>
                    {formatar(totais[i])}
                  </text>
                  <rect
                    className="hit"
                    x={0}
                    y={top + i * banda}
                    width={w}
                    height={banda}
                    tabIndex={0}
                    aria-label={`${l.rotulo}: ${series.map((s) => `${s.rotulo} ${formatar(l.valores[s.chave] ?? 0)}`).join(', ')}${series.length > 1 ? `, ${rotuloTotal.toLowerCase()} ${formatar(totais[i])}` : ''}`}
                    onMouseEnter={() => setHover(i)}
                    onMouseLeave={() => setHover(null)}
                    onFocus={() => setHover(i)}
                    onBlur={() => setHover(null)}
                  />
                </g>
              );
            })}
          </svg>
          {hover !== null && linhas[hover] && (
            <div className="tooltip" style={{ left: Math.min(w - 200, labelW + x(totais[hover]) / 2), top: top + hover * banda + banda }}>
              <b>{linhas[hover].rotulo}</b>
              {series.map((s) => (
                <div className="row" key={s.chave}>
                  <span>
                    <i style={{ background: s.cor }} />
                    {s.rotulo}
                  </span>
                  <span className="num">{formatar(linhas[hover].valores[s.chave] ?? 0)}</span>
                </div>
              ))}
              {series.length > 1 && (
                <div className="row" style={{ borderTop: '1px solid var(--line-2)', marginTop: 4, paddingTop: 4 }}>
                  <span>{rotuloTotal}</span>
                  <span className="num">{formatar(totais[hover])}</span>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
