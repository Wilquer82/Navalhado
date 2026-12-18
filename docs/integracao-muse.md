# Integração Muse dos profissionais — Navalhado

Cada profissional tem o Muse no próprio celular. Esse Muse acessa **só a agenda
dele** por uma chave individual, escopada e revogável. Nada de compartilhar
senha do painel nem token de admin.

> Conector MCP das duas pontas (cliente final agendando pela Muse dele +
> profissional gerenciando pela Muse dele): ver
> [`docs/conector-muse-navalhado.md`](conector-muse-navalhado.md).

## Como o admin gera e revoga chaves

Pré-requisito: login de admin no painel (JWT). A chave completa aparece **uma
única vez**, na resposta da criação. Entregue ao profissional para colar no
**cofre de credenciais do Muse dele** — nunca em chat, WhatsApp ou e-mail.
No banco fica só o prefixo visível + hash SHA-256 (com pepper opcional).

```bash
# Gerar (escopos e validade opcionais; padrão: todos os escopos, 180 dias)
curl -X POST "$API/api/admin/muse-chaves" \
  -H "Authorization: Bearer <token-admin>" \
  -H "Content-Type: application/json" \
  -d '{"profissionalId":"<id-do-profissional>","nome":"Muse do profissional"}'

# Listar (só prefixo, nunca a chave nem o hash)
curl "$API/api/admin/muse-chaves?profissionalId=<id-do-profissional>" \
  -H "Authorization: Bearer <token-admin>"

# Revogar (efeito imediato; perdeu o celular, revoga e gera outra)
curl -X DELETE "$API/api/admin/muse-chaves/<id-da-chave>" \
  -H "Authorization: Bearer <token-admin>"
```

Alternativa por script no servidor (mesma regra: chave impressa uma vez):

```bash
cd Back
MONGO_URI=... node scripts/gerar-chave-muse.js --profissional "Nome Exato"
```

Escopos disponíveis: `agenda:ler`, `agenda:escrever`, `bloqueios:escrever`,
`eventos:ler`, `clientes:ler`. Sem escopo de produtos, vendas, balanço do
salão, chave Pix ou dados de outros profissionais. A única informação
financeira do Muse é o **fechamento/comissão do próprio profissional**
(abaixo), sempre escopada pela chave.

## Como o Muse do profissional chama a API

Base: `$API/api/muse/v1`, header `Authorization: Bearer <chave-do-Muse>`.
O `profissionalId` vem **sempre da chave** — qualquer id no corpo é ignorado.

Leitura:

```bash
curl "$API/api/muse/v1/eu" -H "Authorization: Bearer <chave>"
curl "$API/api/muse/v1/agenda?data=2027-01-14" -H "Authorization: Bearer <chave>"
curl "$API/api/muse/v1/agenda?de=2027-01-14&ate=2027-01-20" -H "Authorization: Bearer <chave>"
curl "$API/api/muse/v1/horarios-disponiveis?data=2027-01-14&servicoId=<id>" -H "Authorization: Bearer <chave>"
curl "$API/api/muse/v1/servicos" -H "Authorization: Bearer <chave>"
curl "$API/api/muse/v1/clientes?busca=ana" -H "Authorization: Bearer <chave>"
```

Escrita — **toda escrita exige `Idempotency-Key`** única por intenção
(repetir a mesma chamada com a mesma chave e o mesmo corpo devolve a mesma
resposta sem duplicar; mesma chave com corpo diferente retorna 409; resposta de erro também fica gravada — corrigiu o pedido, use uma chave nova):

```bash
curl -X POST "$API/api/muse/v1/agendamentos" \
  -H "Authorization: Bearer <chave>" \
  -H "Idempotency-Key: <uuid-da-intencao>" \
  -H "Content-Type: application/json" \
  -d '{"servicoId":"<id>","data":"2027-01-14","horarioInicio":"11:00","nomeCliente":"Nome","telefoneCliente":"11999998888"}'

curl -X POST "$API/api/muse/v1/agendamentos/<id>/confirmar" \
  -H "Authorization: Bearer <chave>" -H "Idempotency-Key: <uuid>" \
  -H "Content-Type: application/json" -d '{}'

curl -X POST "$API/api/muse/v1/agendamentos/<id>/cancelar" \
  -H "Authorization: Bearer <chave>" -H "Idempotency-Key: <uuid>" \
  -H "Content-Type: application/json" -d '{"motivo":"cliente pediu"}'

curl -X POST "$API/api/muse/v1/agendamentos/<id>/remarcar" \
  -H "Authorization: Bearer <chave>" -H "Idempotency-Key: <uuid>" \
  -H "Content-Type: application/json" -d '{"data":"2027-01-15","horarioInicio":"11:00"}'

curl -X POST "$API/api/muse/v1/bloqueios" \
  -H "Authorization: Bearer <chave>" -H "Idempotency-Key: <uuid>" \
  -H "Content-Type: application/json" \
  -d '{"data":"2027-01-15","horarioInicio":"12:00","horarioFim":"13:00","motivo":"almoço"}'

curl -X DELETE "$API/api/muse/v1/bloqueios/<id>" \
  -H "Authorization: Bearer <chave>" -H "Idempotency-Key: <uuid>"

curl -X POST "$API/api/muse/v1/folgas" \
  -H "Authorization: Bearer <chave>" -H "Idempotency-Key: <uuid>" \
  -H "Content-Type: application/json" -d '{"data":"2027-01-16"}'
```

Antes de cancelar/remarcar, o Muse deve confirmar com o profissional.

## Briefing, fechamento, clientes sumidos e lista de espera

Tudo escopado à própria agenda. Exemplos de comandos do profissional e a
chamada correspondente:

```bash
# "Como está meu dia?" — agenda, novos e não confirmados (agenda:ler)
curl "$API/api/muse/v1/briefing?data=2027-01-14" -H "Authorization: Bearer <chave>"

# "Quanto fiz hoje?" — atendimentos, faltas, comissão PRÓPRIA e quem
# ainda não confirmou amanhã (agenda:ler)
curl "$API/api/muse/v1/fechamento?data=2027-01-14" -H "Authorization: Bearer <chave>"

# "Quem sumiu?" — sem voltar há X dias (padrão 45), com link wa.me pronto.
# NADA é enviado: o profissional aprova antes de abrir o link (clientes:ler)
curl "$API/api/muse/v1/clientes-sumidos?dias=45" -H "Authorization: Bearer <chave>"
```

Lista de espera acionável: quando um horário abre (cancelamento ou
remarcação, por qualquer canal), o backend gera sugestões para o
profissional dono com quem da lista combina (mesmo serviço, profissional
igual ou qualquer um, janela de data/horário preferida) e um evento
`horario_liberado` na caixa de eventos. A mensagem vai pronta no link
`wa.me`, mas **nunca é enviada automaticamente** — o Muse mostra a
sugestão, o profissional aprova, e só então aciona e abre o link:

```bash
# Sugestões pendentes (eventos:ler)
curl "$API/api/muse/v1/lista-espera/sugestoes" -H "Authorization: Bearer <chave>"

# Profissional aprovou chamar: marca acionada (agenda:escrever + idempotência)
curl -X POST "$API/api/muse/v1/lista-espera/sugestoes/<id>/acionar" \
  -H "Authorization: Bearer <chave>" -H "Idempotency-Key: <uuid>" \
  -H "Content-Type: application/json" -d '{}'

# Não quer chamar: descarta a sugestão
curl -X POST "$API/api/muse/v1/lista-espera/sugestoes/<id>/descartar" \
  -H "Authorization: Bearer <chave>" -H "Idempotency-Key: <uuid>" \
  -H "Content-Type: application/json" -d '{}'
```

Ao entrar na lista de espera o cliente pode informar janela preferida
(`dataPreferida`, `horarioInicioPreferido`, `horarioFimPreferido` no
`POST /api/lista-espera`); sem janela, qualquer horário do serviço serve.

## Comanda, relatórios do dono e política anti-falta (painel/admin)

- **Comanda**: ao iniciar o atendimento abre a comanda ligada ao
  agendamento; ao finalizar (painel, botão "Finalizar (comanda)" ou
  `POST /api/agendamentos/:id/finalizar` com `formaPagamento`, `desconto`
  e `produtos` opcionais) ela fecha com serviço + produtos, forma de
  pagamento e comissão pela regra do profissional (% sobre o serviço
  líquido do desconto proporcional). Finalizar de novo devolve a mesma
  comanda, sem duplicar nem baixar estoque outra vez. Fechamento do dia:
  `GET /api/vendas/fechamento-dia?data=YYYY-MM-DD` (admin: salão inteiro;
  profissional: só o próprio), com totais por forma de pagamento e por
  profissional.
- **Relatórios/exportação (só admin)**: `GET /api/admin/relatorios?periodo=dia|semana|mes&data=YYYY-MM-DD`
  (faturamento, por profissional/serviço, faltas/cancelamentos, clientes
  sem voltar) e `GET /api/admin/exportar/clientes|agendamentos|financeiro?de=&ate=`
  em CSV. No painel, aba **Gestão** (só admin). Profissional não exporta a
  base dos outros.
- **Política anti-falta (admin configura na aba Gestão ou
  `PUT /api/configuracao`)**: padrão **desligada** — sinal Pix só opcional,
  como sempre foi. Ao ligar: antecedência mínima de cancelamento do
  cliente (`POST /api/agendamentos/:id/cancelar-cliente` com o telefone),
  sinal seletivo só em horário de pico (dias/janela configuráveis) e/ou
  para cliente com falta anterior, percentual ou valor fixo do sinal,
  desconto do sinal e texto de reembolso exibido ao cliente antes de
  confirmar (tela pública lê `GET /api/configuracao/publica` e
  `POST /api/agendamentos/avaliar-sinal`). Não ligue sinal para todo mundo:
  afasta cliente novo; o seletivo protege a agenda onde ela sangra.

## Avisos ao profissional: caixa de eventos + polling

Ao criar/cancelar/remarcar (site, painel ou Muse), o backend grava eventos
`novo_agendamento`, `cancelado`, `remarcado`, `lembrete_15min` e
`horario_liberado` (quando há sugestão de lista de espera aguardando aprovação) (disponível
15 minutos antes do atendimento) na caixa do profissional, com deduplicação.
Cancelar invalida o lembrete pendente; remarcar invalida o antigo e cria novo.

O Muse consulta a cada 1–2 minutos no expediente (e ao abrir), avisa o
profissional e confirma com `ack`. Guarde o `proximoCursor` e passe em
`desde` na próxima consulta:

```bash
curl "$API/api/muse/v1/eventos" -H "Authorization: Bearer <chave>"
curl "$API/api/muse/v1/eventos?desde=<proximoCursor>" -H "Authorization: Bearer <chave>"
curl -X POST "$API/api/muse/v1/eventos/<id>/ack" \
  -H "Authorization: Bearer <chave>" -H "Idempotency-Key: <uuid>" \
  -H "Content-Type: application/json" -d '{}'
```

Evento sem ack continua na caixa e é entregue de novo — ninguém perde aviso,
e o ack evita repetição. Limite honesto: o aviso chega quando o Muse roda a
consulta; não é push instantâneo garantido.

Push PWA do profissional (complemento): o backend guarda assinaturas por
profissional (`POST /api/muse/v1/push-assinatura` ou
`POST /api/profissional/push-assinatura` logado no painel) e tenta push no
novo agendamento e no lembrete vencido, reusando o VAPID existente. Falta a
tela do painel pedir a permissão e registrar a assinatura no aparelho — até
lá, polling é o canal principal. No Render free a API pode dormir: configure
monitoramento de uptime em `GET /health` (leve, sem dados) para mantê-la
acordada no expediente, senão o lembrete atrasa.

## Avisos ao cliente sem API do WhatsApp

- **Link `wa.me` de 1 toque** (já existe): a agenda do Muse/painel traz
  `whatsappConfirmacao` e `whatsappLembrete` com mensagem pronta; quem envia
  é a pessoa, no WhatsApp dela. Nada de automação não oficial/disparo em massa.
- **Push PWA do cliente** (já existe): lembrete de 15 min para agendamento
  confirmado, se o cliente autorizou. Exige VAPID configurado (abaixo).
- **Calendário**: a tela de sucesso do site gera Google Calendar/.ics com
  alarme de 15 min.

Confirmação de agendamento é ação autenticada do profissional/admin (painel ou
Muse). O cliente **não** recebe link/token de confirmação, e o antigo
`GET /api/agendamentos/confirmar/:token` responde 410.

## Senhas e recuperação

- Não existe mais senha padrão semeada. Admin nasce só de
  `ADMIN_EMAIL`/`ADMIN_PASSWORD` (mínimo 8) ou do script
  `Back/scripts/criar-ou-redefinir-admin.js`; profissional, do painel
  (admin define senha temporária de 8+) ou de `PROFISSIONAL_EMAIL`/
  `PROFISSIONAL_PASSWORD`. Primeiro login força a troca (token restrito só
  libera trocar a senha). Login com a senha fraca antiga também força troca.
- Troca de senha: `POST /api/auth/alterar-senha` logado + senha atual; grava
  só hash bcrypt.
- Recuperação por e-mail foi removida (responde 410): profissional pede ao
  admin para redefinir o acesso no painel; admin usa o script no servidor.
- Rotação: trocou `JWT_SECRET` no Render, todos os tokens do painel caem
  (relogin). Chave Muse vazada: revogue e gere outra, sem mexer na senha.
  Se definir `MUSE_KEY_PEPPER` depois de gerar chaves, as chaves antigas
  param de validar — defina antes de gerar as primeiras, ou gere de novo.

## Variáveis de ambiente (Render, serviço da API)

| Variável | Uso |
|---|---|
| `NODE_ENV=production` | Obrigatório (sem ele, proteções de produção não ligam) |
| `JWT_SECRET` | Longo e aleatório; **sem ele a API não sobe em produção** |
| `MONGO_URI` (ou `MONGODB_URI`) | Banco; sem ele a API não sobe em produção |
| `CORS_ORIGINS` | Origens do front separadas por vírgula, sem localhost |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Só para criar o admin na primeira subida; remover a senha depois |
| `PROFISSIONAL_EMAIL` / `PROFISSIONAL_PASSWORD` / `PROFISSIONAL_NOME` / `PROFISSIONAL_TELEFONE` | Login inicial de um profissional (opcional) |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | Push do cliente e do profissional |
| `VITE_VAPID_PUBLIC_KEY` (front, build) | Mesma chave pública VAPID |
| `VITE_API` (front, build) | URL da API com `/api` no fim |
| `MUSE_KEY_PEPPER` | Opcional; segredo extra no hash das chaves Muse |
| `NAVALHADO_MODO_DEMONSTRACAO` | Só demonstração (dez/2026): `true` suspende a troca obrigatória de senha só do admin de teste. **Remover e trocar a senha do admin antes de dados reais/janeiro.** Opcional: `NAVALHADO_DEMO_ADMIN_EMAIL` escopa a um admin |

Health check do Render e uptime externo: `GET /health` (também `/api/health`).

## Limites conhecidos

- Rate limit em memória por processo (login, agendamento público, Muse por
  chave/IP): suficiente para 1 instância; várias instâncias pediriam Redis.
- Auditoria (`AuditoriaAcesso`) e eventos são best-effort em relação à
  operação principal: falha é logada, não desfaz o agendamento.
- Token do painel dura 8h, sem refresh/revogação no servidor; redefinir a
  senha de alguém só vale no próximo login dele.
