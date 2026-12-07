# Lembretes por notificação do navegador

O backend envia uma notificação push 15 minutos antes do horário, sem usar WhatsApp. O cliente precisa autorizar notificações no navegador ao confirmar o agendamento. O lembrete é enviado apenas depois que o profissional confirma o agendamento; o navegador precisa aceitar notificações push.

Configure as variáveis de ambiente:

- `VAPID_PUBLIC_KEY`: chave pública VAPID.
- `VAPID_PRIVATE_KEY`: chave privada VAPID (mantenha em segredo).
- `VAPID_SUBJECT`: contato do responsável, por exemplo `mailto:contato@navalhado.com`.
- `VITE_VAPID_PUBLIC_KEY`: a mesma chave pública VAPID, configurada no frontend durante o build.

Gere um par de chaves com `npx web-push generate-vapid-keys --json` na pasta `Back`. Configure a chave pública como `VAPID_PUBLIC_KEY` no backend e `VITE_VAPID_PUBLIC_KEY` no frontend; configure a chave privada somente como `VAPID_PRIVATE_KEY` no backend. No Render, defina os valores nos serviços correspondentes e faça um novo deploy para o frontend incorporar a chave pública.

O serviço verifica os lembretes a cada minuto, tenta novamente até três vezes em caso de falha e registra o resultado no agendamento. A permissão do navegador é opcional; sem assinatura válida, o cliente não recebe notificação.

## Relatórios, confirmações e alertas do salão

- `GET /api/relatorios?inicio=YYYY-MM-DD&fim=YYYY-MM-DD` retorna totais, atendimentos finalizados/concluídos e vendas do período. Administradores podem filtrar por `profissionalId` e `servicoId`; o filtro de serviço afeta atendimentos, enquanto as vendas seguem o período e o profissional selecionados. Profissionais autenticados ficam limitados aos próprios dados.
- `GET /api/confirmacoes` lista solicitações pendentes e `PUT /api/confirmacoes/:id` aceita `{ "acao": "confirmar" }` ou `{ "acao": "cancelar" }`. Ambos exigem autenticação e respeitam o escopo do profissional.
- `GET /api/notificacoes/salao/status`, `PUT /api/notificacoes/salao/inscricao` e `DELETE /api/notificacoes/salao/inscricao` gerenciam a inscrição push do salão e exigem perfil administrador. A inscrição é feita pelo painel em um navegador com permissão de notificações e service worker ativo.

Um novo agendamento público dispara um alerta push para a inscrição do salão, se configurada. O estado do envio (`enviada`, `nao_configurada`, `indisponivel`, `assinatura_expirada` ou `falhou`) acompanha a resposta da criação. Falhas de envio não desfazem um agendamento já salvo.
