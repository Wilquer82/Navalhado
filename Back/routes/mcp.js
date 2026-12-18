const express = require('express');
const { asyncHandler } = require('../middlewares/auth');
const { criarRateLimit } = require('../middlewares/rateLimit');

// Servidor MCP (JSON-RPC 2.0 sobre HTTP, sem estado) do conector Muse
// das duas pontas, somente Navalhado. É uma camada fina de transporte:
// cada ferramenta chama a rota interna que já existe (pública do cliente
// final ou /api/muse/v1 do profissional), reaproveitando autenticação,
// escopos, idempotência, rate limit e regra de agenda. Nenhuma regra de
// negócio é duplicada aqui e não há acesso direto ao banco.
//
// Autenticação:
// - Ponta do profissional: header Authorization: Bearer <chave Muse>,
//   encaminhado para /api/muse/v1 (profissionalId sempre da chave).
//   Escritas exigem o argumento idempotencyKey, encaminhado como
//   header Idempotency-Key (padrão atual da API Muse).
// - Ponta do cliente final: leitura/agendamento públicos com os limites
//   anti-abuso existentes; meus/remarcar/cancelar usam o argumento
//   tokenCliente emitido no agendamento. Authorization nunca é
//   encaminhado nas ferramentas do cliente.
// Sem Pix/caixa/produtos/vendas nesta v1.

const texto = descricao => ({ type: 'string', description: descricao });
const objeto = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false
});

const FERRAMENTAS = [
  // ---- Ponta do cliente final (pública + tokenCliente) ----
  {
    name: 'listar_profissionais',
    classe: 'Read',
    ponta: 'cliente',
    description: 'Lista os profissionais ativos do Salão Navalhado.',
    inputSchema: objeto({}),
    montar: () => ({ metodo: 'GET', caminho: '/api/profissionais' }),
    filtrar: corpo => (Array.isArray(corpo) ? corpo.map(p => ({
      _id: p._id, nome: p.nome, foto: p.foto || '',
      especialidade: p.especialidade || p.descricao || '', bio: p.bio || ''
    })) : corpo)
  },
  {
    name: 'servicos_do_profissional',
    classe: 'Read',
    ponta: 'cliente',
    description: 'Serviços, preços e durações de um profissional.',
    inputSchema: objeto({ profissionalId: texto('ID do profissional') }, ['profissionalId']),
    montar: a => ({ metodo: 'GET', caminho: `/api/profissionais/${encodeURIComponent(a.profissionalId)}/servicos` })
  },
  {
    name: 'horarios_disponiveis',
    classe: 'Read',
    ponta: 'cliente',
    description: 'Horários livres de um profissional numa data (YYYY-MM-DD), opcionalmente para um serviço.',
    inputSchema: objeto({
      profissionalId: texto('ID do profissional'),
      data: texto('Data YYYY-MM-DD'),
      servicoId: texto('ID do serviço (opcional)')
    }, ['profissionalId', 'data']),
    montar: a => ({
      metodo: 'GET',
      caminho: `/api/profissionais/${encodeURIComponent(a.profissionalId)}/horarios-disponiveis`
        + `?data=${encodeURIComponent(a.data)}`
        + (a.servicoId ? `&servicoId=${encodeURIComponent(a.servicoId)}` : '')
    })
  },
  {
    name: 'agendar',
    classe: 'Write',
    ponta: 'cliente',
    description: 'Agenda um horário para o cliente final. Retorna o agendamento, a política anti-falta e o tokenCliente para consultar/remarcar/cancelar depois. Sem pagamento nesta etapa: se o horário exigir sinal Pix, retorna erro com a política.',
    inputSchema: objeto({
      profissionalId: texto('ID do profissional'),
      servicoId: texto('ID do serviço'),
      data: texto('Data YYYY-MM-DD'),
      horarioInicio: texto('Horário HH:MM'),
      nomeCliente: texto('Nome do cliente'),
      telefoneCliente: texto('Telefone/WhatsApp do cliente com DDD'),
      observacoes: texto('Observações opcionais')
    }, ['profissionalId', 'servicoId', 'data', 'horarioInicio', 'nomeCliente', 'telefoneCliente']),
    montar: a => ({ metodo: 'POST', caminho: '/api/agendamentos', corpo: a })
  },
  {
    name: 'meus_agendamentos',
    classe: 'Read',
    ponta: 'cliente',
    description: 'Lista os agendamentos ativos do cliente dono do tokenCliente.',
    inputSchema: objeto({ tokenCliente: texto('Token recebido ao agendar') }, ['tokenCliente']),
    montar: a => ({ metodo: 'POST', caminho: '/api/agendamentos/meus', corpo: { tokenCliente: a.tokenCliente } })
  },
  {
    name: 'remarcar_meu_agendamento',
    classe: 'Write',
    ponta: 'cliente',
    description: 'Remarca o próprio agendamento, respeitando a antecedência mínima da política anti-falta.',
    inputSchema: objeto({
      agendamentoId: texto('ID do agendamento'),
      tokenCliente: texto('Token recebido ao agendar'),
      data: texto('Nova data YYYY-MM-DD'),
      horarioInicio: texto('Novo horário HH:MM')
    }, ['agendamentoId', 'tokenCliente', 'data', 'horarioInicio']),
    montar: a => ({
      metodo: 'POST',
      caminho: `/api/agendamentos/${encodeURIComponent(a.agendamentoId)}/remarcar-cliente`,
      corpo: { tokenCliente: a.tokenCliente, data: a.data, horarioInicio: a.horarioInicio }
    })
  },
  {
    name: 'cancelar_meu_agendamento',
    classe: 'Write',
    ponta: 'cliente',
    description: 'Cancela o próprio agendamento, respeitando a antecedência mínima da política anti-falta.',
    inputSchema: objeto({
      agendamentoId: texto('ID do agendamento'),
      tokenCliente: texto('Token recebido ao agendar')
    }, ['agendamentoId', 'tokenCliente']),
    montar: a => ({
      metodo: 'POST',
      caminho: `/api/agendamentos/${encodeURIComponent(a.agendamentoId)}/cancelar-cliente`,
      corpo: { tokenCliente: a.tokenCliente }
    })
  },
  // ---- Ponta do profissional (chave Muse, escopos atuais) ----
  {
    name: 'profissional_eu',
    classe: 'Read',
    ponta: 'profissional',
    description: 'Quem é o profissional da chave, escopos e expediente de hoje.',
    inputSchema: objeto({}),
    montar: () => ({ metodo: 'GET', caminho: '/api/muse/v1/eu' })
  },
  {
    name: 'profissional_briefing',
    classe: 'Read',
    ponta: 'profissional',
    description: 'Briefing do dia do profissional da chave: agenda, não confirmados e novos.',
    inputSchema: objeto({ data: texto('Data YYYY-MM-DD (opcional, padrão hoje)') }),
    montar: a => ({ metodo: 'GET', caminho: `/api/muse/v1/briefing${a.data ? `?data=${encodeURIComponent(a.data)}` : ''}` })
  },
  {
    name: 'profissional_agenda',
    classe: 'Read',
    ponta: 'profissional',
    description: 'Agenda do profissional da chave num dia ou período (máx. 31 dias).',
    inputSchema: objeto({
      data: texto('Data YYYY-MM-DD'),
      de: texto('Início do período YYYY-MM-DD'),
      ate: texto('Fim do período YYYY-MM-DD')
    }),
    montar: a => {
      const params = new URLSearchParams();
      if (a.data) params.set('data', a.data);
      if (a.de) params.set('de', a.de);
      if (a.ate) params.set('ate', a.ate);
      const query = params.toString();
      return { metodo: 'GET', caminho: `/api/muse/v1/agenda${query ? `?${query}` : ''}` };
    }
  },
  {
    name: 'profissional_horarios_disponiveis',
    classe: 'Read',
    ponta: 'profissional',
    description: 'Horários livres do profissional da chave numa data.',
    inputSchema: objeto({
      data: texto('Data YYYY-MM-DD'),
      servicoId: texto('ID do serviço (opcional)')
    }, ['data']),
    montar: a => ({
      metodo: 'GET',
      caminho: `/api/muse/v1/horarios-disponiveis?data=${encodeURIComponent(a.data)}`
        + (a.servicoId ? `&servicoId=${encodeURIComponent(a.servicoId)}` : '')
    })
  },
  {
    name: 'profissional_servicos',
    classe: 'Read',
    ponta: 'profissional',
    description: 'Serviços do profissional da chave com preço e duração dele.',
    inputSchema: objeto({}),
    montar: () => ({ metodo: 'GET', caminho: '/api/muse/v1/servicos' })
  },
  {
    name: 'profissional_criar_agendamento',
    classe: 'Write',
    ponta: 'profissional',
    description: 'Cria agendamento na agenda do profissional da chave.',
    inputSchema: objeto({
      servicoId: texto('ID do serviço'),
      data: texto('Data YYYY-MM-DD'),
      horarioInicio: texto('Horário HH:MM'),
      nomeCliente: texto('Nome do cliente'),
      telefoneCliente: texto('Telefone do cliente com DDD'),
      observacoes: texto('Observações opcionais'),
      idempotencyKey: texto('Chave única desta escrita (repetir com o mesmo corpo devolve a mesma resposta)')
    }, ['servicoId', 'data', 'horarioInicio', 'nomeCliente', 'telefoneCliente', 'idempotencyKey']),
    escrita: true,
    montar: a => ({ metodo: 'POST', caminho: '/api/muse/v1/agendamentos', corpo: semIdempotencyKey(a) })
  },
  {
    name: 'profissional_confirmar_agendamento',
    classe: 'Write',
    ponta: 'profissional',
    description: 'Confirma um agendamento do profissional da chave.',
    inputSchema: objeto({
      agendamentoId: texto('ID do agendamento'),
      idempotencyKey: texto('Chave única desta escrita')
    }, ['agendamentoId', 'idempotencyKey']),
    escrita: true,
    montar: a => ({ metodo: 'POST', caminho: `/api/muse/v1/agendamentos/${encodeURIComponent(a.agendamentoId)}/confirmar`, corpo: {} })
  },
  {
    name: 'profissional_remarcar_agendamento',
    classe: 'Write',
    ponta: 'profissional',
    description: 'Remarca um agendamento do profissional da chave.',
    inputSchema: objeto({
      agendamentoId: texto('ID do agendamento'),
      data: texto('Nova data YYYY-MM-DD'),
      horarioInicio: texto('Novo horário HH:MM'),
      idempotencyKey: texto('Chave única desta escrita')
    }, ['agendamentoId', 'data', 'horarioInicio', 'idempotencyKey']),
    escrita: true,
    montar: a => ({
      metodo: 'POST',
      caminho: `/api/muse/v1/agendamentos/${encodeURIComponent(a.agendamentoId)}/remarcar`,
      corpo: { data: a.data, horarioInicio: a.horarioInicio }
    })
  },
  {
    name: 'profissional_cancelar_agendamento',
    classe: 'Write',
    ponta: 'profissional',
    description: 'Cancela um agendamento do profissional da chave.',
    inputSchema: objeto({
      agendamentoId: texto('ID do agendamento'),
      motivo: texto('Motivo opcional'),
      idempotencyKey: texto('Chave única desta escrita')
    }, ['agendamentoId', 'idempotencyKey']),
    escrita: true,
    montar: a => ({
      metodo: 'POST',
      caminho: `/api/muse/v1/agendamentos/${encodeURIComponent(a.agendamentoId)}/cancelar`,
      corpo: { motivo: a.motivo || '' }
    })
  },
  {
    name: 'profissional_criar_bloqueio',
    classe: 'Write',
    ponta: 'profissional',
    description: 'Bloqueia um dia/horário (ou recorrência semanal) do profissional da chave.',
    inputSchema: objeto({
      data: texto('Data YYYY-MM-DD (bloqueio único)'),
      recorrente: { type: 'boolean', description: 'Bloqueio semanal recorrente' },
      diaSemana: { type: 'integer', description: 'Dia da semana 0-6 (recorrente)' },
      recorrenteAte: texto('Data final da recorrência YYYY-MM-DD'),
      horarioInicio: texto('Início HH:MM (opcional, sem horário bloqueia o dia)'),
      horarioFim: texto('Fim HH:MM'),
      motivo: texto('Motivo opcional'),
      idempotencyKey: texto('Chave única desta escrita')
    }, ['idempotencyKey']),
    escrita: true,
    montar: a => ({ metodo: 'POST', caminho: '/api/muse/v1/bloqueios', corpo: semIdempotencyKey(a) })
  },
  {
    name: 'profissional_remover_bloqueio',
    classe: 'Write',
    ponta: 'profissional',
    description: 'Remove (desativa) um bloqueio do profissional da chave.',
    inputSchema: objeto({
      bloqueioId: texto('ID do bloqueio'),
      idempotencyKey: texto('Chave única desta escrita')
    }, ['bloqueioId', 'idempotencyKey']),
    escrita: true,
    montar: a => ({ metodo: 'DELETE', caminho: `/api/muse/v1/bloqueios/${encodeURIComponent(a.bloqueioId)}`, corpo: {} })
  },
  {
    name: 'profissional_registrar_folga',
    classe: 'Write',
    ponta: 'profissional',
    description: 'Registra folga de um dia para o profissional da chave.',
    inputSchema: objeto({
      data: texto('Data da folga YYYY-MM-DD'),
      idempotencyKey: texto('Chave única desta escrita')
    }, ['data', 'idempotencyKey']),
    escrita: true,
    montar: a => ({ metodo: 'POST', caminho: '/api/muse/v1/folgas', corpo: { data: a.data } })
  },
  {
    name: 'profissional_lista_espera_sugestoes',
    classe: 'Read',
    ponta: 'profissional',
    description: 'Sugestões da lista de espera para horários liberados. Nada é enviado sem aprovação do profissional.',
    inputSchema: objeto({ status: texto('pendente, acionada, descartada ou todas') }),
    montar: a => ({
      metodo: 'GET',
      caminho: `/api/muse/v1/lista-espera/sugestoes${a.status ? `?status=${encodeURIComponent(a.status)}` : ''}`
    })
  },
  {
    name: 'profissional_clientes_sumidos',
    classe: 'Read',
    ponta: 'profissional',
    description: 'Clientes do profissional da chave sem voltar há X dias, com link wa.me pronto e aprovação obrigatória antes de falar.',
    inputSchema: objeto({
      data: texto('Data de referência YYYY-MM-DD'),
      dias: { type: 'integer', description: 'Dias sem voltar (padrão 45)' },
      limite: { type: 'integer', description: 'Máximo de clientes (padrão 20)' }
    }),
    montar: a => {
      const params = new URLSearchParams();
      if (a.data) params.set('data', a.data);
      if (a.dias) params.set('dias', String(a.dias));
      if (a.limite) params.set('limite', String(a.limite));
      const query = params.toString();
      return { metodo: 'GET', caminho: `/api/muse/v1/clientes-sumidos${query ? `?${query}` : ''}` };
    }
  },
  {
    name: 'profissional_eventos',
    classe: 'Read',
    ponta: 'profissional',
    description: 'Caixa de eventos da agenda do profissional da chave (novo agendamento, cancelamento, lembrete). Use o cursor devolvido na próxima consulta.',
    inputSchema: objeto({
      desde: texto('Cursor opaco da consulta anterior'),
      limite: { type: 'integer', description: 'Máximo de eventos (padrão 50)' }
    }),
    montar: a => {
      const params = new URLSearchParams();
      if (a.desde) params.set('desde', a.desde);
      if (a.limite) params.set('limite', String(a.limite));
      const query = params.toString();
      return { metodo: 'GET', caminho: `/api/muse/v1/eventos${query ? `?${query}` : ''}` };
    }
  },
  {
    name: 'profissional_confirmar_evento',
    classe: 'Write',
    ponta: 'profissional',
    description: 'Confirma (ack) um evento da caixa do profissional da chave.',
    inputSchema: objeto({
      eventoId: texto('ID do evento'),
      idempotencyKey: texto('Chave única desta escrita')
    }, ['eventoId', 'idempotencyKey']),
    escrita: true,
    montar: a => ({ metodo: 'POST', caminho: `/api/muse/v1/eventos/${encodeURIComponent(a.eventoId)}/ack`, corpo: {} })
  }
];

function semIdempotencyKey(argumentos) {
  const { idempotencyKey, ...resto } = argumentos;
  return resto;
}

const porNome = new Map(FERRAMENTAS.map(f => [f.name, f]));

function listarFerramentas() {
  return FERRAMENTAS.map(f => ({
    name: f.name,
    description: `[${f.classe} · ponta ${f.ponta}] ${f.description}`,
    inputSchema: f.inputSchema,
    annotations: {
      readOnlyHint: f.classe === 'Read',
      destructiveHint: f.classe === 'Write'
        && /cancelar|remover/.test(f.name),
      idempotentHint: Boolean(f.escrita)
    }
  }));
}

// Chamada interna padrão: HTTP para o próprio processo (127.0.0.1:porta
// que recebeu a requisição), preservando auth/escopos/idempotência das
// rotas existentes. MCP_INTERNAL_BASE_URL sobrescreve em testes/deploy
// separado, se um dia o MCP sair deste processo.
async function chamarInternoPadrao(req, { metodo, caminho, corpo, headers }) {
  const base = process.env.MCP_INTERNAL_BASE_URL
    || `http://127.0.0.1:${req.socket?.localPort || process.env.PORT || 5000}`;
  const resposta = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: { 'content-type': 'application/json', ...headers },
    body: metodo === 'GET' ? undefined : JSON.stringify(corpo || {}),
    signal: AbortSignal.timeout(20000)
  });
  const textoResposta = await resposta.text();
  let corpoResposta;
  try {
    corpoResposta = textoResposta ? JSON.parse(textoResposta) : {};
  } catch {
    corpoResposta = { erro: 'Resposta interna inválida.' };
  }
  return { status: resposta.status, corpo: corpoResposta };
}

function resultadoFerramenta(status, corpo) {
  const erro = status >= 400;
  return {
    content: [{ type: 'text', text: JSON.stringify(corpo) }],
    structuredContent: corpo && typeof corpo === 'object' && !Array.isArray(corpo)
      ? corpo
      : { resultado: corpo },
    ...(erro ? { isError: true } : {})
  };
}

function erroFerramenta(mensagem) {
  return {
    content: [{ type: 'text', text: JSON.stringify({ erro: mensagem }) }],
    structuredContent: { erro: mensagem },
    isError: true
  };
}

async function chamarFerramenta(req, params, chamarInterno) {
  const ferramenta = porNome.get(params?.name);
  if (!ferramenta) return erroFerramenta(`Ferramenta desconhecida: ${params?.name || ''}`);
  const argumentos = params.arguments && typeof params.arguments === 'object'
    ? params.arguments : {};

  const headers = {};
  if (ferramenta.ponta === 'profissional') {
    const autorizacao = req.headers.authorization;
    if (!autorizacao) {
      return erroFerramenta('Ferramenta do profissional exige Authorization: Bearer <chave Muse>.');
    }
    headers.authorization = autorizacao;
    if (ferramenta.escrita) {
      const chave = String(argumentos.idempotencyKey || '').trim();
      if (!chave) {
        return erroFerramenta('Escrita do profissional exige o argumento idempotencyKey (chave única da operação).');
      }
      headers['idempotency-key'] = chave;
    }
  }

  const chamada = ferramenta.montar(argumentos);
  const { status, corpo } = await chamarInterno(req, { ...chamada, headers });
  const corpoFinal = ferramenta.filtrar && status < 400 ? ferramenta.filtrar(corpo) : corpo;
  return resultadoFerramenta(status, corpoFinal);
}

const limiteMcp = criarRateLimit({
  janelaMs: 60 * 1000,
  max: 240,
  mensagem: 'Muitas requisições ao conector. Aguarde um minuto.'
});

function criarRouterMcp({ chamarInterno = chamarInternoPadrao } = {}) {
  const router = express.Router();

  router.post('/', limiteMcp, asyncHandler(async (req, res) => {
    const pedido = req.body || {};
    const { id, method, params } = pedido;
    const responder = result => res.json({ jsonrpc: '2.0', id: id ?? null, result });
    const responderErro = (code, message) =>
      res.json({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

    if (pedido.jsonrpc !== '2.0' || typeof method !== 'string') {
      return responderErro(-32600, 'Requisição JSON-RPC inválida.');
    }
    if (method === 'initialize') {
      return responder({
        protocolVersion: params?.protocolVersion || '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'navalhado-conector', version: '1.0.0' },
        instructions: 'Conector do Salão Navalhado: cliente final agenda sem abrir o app; '
          + 'profissional gerencia a própria agenda com a chave Muse dele (Authorization Bearer).'
      });
    }
    if (method.startsWith('notifications/')) {
      return res.status(202).end();
    }
    if (method === 'ping') return responder({});
    if (method === 'tools/list') return responder({ tools: listarFerramentas() });
    if (method === 'tools/call') {
      return responder(await chamarFerramenta(req, params, chamarInterno));
    }
    return responderErro(-32601, `Método não suportado: ${method}`);
  }));

  // Transporte sem estado: sem stream SSE nesta v1.
  router.get('/', (req, res) => {
    res.status(405).json({ erro: 'Use POST JSON-RPC neste endpoint MCP.' });
  });

  return router;
}

module.exports = criarRouterMcp();
module.exports.criarRouterMcp = criarRouterMcp;
module.exports.FERRAMENTAS = FERRAMENTAS;
module.exports.listarFerramentas = listarFerramentas;
