# Conector Muse do Navalhado — duas pontas (v1, uso interno)

Servidor MCP somente do Salão Navalhado (uma barbearia, 3 profissionais),
pronto para o início de uso em janeiro/2027. **Não** é submissão à
Muse Connector Platform da Meta e **não** tem OAuth nesta etapa — os dois
são a etapa seguinte (ver "O que falta" no fim).

## Transporte

- Endpoint: `POST /api/mcp` no backend (`navalhadoback.onrender.com`).
- JSON-RPC 2.0 sem estado: `initialize`, `ping`, `tools/list`,
  `tools/call` e notificações (`notifications/*` → HTTP 202).
  `GET /api/mcp` responde 405 (sem stream SSE nesta v1).
- O MCP é camada fina: cada ferramenta chama a rota interna que já
  existe (pública do cliente final ou `/api/muse/v1` do profissional),
  reaproveitando autenticação, escopos, idempotência, rate limit e a
  regra de agenda dos serviços do repo. Sem acesso direto ao banco e
  sem regra duplicada.
- Resultado da ferramenta: `content` de texto com o JSON da rota e
  `structuredContent` com o mesmo objeto; erro da rota (4xx/5xx) volta
  com `isError: true` e o corpo de erro original.

Exemplo:

```bash
curl -X POST https://navalhadoback.onrender.com/api/mcp \
  -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

## Autenticação

### Ponta do profissional

- Header `Authorization: Bearer <chave Muse>` — a mesma chave individual
  revogável de `docs/integracao-muse.md`, gerada pelo admin na instalação.
  O `profissionalId` vem sempre da chave; nenhum argumento muda isso.
- Escopos atuais valem igual (`agenda:ler`, `agenda:escrever`,
  `bloqueios:escrever`, `eventos:ler`, `clientes:ler`). Chave sem o
  escopo recebe o mesmo 403 da API, como `isError` na ferramenta.
- Toda escrita exige o argumento `idempotencyKey`, encaminhado como
  header `Idempotency-Key`: repetir com o mesmo corpo devolve a mesma
  resposta; mesma chave com corpo diferente dá 409.

### Ponta do cliente final

- Leitura e agendamento são públicos, com os limites anti-abuso
  existentes das rotas públicas. `Authorization` nunca é encaminhado
  nas ferramentas do cliente.
- Ao agendar, a resposta traz `tokenCliente`: token assinado (JWT,
  180 dias) vinculado àquele agendamento e ao telefone normalizado.
  É a identidade leve para `meus_agendamentos`,
  `remarcar_meu_agendamento` e `cancelar_meu_agendamento`.
  Telefone sozinho não lista nada; token de outro agendamento é
  barrado com 403.
- Limitação conhecida da v1: quem agenda usando o telefone de outra
  pessoa recebe o token daquele agendamento. Conta/OAuth do cliente
  final resolve isso na etapa de submissão à Meta.
- O token **não confirma** agendamento: confirmação continua ação
  autenticada do profissional/admin.

## Ferramentas

### Cliente final

| Ferramenta | Classe | Rota interna |
|---|---|---|
| `listar_profissionais` | Read | `GET /api/profissionais` (retorno filtrado: id, nome, foto, especialidade, bio) |
| `servicos_do_profissional` | Read | `GET /api/profissionais/:id/servicos` |
| `horarios_disponiveis` | Read | `GET /api/profissionais/:id/horarios-disponiveis` |
| `agendar` | Write | `POST /api/agendamentos` (retorna `tokenCliente` e política anti-falta) |
| `meus_agendamentos` | Read | `POST /api/agendamentos/meus` (novo) |
| `remarcar_meu_agendamento` | Write | `POST /api/agendamentos/:id/remarcar-cliente` (novo) |
| `cancelar_meu_agendamento` | Write | `POST /api/agendamentos/:id/cancelar-cliente` (aceita `tokenCliente` ou telefone) |

Regras do cliente final:

- Sem Pix nesta etapa: se o horário exigir sinal (política anti-falta
  ativa, pico/falta anterior), `agendar`/`remarcar_meu_agendamento`
  retornam erro com a política e a orientação de falar com o salão.
- Remarcar/cancelar respeitam a antecedência mínima da política
  anti-falta sobre o horário original; fora do prazo, 409 com a
  política pública no corpo.
- Duplicidade de horário é barrada pela mesma validação do painel
  (conflito com intervalo entre atendimentos + índice único): 409.

### Profissional

| Ferramenta | Classe | Rota interna |
|---|---|---|
| `profissional_eu` | Read | `GET /api/muse/v1/eu` |
| `profissional_briefing` | Read | `GET /api/muse/v1/briefing` |
| `profissional_agenda` | Read | `GET /api/muse/v1/agenda` |
| `profissional_horarios_disponiveis` | Read | `GET /api/muse/v1/horarios-disponiveis` |
| `profissional_servicos` | Read | `GET /api/muse/v1/servicos` |
| `profissional_criar_agendamento` | Write | `POST /api/muse/v1/agendamentos` |
| `profissional_confirmar_agendamento` | Write | `POST /api/muse/v1/agendamentos/:id/confirmar` |
| `profissional_remarcar_agendamento` | Write | `POST /api/muse/v1/agendamentos/:id/remarcar` |
| `profissional_cancelar_agendamento` | Write | `POST /api/muse/v1/agendamentos/:id/cancelar` |
| `profissional_criar_bloqueio` | Write | `POST /api/muse/v1/bloqueios` |
| `profissional_remover_bloqueio` | Write | `DELETE /api/muse/v1/bloqueios/:id` |
| `profissional_registrar_folga` | Write | `POST /api/muse/v1/folgas` |
| `profissional_lista_espera_sugestoes` | Read | `GET /api/muse/v1/lista-espera/sugestoes` |
| `profissional_clientes_sumidos` | Read | `GET /api/muse/v1/clientes-sumidos` |
| `profissional_eventos` | Read | `GET /api/muse/v1/eventos` |
| `profissional_confirmar_evento` | Write | `POST /api/muse/v1/eventos/:id/ack` |

Fora da v1 de propósito: caixa/comanda, produtos, vendas, comissão,
fechamento financeiro e sinal Pix.

Exemplo de chamada do profissional:

```bash
curl -X POST https://navalhadoback.onrender.com/api/mcp \
  -H 'Content-Type: application/json' \
  -H 'Authorization: Bearer <chave Muse do profissional>' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{
        "name":"profissional_briefing","arguments":{}}}'
```

## Instalação (depende do Wilquer, não muda com o conector)

- Variáveis no Render do backend, senha de admin, uptime em `/health`,
  horários/serviços reais dos 3 profissionais.
- Uma chave Muse por profissional, gerada só na instalação e entregue
  direto no cofre da Muse de cada um. Nenhuma chave real foi gerada
  para implementar/testar o conector.

## Kit de teste com o cliente (dez/2026) e virada para janeiro/2027

Instalação antecipada em dezembro para testar com o cliente; uso oficial
em janeiro/2027. Profissionais reais: Denis, Paulo Vitor e Victor Gabriel.

### Modo demonstração (só dezembro)

- `NAVALHADO_MODO_DEMONSTRACAO=true` no ambiente da API (ligado no
  `render.yaml` para a demonstração) suspende a troca obrigatória de
  senha **só do admin de teste**, para demonstrar com a senha genérica.
  Profissional continua obrigado a trocar no primeiro acesso. Opcional:
  `NAVALHADO_DEMO_ADMIN_EMAIL` escopa a liberação a um único admin.
- Desligar a flag invalida na hora os tokens de demonstração já emitidos.
- **Antes de qualquer dado real do cliente / uso oficial em janeiro:**
  remover `NAVALHADO_MODO_DEMONSTRACAO` do Render e do `render.yaml`,
  trocar a senha do admin e confirmar que o login volta a exigir troca
  quando a senha é temporária/fraca.

### Roteiro curto de teste (dados marcados como TESTE, limpar ao fim)

Cliente final (pela Muse dele ou curl no MCP):
1. `listar_profissionais` → só Denis, Paulo Vitor e Victor Gabriel.
2. `servicos_do_profissional` e `horarios_disponiveis` de um deles.
3. `agendar` com nome/telefone de teste → guardar o `tokenCliente`.
4. `meus_agendamentos` com o token → o agendamento aparece.
5. `remarcar_meu_agendamento` para outro horário livre.
6. `cancelar_meu_agendamento` → some da lista ativa.

Profissional (chave temporária de teste, revogada ao fim; a definitiva
só na instalação, no cofre dele):
1. `profissional_eu` e `profissional_briefing` → só dados dele.
2. Criar agendamento de teste na própria agenda, confirmar, remarcar e
   cancelar; conferir `profissional_eventos` e confirmar com
   `profissional_confirmar_evento`.
3. Criar bloqueio/folga de teste e remover em seguida.
4. Isolamento: a chave dele não lista nem altera agenda de outro
   profissional.

### O que cada profissional precisa providenciar

- Instalar o Muse no celular, com a conta dele (não compartilhar conta).
- Telefone, horários de trabalho, folgas, serviços, preços e duração
  reais de cada serviço (os atuais são padrão, a confirmar).
- Na instalação: receber a chave individual direto no cofre do Muse
  dele — nunca por chat/WhatsApp — e testar briefing/agenda com ela.
- Uptime externo apontando para `GET /health` da API, para o aviso de
  15 minutos não atrasar com a API dormindo no plano free.

## O que falta para OAuth/submissão à Meta (etapa seguinte)

1. OAuth 2.0 do profissional (com opção somente leitura) no lugar da
   chave manual para o conector; conta/identidade do cliente final.
2. Verificação da empresa operadora, política de privacidade, termos,
   contatos de suporte/segurança e questionário de dados (LGPD).
3. Conta de teste permanente para revisores, sem código por SMS/e-mail,
   exercitando todas as ferramentas sem dado real de cliente.
4. Servidor que não dorme (confiabilidade é critério de revisão).
5. Decisão de escopo da vitrine: uma barbearia só é listagem local;
   rede de prestadores (Agenda multi-empresa) é evolução separada.
