# Atualização do app em rede fraca (02/12/2026)

## O que foi visto

- Em 28/11, entre 08:15 e 08:41, o celular da vendedora mostrou
  "Sem conexão com o servidor". Essa frase saiu do app em 26/11 às 11:38
  (PR #45). Então, dois dias depois, o celular ainda rodava a versão de
  17/11 (kg-v83) ou uma mais antiga. As versões kg-v85, kg-v86 e kg-v87,
  publicadas em 26/11, não tinham chegado ao aparelho.
- Nenhuma tentativa de login chegou ao Supabase nesse intervalo. Às 10:09
  (13:09 UTC) a vendedora entrou normalmente pelo Android (Chrome 157).
- Nas últimas 24 horas antes desta análise, o Android não fez nenhuma
  chamada ao Supabase. O Supabase está saudável.
- Os 22 arquivos que o app guarda no aparelho abrem normalmente no site
  (código 200).

## O defeito confirmado

O `sw.js` baixava os 22 arquivos de uma vez (`cache.addAll`, cerca de
2,8 MB). Se um único arquivo falhasse, a versão nova inteira era descartada
e o aparelho continuava na versão antiga. Isso valia até para o
`pdf.worker.min.js` (1 MB), que só é usado ao abrir um PDF.

O defeito foi reproduzido num Edge real e local, com o `pdf.worker` caindo
na rede:

- código de hoje: a versão nova vira `redundant` e o app fica na antiga;
- código corrigido: a versão nova é ativada, o `pdf.worker` é reaproveitado
  da versão anterior e o login abre normalmente.

Não há prova de que isso aconteceu no celular da vendedora. É a explicação
mais provável para o celular ter ficado dois dias numa versão antiga, mas
ela ainda precisa de confirmação.

## A correção (menor possível)

- `ASSETS_ESSENCIAIS`: HTML, `app.js`, estilos, manifesto, logos e ícones
  pequenos. Continuam obrigatórios: se um falhar, a versão anterior fica
  inteira, sem misturar duas versões.
- `ASSETS_OPCIONAIS`: bibliotecas e fontes do PDF e os ícones de 512 px.
  Cada um é baixado separadamente, com limite de 20 segundos. Se falhar,
  fica a cópia da versão anterior. Sem cópia, o arquivo é baixado quando
  for usado (as regras de cache que já existiam fazem isso).
- O cache de dados (`kg-v23-data`) e a fila offline não foram tocados.
- Não mexe no banco, no login nem nos pedidos.

## O que continua em aberto

- A tela preta no Wi-Fi, mesmo numa aba anônima. Aba anônima não usa o
  cache do app, então isso aponta para a rede (o Wi-Fi não alcançava o
  site), e não para o app.
- A falha no 4G aconteceu com a versão antiga, que só tinha a ligação
  direta com o Supabase. O endereço `/acesso` (PR #48) ainda não foi
  testado no celular da vendedora.
