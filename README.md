# NEXO Gestão — v1

Plataforma web em português do Brasil com dois módulos:

| Módulo | Linha | Origem da especificação | Áreas |
|---|---|---|---|
| **Controle de Férias** | NEXO DP | `fixtures/Controle_de_Ferias.xlsx` | Painel · Colaboradores · Férias · Calendário · Config |
| **Custo de Pessoal** | NEXO Gestão | `fixtures/Custo_Folha_e_Beneficios_por_Colaborador_e_Setor.xlsx` | Dashboard · Colaboradores · Resumo por setor · Premissas |

## Como rodar

Requisitos: Node.js 22.13 ou superior (usa o SQLite nativo `node:sqlite`, sem dependência compilada).

```powershell
npm install
npm run dev        # http://localhost:5180 (API + interface no mesmo servidor)
npm test           # 51 testes: motores, leitura dos anexos, API, permissões, transação
npm run typecheck
npm run build; npm start   # modo produção (serve dist/)
```

O banco fica em `data/nexo.db` (apague o arquivo para voltar à base vazia). Usuários de teste
(criados na primeira execução por `server/seed.ts`, senha definida no mesmo arquivo):

| Usuário | Férias | Custos |
|---|---|---|
| admin@nexo.local | ✔ | ✔ |
| ferias@nexo.local | ✔ | — |
| custos@nexo.local | — | ✔ |

A empresa começa **vazia**. Os dados fictícios dos anexos só entram por *Importar planilha* →
“Exemplo de férias / Exemplo de custos” (ou pelo envio dos próprios arquivos).

### Publicar na internet

O GitHub guarda o código, mas o **GitHub Pages não roda este sistema**: ele só entrega arquivos estáticos, e a
NEXO Gestão precisa de um servidor Node.js (login, cálculos e banco ficam no servidor). Aberto pelo Pages, ou com o
`index.html` aberto direto, aparece só um aviso explicando isso.

Para ter um endereço na internet, use uma hospedagem que rode Node.js 22.13+ e tenha **disco persistente** para o
banco SQLite (sem disco persistente, os dados somem a cada reinício):

- comando de build: `npm install && npm run build`; comando de início: `npm start` (a porta vem da variável `PORT`);
- `NEXO_DB` apontando para um arquivo dentro do disco persistente (ex.: `/data/nexo.db`);
- `COOKIE_SECURE=1` quando o endereço for HTTPS.

Antes de abrir para outras pessoas, troque as senhas dos usuários de teste: o repositório é público e a senha de
teste está em `server/seed.ts`.

### Demonstração no Netlify (dados fictícios)

O `netlify.toml` publica uma versão de demonstração que não precisa de banco externo:

- a interface sai do build do Vite (`dist/`) e a API roda na função `netlify/functions/api.mts`, que atende `/api/*`
  com a mesma aplicação Express do servidor local;
- a base SQLite inteira fica guardada no **Netlify Blobs** do site (loja `nexo-gestao-demo`). Cada cópia da função
  confere a versão antes de responder e só grava se ninguém gravou antes; havendo gravação simultânea, a resposta é
  409 e a próxima tentativa já usa a base atualizada (`server/netlify/demo.ts`);
- a base começa vazia, com os usuários de teste. Os botões *Exemplo de férias / Exemplo de custos* da tela
  *Importar planilha* carregam as planilhas fictícias;
- a variável de ambiente `NEXO_SENHA` (escopo *Functions*), se definida no Netlify, passa a ser a senha de todos os
  usuários. Sem ela, vale a senha de teste de `server/seed.ts`;
- `GET /api/saude` informa se a função, a base e as planilhas de exemplo estão disponíveis.

Serve para testar com uma ou poucas pessoas. **Não cadastre dados reais nesta versão**: para uso real, o próximo passo
é ligar o sistema a um banco Postgres (Supabase) com senhas guardadas nas variáveis de ambiente do Netlify.

## Arquitetura

```
shared/            regras de negócio usadas por servidor, importador, telas e testes
  dates.ts         datas civis (AAAA-MM-DD) + DATE/EDATE/EOMONTH com semântica do Excel
  decimal.ts       aritmética decimal (40 dígitos), taxas como fração exata (1/12, 1/9)
  format.ts        R$ 1.234,56 · dd/mm/aaaa · novembro/2026 · 19,7%
  ferias/engine.ts período concessivo, gozados/agendados, saldo, status, situação, calendário
  custos/engine.ts proventos, encargos, provisões, benefícios, resumo por setor, memória de cálculo
server/
  db.ts            esquema SQLite, transações e auditoria
  auth.ts          sessão por cookie HttpOnly, senha scrypt, permissões por módulo
  routes.ts        API; cada rota de dados valida sessão e permissão no servidor
  services/        CRUD de férias e custos (sempre filtrado pela empresa do usuário)
  import/          leitor .xlsx próprio, detecção do modelo, leitores, prévia e gravação
src/               React (páginas, componentes, gráficos SVG)
tests/             vitest + supertest com os dois anexos reais
```

Decisões principais

- **Um cálculo só.** Painel, cadastros, calendário, dashboard, importador e as prévias dos formulários chamam as
  mesmas funções de `shared/`. O servidor recalcula tudo a cada consulta; nenhum resultado calculado é gravado.
- **Datas civis.** Toda data é texto `AAAA-MM-DD` e a aritmética usa dias inteiros em UTC; “hoje” é a data civil no
  fuso da empresa (padrão `America/Sao_Paulo`).
- **Competência como fotografia.** Cada lançamento de custo pertence a uma competência e guarda setor, cargo e valores
  daquele mês; premissas são por empresa e competência. Criar um mês “copiando” outro gera registros independentes.
- **Importação em duas etapas.** O arquivo é lido e validado, a prévia fica guardada no servidor e a confirmação grava
  tudo numa única transação. Identidade: ID (férias), matrícula + competência (custos), ID + data inicial (lançamento).
- **Leitor .xlsx próprio** (`server/import/xlsx.ts`, sobre `fflate`). A biblioteca ExcelJS descarta o resultado salvo
  de fórmulas iguais a zero, o que impedia a conferência e a leitura de células de entrada com fórmula que dá 0.
- **Privacidade nos registros.** Auditoria grava autoria, data e quais campos mudaram — nunca salários ou observações;
  o log de erros do servidor não registra corpo de requisição.

## Conferência com os anexos (automatizada em `tests/`)

**Controle_de_Ferias.xlsx** — referência 30/11/2026 (data em que o Excel salvou `=TODAY()`):
15 colaboradores e 25 lançamentos lidos sem erro; as 5 colunas calculadas de cada colaborador (gozados, agendados,
saldo, dias até o limite, status) e duração/situação de cada lançamento coincidem com os valores salvos
(40 registros, 0 divergências). Cartões do painel: 15 · 2 · 6 · 1 · 1 · 180. Resumo por departamento: 110 · 130 · 180.
Linha “Pessoas de férias no mês” do calendário: 2,1,2,1,2,1,2,2,1,2,2,3.

**Custo_Folha_e_Beneficios...xlsx** — novembro/2026: 37 lançamentos (TOTAL GERAL ignorado), premissas 26,8% · 8% · 1/12 ·
1/9 · 35,8%. Dashboard: 37 · R$ 278.494,92 · R$ 7.526,89 · R$ 44.569,20. Totais da linha TOTAL GERAL e custo total
de cada uma das 37 linhas conferem no centavo; soma dos setores = soma individual.

## Diferenças conscientes em relação às planilhas

1. **Limites físicos removidos** (30 colaboradores, 150 lançamentos, fórmulas até a linha 200, 8 departamentos, 8 alertas,
   6 linhas de “de férias hoje”): o sistema trabalha com a quantidade cadastrada.
2. **Departamentos/setores fora da lista.** Na planilha de férias, quem tem departamento fora da aba Config some do
   resumo por departamento; no Resumo por Setor de custos, um setor não listado some e a conferência vira DIVERGENTE.
   O sistema inclui esses grupos (férias marca “fora da lista”), então os totais sempre fecham.
3. **Validação na entrada.** A planilha aceita lançamento com ID inexistente (conta nos cartões), aprovação vazia
   (conta no saldo) e duplicidade. O sistema recusa ID inexistente e aprovação fora da lista, e trata dois lançamentos
   do mesmo ID com a mesma data inicial como conflito.
4. **Ordem de apresentação.** Alertas aparecem do mais urgente para o menos urgente (a planilha usa a ordem do cadastro);
   o gráfico “Custo total por setor” ordena do maior para o menor custo. Os valores não mudam.
5. **Precisão.** Excel usa ponto flutuante binário; o sistema usa decimal e guarda 1/12 e 1/9 como frações exatas.
   Os resultados coincidem na precisão exibida; diferenças só aparecem além da 10ª casa.
6. **Peculiaridade reproduzida (para avaliação do RH):** para admissões em 29/02, em 28/02 de um ano não bissexto as
   fórmulas do Excel mantêm o período anterior com limite em 27/02 (dias até o limite = −1, status Crítico se houver
   saldo). No dia seguinte o período avança normalmente. O sistema reproduz o comportamento da planilha.
7. **Regra da planilha mantida:** um lançamento já iniciado e não terminado conta inteiro como “agendado” no saldo, e
   como “gozado” a partir do último dia — embora apareça “Em andamento” nesse dia.

## Pendências fora do escopo da v1

Recrutamento, ponto, banco de horas, SST, avaliação de desempenho, metas, loja, kits e pagamentos. O “Catálogo NEXO
Gestão” não veio anexo: a organização por linha (NEXO RH, DP, SST, Gestão) está refletida nos rótulos e na navegação.
O logo e o monograma em `public/brand/` foram recortados da imagem aprovada (fundo removido); substitua pelos arquivos
vetoriais oficiais quando estiverem disponíveis. Gestão de usuários pela interface também fica para a próxima versão
(hoje é feita no `seed.ts`/banco).
