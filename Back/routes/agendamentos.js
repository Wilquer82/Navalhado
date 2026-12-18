const express = require('express');
const Appointment = require('../models/Appointment');
const Profissional = require('../models/Profissional');
const { autenticar, autenticarOpcional, asyncHandler } = require('../middlewares/auth');
const {
  dataValida,
  horarioValido,
  normalizarTelefone,
  normalizarTelefoneBrasileiro,
  validarNome,
  dataBanco,
  minutos,
  horario,
  sanitizarObjectId
} = require('../services/validacoes');
const {
  servicoDoProfissional,
  validarAgendamento,
  linksNotificacao,
  serializarAgendamento,
  obterConfiguracao
} = require('../services/agenda');
const {
  normalizarPolitica, avaliarSinal, valoresSinal,
  avaliarCancelamentoCliente, politicaPublica
} = require('../services/politicaAntiFalta');
const { garantirComanda, fecharComanda, serializarComanda } = require('../services/comanda');
const { gerarSugestoesHorarioLiberado } = require('../services/sugestoesListaEspera');
const { criarRateLimit } = require('../middlewares/rateLimit');
const {
  registrarEventosNovoAgendamento,
  registrarEventoCancelamento,
  registrarEventoRemarcacao
} = require('../services/eventosAgenda');
const { emitirTokenCliente, verificarTokenCliente } = require('../services/tokenCliente');
const { registrarAuditoria } = require('../services/auditoria');

const limiteAgendamentoPublico = criarRateLimit({
  janelaMs: 15 * 60 * 1000,
  max: 30,
  mensagem: 'Muitos agendamentos solicitados. Aguarde alguns minutos e tente novamente.'
});

const router = express.Router();

const respostaErro = (res, status, mensagem) => res.status(status).json({ erro: mensagem });

function assinaturaPushValida(assinatura) {
  if (!assinatura) return true;
  if (!assinatura.endpoint || !assinatura.keys?.p256dh || !assinatura.keys?.auth) return false;
  try {
    const url = new URL(assinatura.endpoint);
    const hostPermitido = url.hostname === 'fcm.googleapis.com'
      || url.hostname === 'web.push.apple.com'
      || url.hostname === 'push.services.mozilla.com'
      || url.hostname.endsWith('.push.services.mozilla.com')
      || url.hostname.endsWith('.notify.windows.com');
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && hostPermitido;
  } catch {
    return false;
  }
}

async function faltasAnterioresDoTelefone(telefoneNormalizado) {
  if (!telefoneNormalizado) return 0;
  const faltas = await Appointment.find({
    telefoneNormalizado, status: 'nao_compareceu'
  });
  return faltas.length;
}

// Prévia do sinal seletivo para a tela pública mostrar ANTES de confirmar.
// Retorna só obrigatoriedade/motivo/valor — nunca detalhes do histórico.
router.post('/avaliar-sinal', limiteAgendamentoPublico, asyncHandler(async (req, res) => {
  const body = req.body || {};
  const profissionalId = sanitizarObjectId(body.profissionalId);
  const servicoId = sanitizarObjectId(body.servicoId);
  const data = String(body.data || '').trim();
  const horarioInicio = String(body.horarioInicio || body.horario || '').trim();
  const telefoneNormalizado = normalizarTelefoneBrasileiro(
    String(body.telefoneCliente || body.telefone || ''));
  if (!profissionalId || !servicoId || !dataValida(data) || !horarioValido(horarioInicio)) {
    return respostaErro(res, 400, 'Informe profissional, serviço, data e horário válidos.');
  }
  const profissional = await Profissional.findOne({ _id: profissionalId, ativo: true });
  if (!profissional) return respostaErro(res, 404, 'Profissional não encontrado.');
  const vinculo = await servicoDoProfissional(profissional, servicoId);
  if (!vinculo) return respostaErro(res, 400, 'Serviço não atendido por este profissional.');
  const config = await obterConfiguracao();
  const politica = normalizarPolitica(config.politicaAntiFalta);
  const faltas = await faltasAnterioresDoTelefone(telefoneNormalizado);
  const avaliacao = avaliarSinal({ politica, data, horarioInicio, faltasAnteriores: faltas });
  const valores = valoresSinal({
    politica, preco: vinculo.vinculo.preco, obrigatorio: avaliacao.obrigatorio
  });
  res.json({
    sinalObrigatorio: avaliacao.obrigatorio,
    motivos: avaliacao.motivos,
    valorSinal: valores.valorSinal,
    valorFinal: valores.valorFinal,
    desconto: valores.desconto,
    valorRestante: valores.valorRestante,
    politicaAntiFalta: politicaPublica(politica)
  });
}));

router.post('/', limiteAgendamentoPublico, autenticarOpcional, asyncHandler(async (req, res) => {
  const body = req.body || {};
  const profissionalId = sanitizarObjectId(body.profissionalId);
  const servicoId = sanitizarObjectId(body.servicoId);
  const data = String(body.data || '').trim();
  const horarioInicio = String(body.horarioInicio || body.horario || '').trim();
  const cliente = body.cliente || {};
  const nomeCliente = String(body.nomeCliente || cliente.nome || '').trim();
  const telefoneCliente = String(body.telefoneCliente || cliente.telefone || body.telefone || '').trim();
  if (body.observacoes !== undefined && typeof body.observacoes !== 'string') {
    return respostaErro(res, 400, 'Observações devem ser um texto.');
  }
  const observacoes = (body.observacoes || '').trim();
  if (observacoes.length > 500) return respostaErro(res, 400, 'Observações devem ter no máximo 500 caracteres.');
  const pushSubscription = body.pushSubscription;
  const usarSinalPix = body.usarSinalPix === true;
  const aceiteSinal = body.aceiteSinal === true;
  if (!profissionalId || !servicoId || !data || !horarioInicio || !nomeCliente || !telefoneCliente) {
    return respostaErro(res, 400, 'Preencha todos os campos obrigatórios.');
  }
  if (!assinaturaPushValida(pushSubscription)) {
    return respostaErro(res, 400, 'Assinatura de notificações inválida.');
  }
  if (!validarNome(nomeCliente)) return respostaErro(res, 400, 'Nome deve ter pelo menos 3 caracteres.');
  if (!dataValida(data)) return respostaErro(res, 400, 'Data inválida.');
  if (!horarioValido(horarioInicio)) return respostaErro(res, 400, 'Horário inválido.');
  if (normalizarTelefone(telefoneCliente).length < 10) return respostaErro(res, 400, 'Telefone inválido.');
  const telefoneNormalizado = normalizarTelefoneBrasileiro(telefoneCliente);
  const profissional = await Profissional.findOne({ _id: profissionalId, ativo: true });
  if (!profissional) return respostaErro(res, 404, 'Profissional não encontrado.');
  const vinculo = await servicoDoProfissional(profissional, servicoId);
  if (!vinculo) return respostaErro(res, 400, 'Serviço não atendido por este profissional.');
  // Política anti-falta: sinal seletivo obrigatório (pico/falta anterior)
  // quando ativa; desligada, vale o sinal opcional de sempre.
  const configSalao = await obterConfiguracao();
  const politica = normalizarPolitica(configSalao.politicaAntiFalta);
  const faltas = await faltasAnterioresDoTelefone(telefoneNormalizado);
  const avaliacaoSinal = avaliarSinal({
    politica, data, horarioInicio, faltasAnteriores: faltas
  });
  if (avaliacaoSinal.obrigatorio && !usarSinalPix) {
    return respostaErro(res, 400,
      'Para este horário é necessário o sinal Pix para reservar. ' + politica.textoReembolso);
  }
  if (usarSinalPix && !String(profissional.chavePix || '').trim()) {
    return respostaErro(res, 400, 'Este profissional ainda não cadastrou uma chave PIX.');
  }
  if (usarSinalPix && !aceiteSinal) {
    return respostaErro(res, 400, 'Confirme o compromisso de pagamento do sinal para continuar.');
  }
  const duracao = vinculo.vinculo.duracaoMinutos;
  const valores = usarSinalPix
    ? valoresSinal({ politica, preco: vinculo.vinculo.preco, obrigatorio: avaliacaoSinal.obrigatorio })
    : {
        valorOriginal: Number(vinculo.vinculo.preco),
        valorSinal: 0, desconto: 0,
        valorFinal: Number(vinculo.vinculo.preco),
        valorRestante: Number(vinculo.vinculo.preco),
        sinalObrigatorio: false
      };
  const pagamento = {
    tipo: usarSinalPix ? 'sinal_pix' : 'integral',
    valorOriginal: valores.valorOriginal,
    valorSinal: valores.valorSinal,
    desconto: valores.desconto,
    valorFinal: valores.valorFinal,
    valorRestante: valores.valorRestante,
    aceiteSinal,
    sinalObrigatorio: avaliacaoSinal.obrigatorio,
    motivosSinal: avaliacaoSinal.motivos
  };
  const validacao = await validarAgendamento({ profissionalId, servicoId, data, horarioInicio, duracaoMinutos: duracao });
  if (validacao.erro) return respostaErro(res, 400, validacao.erro);
  const agendamento = new Appointment({
    profissionalId,
    servicoId,
    data: dataBanco(data),
    horarioInicio,
    horarioFim: horario(minutos(horarioInicio) + duracao),
    inicioEm: new Date(`${data}T${horarioInicio}:00-03:00`),
    lembreteEm: new Date(new Date(`${data}T${horarioInicio}:00-03:00`).getTime() - 15 * 60 * 1000),
    pushSubscription,
    nomeCliente,
    telefoneCliente,
    ...(telefoneNormalizado ? { telefoneNormalizado } : {}),
    observacoes,
    pagamento,
    status: 'agendado'
    // Sem tokenConfirmacao: confirmação é ação autenticada do profissional/admin.
  });
  try {
    await agendamento.save();
  } catch (error) {
    if (error.code === 11000) return respostaErro(res, 409, 'Horário já reservado.');
    throw error;
  }
  await registrarEventosNovoAgendamento(agendamento, { servico: vinculo.servico });
  await registrarAuditoria({
    origem: 'publico',
    acao: 'agendamento_criado',
    profissionalId: profissional._id,
    agendamentoId: agendamento._id,
    ip: req.ip || ''
  });
  const { whatsappCliente } =
    await linksNotificacao(agendamento, profissional, vinculo.servico);
  const dadosAgendamento = serializarAgendamento(agendamento, profissional, vinculo.servico);
  delete dadosAgendamento.telefoneNormalizado;
  // P0: cliente anônimo NÃO recebe link/token de confirmação nem o
  // WhatsApp do profissional com link de confirmação.
  res.status(201).json({
    ...dadosAgendamento,
    ...(usarSinalPix ? { chavePix: profissional.chavePix } : {}),
    // Identidade leve do conector Muse: token do cliente para consultar,
    // remarcar e cancelar os próprios horários. Não confirma agendamento.
    tokenCliente: emitirTokenCliente(agendamento),
    politicaAntiFalta: politicaPublica(politica),
    whatsappCliente
  });
}));

// Confirmação por link (GET com token) desativada: link vazava para o cliente
// e pré-visualização de link podia confirmar sozinha. Use o POST autenticado.
router.get('/confirmar/:token', (req, res) => {
  res.status(410).json({
    erro: 'Confirmação por link desativada. O profissional confirma pelo painel ou pelo Muse.'
  });
});

function serializarAgendamentoCliente(agendamento) {
  const profissional = agendamento.profissionalId?.nome ? agendamento.profissionalId : null;
  const servico = agendamento.servicoId?.nome ? agendamento.servicoId : null;
  return {
    _id: agendamento._id,
    profissionalId: profissional?._id || agendamento.profissionalId,
    profissional: profissional ? { _id: profissional._id, nome: profissional.nome } : null,
    servicoId: servico?._id || agendamento.servicoId,
    servico: servico
      ? { _id: servico._id, nome: servico.nome, duracaoMinutos: servico.duracaoMinutos }
      : null,
    data: formatarDataSegura(agendamento.data),
    horarioInicio: agendamento.horarioInicio,
    horarioFim: agendamento.horarioFim,
    nomeCliente: agendamento.nomeCliente,
    status: agendamento.status
  };
}

// Meus agendamentos do cliente final (conector Muse): exige tokenCliente
// assinado emitido no agendamento; telefone sozinho NÃO lista nada.
router.post('/meus', limiteAgendamentoPublico, asyncHandler(async (req, res) => {
  const dadosToken = verificarTokenCliente(req.body?.tokenCliente);
  if (!dadosToken || !dadosToken.telefoneNormalizado) {
    return respostaErro(res, 401, 'Token do cliente inválido ou expirado. Agende um horário para receber um novo token.');
  }
  const hoje = formatarDataSegura(new Date());
  const agendamentos = await Appointment.find({
    telefoneNormalizado: dadosToken.telefoneNormalizado,
    status: { $in: ['agendado', 'confirmado', 'pendente'] },
    data: { $gte: new Date(`${hoje}T00:00:00-03:00`) }
  }).populate('servicoId', 'nome duracaoMinutos')
    .populate('profissionalId', 'nome')
    .sort({ data: 1, horarioInicio: 1 });
  const config = await obterConfiguracao();
  const politica = normalizarPolitica(config.politicaAntiFalta);
  res.json({
    agendamentos: agendamentos.map(serializarAgendamentoCliente),
    politicaAntiFalta: politicaPublica(politica)
  });
}));

// Remarcação pelo próprio cliente com tokenCliente, respeitando a
// antecedência mínima da política anti-falta sobre o horário original
// e a disponibilidade do novo horário (mesma regra do painel/Muse).
router.post('/:id/remarcar-cliente', limiteAgendamentoPublico, asyncHandler(async (req, res) => {
  const id = sanitizarObjectId(req.params.id);
  if (!id) return respostaErro(res, 400, 'ID inválido.');
  const dadosToken = verificarTokenCliente(req.body?.tokenCliente);
  if (!dadosToken) return respostaErro(res, 401, 'Token do cliente inválido ou expirado.');
  if (String(dadosToken.agendamentoId) !== String(id)) {
    return respostaErro(res, 403, 'Este token não vale para este agendamento.');
  }
  const data = String(req.body?.data || '').trim();
  const horarioInicio = String(req.body?.horarioInicio || req.body?.horario || '').trim();
  if (!dataValida(data)) return respostaErro(res, 400, 'Data inválida.');
  if (!horarioValido(horarioInicio)) return respostaErro(res, 400, 'Horário inválido.');
  const agendamento = await Appointment.findOne({
    _id: id,
    telefoneNormalizado: dadosToken.telefoneNormalizado
  });
  if (!agendamento) return respostaErro(res, 404, 'Agendamento não encontrado.');
  if (['cancelado', 'finalizado', 'concluido', 'em_atendimento', 'nao_compareceu'].includes(agendamento.status)) {
    return respostaErro(res, 409, 'Este agendamento não pode mais ser remarcado.');
  }
  const config = await obterConfiguracao();
  const politica = normalizarPolitica(config.politicaAntiFalta);
  const inicioOriginal = agendamento.inicioEm
    || new Date(`${formatarDataSegura(agendamento.data)}T${agendamento.horarioInicio}:00-03:00`);
  const avaliacaoPrazo = avaliarCancelamentoCliente({ politica, inicioEm: inicioOriginal });
  if (!avaliacaoPrazo.permitido) {
    return res.status(409).json({
      erro: avaliacaoPrazo.motivo === 'fora_do_prazo'
        ? `Remarcação online só até ${politica.antecedenciaCancelamentoHoras}h antes do horário. Fale com o salão.`
        : 'Este horário já começou ou passou. Fale com o salão.',
      politicaAntiFalta: politicaPublica(politica)
    });
  }
  const profissionalId = agendamento.profissionalId?._id || agendamento.profissionalId;
  const servicoId = agendamento.servicoId?._id || agendamento.servicoId;
  const profissional = await Profissional.findOne({ _id: profissionalId, ativo: true });
  if (!profissional) return respostaErro(res, 404, 'Profissional não encontrado.');
  const vinculo = await servicoDoProfissional(profissional, servicoId);
  const duracao = vinculo?.vinculo.duracaoMinutos
    || (minutos(agendamento.horarioFim) - minutos(agendamento.horarioInicio));
  // Sem Pix nesta etapa do conector: se o novo horário exigir sinal e o
  // agendamento não tiver sinal recebido, não remarca por aqui.
  const faltas = await faltasAnterioresDoTelefone(dadosToken.telefoneNormalizado);
  const avaliacaoSinal = avaliarSinal({ politica, data, horarioInicio, faltasAnteriores: faltas });
  const sinalJaRecebido = agendamento.pagamento?.tipo === 'sinal_pix'
    && agendamento.pagamento?.statusSinal === 'recebido';
  if (avaliacaoSinal.obrigatorio && !sinalJaRecebido) {
    return res.status(409).json({
      erro: 'Para o novo horário é necessário o sinal Pix. Fale com o salão para remarcar. '
        + politica.textoReembolso,
      politicaAntiFalta: politicaPublica(politica)
    });
  }
  const validacao = await validarAgendamento({
    profissionalId, servicoId, data, horarioInicio,
    duracaoMinutos: duracao, excluirId: agendamento._id
  });
  if (validacao.erro) {
    const status = /reservado/i.test(validacao.erro) ? 409 : 400;
    return respostaErro(res, status, validacao.erro);
  }
  const antes = { data: formatarDataSegura(agendamento.data), horarioInicio: agendamento.horarioInicio };
  agendamento.data = dataBanco(data);
  agendamento.horarioInicio = horarioInicio;
  agendamento.horarioFim = horario(minutos(horarioInicio) + duracao);
  agendamento.inicioEm = new Date(`${data}T${horarioInicio}:00-03:00`);
  agendamento.lembreteEm = new Date(agendamento.inicioEm.getTime() - 15 * 60 * 1000);
  agendamento.lembreteStatus = 'pendente';
  agendamento.lembreteTentativas = 0;
  agendamento.lembreteEnviadoEm = null;
  try {
    await agendamento.save();
  } catch (error) {
    if (error.code === 11000) return respostaErro(res, 409, 'Horário já reservado.');
    throw error;
  }
  await registrarEventoRemarcacao(agendamento, { servico: vinculo?.servico });
  if (antes.data !== data || antes.horarioInicio !== horarioInicio) {
    await gerarSugestoesHorarioLiberado(agendamento, {
      motivo: 'remarcacao',
      dataLiberada: antes.data,
      horarioInicioLiberado: antes.horarioInicio
    });
  }
  await registrarAuditoria({
    origem: 'publico', acao: 'agendamento_remarcado_cliente',
    profissionalId, agendamentoId: agendamento._id,
    detalhes: { antes, depois: { data, horarioInicio } },
    ip: req.ip || ''
  });
  res.json({
    mensagem: 'Agendamento remarcado.',
    agendamento: serializarAgendamentoCliente(agendamento),
    tokenCliente: emitirTokenCliente(agendamento),
    politicaAntiFalta: politicaPublica(politica)
  });
}));

// Cancelamento pelo próprio cliente: tokenCliente do conector OU telefone
// conferindo com o do agendamento (fluxo público existente), respeitando
// a antecedência mínima da política anti-falta.
router.post('/:id/cancelar-cliente', limiteAgendamentoPublico, asyncHandler(async (req, res) => {
  const id = sanitizarObjectId(req.params.id);
  if (!id) return respostaErro(res, 400, 'ID inválido.');
  let telefoneNormalizado;
  if (req.body?.tokenCliente) {
    const dadosToken = verificarTokenCliente(req.body.tokenCliente);
    if (!dadosToken) return respostaErro(res, 401, 'Token do cliente inválido ou expirado.');
    if (String(dadosToken.agendamentoId) !== String(id)) {
      return respostaErro(res, 403, 'Este token não vale para este agendamento.');
    }
    telefoneNormalizado = dadosToken.telefoneNormalizado;
  } else {
    telefoneNormalizado = normalizarTelefoneBrasileiro(
      String(req.body?.telefoneCliente || req.body?.telefone || ''));
  }
  if (!telefoneNormalizado) return respostaErro(res, 400, 'Telefone inválido.');
  const agendamento = await Appointment.findOne({ _id: id, telefoneNormalizado });
  if (!agendamento) return respostaErro(res, 404, 'Agendamento não encontrado para este telefone.');
  if (agendamento.status === 'cancelado') {
    return res.json({ mensagem: 'Agendamento já estava cancelado.' });
  }
  if (['finalizado', 'concluido', 'em_atendimento', 'nao_compareceu'].includes(agendamento.status)) {
    return respostaErro(res, 409, 'Este agendamento não pode mais ser cancelado.');
  }
  const config = await obterConfiguracao();
  const politica = normalizarPolitica(config.politicaAntiFalta);
  const inicioEm = agendamento.inicioEm
    || new Date(`${formatarDataSegura(agendamento.data)}T${agendamento.horarioInicio}:00-03:00`);
  const avaliacao = avaliarCancelamentoCliente({ politica, inicioEm });
  if (!avaliacao.permitido) {
    return res.status(409).json({
      erro: avaliacao.motivo === 'fora_do_prazo'
        ? `Cancelamento online só até ${politica.antecedenciaCancelamentoHoras}h antes do horário. Fale com o salão.`
        : 'Este horário já começou ou passou. Fale com o salão.',
      politicaAntiFalta: politicaPublica(politica)
    });
  }
  agendamento.status = 'cancelado';
  agendamento.canceladoEm = new Date();
  agendamento.motivoCancelamento = 'cliente';
  await agendamento.save();
  await registrarEventoCancelamento(agendamento);
  await gerarSugestoesHorarioLiberado(agendamento, { motivo: 'cancelamento' });
  await registrarAuditoria({
    origem: 'publico', acao: 'agendamento_cancelado_cliente',
    profissionalId: agendamento.profissionalId?._id || agendamento.profissionalId,
    agendamentoId: agendamento._id,
    detalhes: {
      sinal: agendamento.pagamento?.tipo === 'sinal_pix'
        ? { valorSinal: agendamento.pagamento.valorSinal, statusSinal: agendamento.pagamento.statusSinal }
        : null
    },
    ip: req.ip || ''
  });
  res.json({
    mensagem: 'Agendamento cancelado.',
    textoReembolso: politica.textoReembolso,
    politicaAntiFalta: politicaPublica(politica)
  });
}));

function formatarDataSegura(data) {
  const d = data instanceof Date ? data : new Date(data);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(d);
}

async function agendamentoDoPainel(req, res) {
  const id = sanitizarObjectId(req.params.id);
  if (!id) { respostaErro(res, 400, 'ID inválido.'); return null; }
  const filtro = { _id: id };
  if (req.auth.role !== 'admin') {
    if (!req.auth.profissionalId) { respostaErro(res, 403, 'Acesso negado.'); return null; }
    filtro.profissionalId = req.auth.profissionalId;
  }
  const agendamento = await Appointment.findOne(filtro);
  if (!agendamento) { respostaErro(res, 404, 'Agendamento não encontrado.'); return null; }
  return agendamento;
}

// Fecha a comanda do atendimento (serviço + produtos, forma de pagamento,
// desconto, comissão). Idempotente: repetir devolve a comanda já fechada.
router.post('/:id/finalizar', autenticar, asyncHandler(async (req, res) => {
  const agendamento = await agendamentoDoPainel(req, res);
  if (!agendamento) return;
  if (agendamento.status === 'cancelado') {
    return respostaErro(res, 409, 'Agendamento cancelado não pode ser finalizado.');
  }
  const statusAnterior = agendamento.status;
  let resultadoComanda;
  try {
    resultadoComanda = await fecharComanda(agendamento, {
      formaPagamento: req.body?.formaPagamento,
      desconto: req.body?.desconto,
      produtos: req.body?.produtos
    });
  } catch (error) {
    if (error.status) return respostaErro(res, error.status, error.message);
    throw error;
  }
  if (agendamento.status !== 'finalizado') {
    agendamento.status = 'finalizado';
  }
  const pontuar = agendamento.telefoneNormalizado && !agendamento.fidelidadeJaPontuada
    && statusAnterior !== 'finalizado' && statusAnterior !== 'concluido';
  if (pontuar) agendamento.fidelidadeJaPontuada = true;
  await agendamento.save();
  if (pontuar) {
    const ClienteFidelidade = require('../models/ClienteFidelidade');
    let cliente = await ClienteFidelidade.findOne({ telefoneNormalizado: agendamento.telefoneNormalizado });
    if (!cliente) cliente = new ClienteFidelidade({ telefoneNormalizado: agendamento.telefoneNormalizado });
    cliente.pontos = (cliente.pontos || 0) + 1;
    cliente.ajustes = cliente.ajustes || [];
    cliente.ajustes.push({ tipo: 'adicionar', pontos: 1, motivo: 'Agendamento finalizado', criadoPor: req.auth.role === 'admin' ? req.auth.userId || null : null });
    await cliente.save();
  }
  await registrarAuditoria({
    origem: 'painel', acao: 'comanda_fechada',
    profissionalId: agendamento.profissionalId?._id || agendamento.profissionalId,
    usuarioId: req.auth.role === 'admin' ? req.auth.userId || null : null,
    agendamentoId: agendamento._id,
    detalhes: {
      comandaId: String(resultadoComanda.comanda._id),
      total: resultadoComanda.comanda.total,
      formaPagamento: resultadoComanda.comanda.formaPagamento,
      jaFechada: resultadoComanda.jaFechada
    },
    ip: req.ip || ''
  });
  const populado = await agendamento.populate('profissionalId', 'nome').populate('servicoId', 'nome preco duracaoMinutos');
  res.json({
    agendamento: serializarAgendamento(populado, populado.profissionalId, populado.servicoId),
    comanda: serializarComanda(resultadoComanda.comanda)
  });
}));

router.get('/:id/comanda', autenticar, asyncHandler(async (req, res) => {
  const agendamento = await agendamentoDoPainel(req, res);
  if (!agendamento) return;
  const Venda = require('../models/Venda');
  const comanda = await Venda.findOne({ agendamentoId: agendamento._id });
  res.json({ comanda: serializarComanda(comanda) });
}));

router.post('/:id/confirmar', autenticar, asyncHandler(async (req, res) => {
  const id = sanitizarObjectId(req.params.id);
  if (!id) return respostaErro(res, 400, 'ID inválido.');
  const filtro = { _id: id };
  if (req.auth.role !== 'admin') {
    if (!req.auth.profissionalId) return respostaErro(res, 403, 'Acesso negado.');
    filtro.profissionalId = req.auth.profissionalId;
  }
  const agendamento = await Appointment.findOne(filtro);
  if (!agendamento) return respostaErro(res, 404, 'Agendamento não encontrado.');
  if (agendamento.status === 'cancelado') {
    return respostaErro(res, 409, 'Agendamento cancelado não pode ser confirmado.');
  }
  if (agendamento.status !== 'confirmado') {
    agendamento.status = 'confirmado';
    await agendamento.save();
  }
  await registrarAuditoria({
    origem: 'painel',
    acao: 'agendamento_confirmado',
    profissionalId: agendamento.profissionalId?._id || agendamento.profissionalId,
    usuarioId: req.auth.role === 'admin' ? req.auth.userId || null : null,
    agendamentoId: agendamento._id,
    ip: req.ip || ''
  });
  res.json({
    mensagem: 'Agendamento confirmado com sucesso.',
    agendamento: serializarAgendamento(agendamento)
  });
}));

router.get('/historico', autenticar, asyncHandler(async (req, res) => {
  if (req.auth.role !== 'admin') return respostaErro(res, 403, 'Apenas administradores podem consultar o histórico.');
  const telefone = typeof req.query.telefone === 'string' ? req.query.telefone.trim() : '';
  const telefoneNormalizado = normalizarTelefoneBrasileiro(telefone);
  if (!telefoneNormalizado) return respostaErro(res, 400, 'Telefone inválido.');

  const numeroNacional = telefoneNormalizado.slice(2);
  const telefoneLegado = new RegExp(
    `^\\D*(?:(?:00)?55\\D*)?${numeroNacional.split('').join('\\D*')}\\D*$`
  );
  const agendamentos = await Appointment.find({
    status: { $in: ['finalizado', 'concluido'] },
    $or: [
      { telefoneNormalizado },
      { telefoneCliente: telefoneLegado }
    ]
  })
    .populate('profissionalId', 'nome')
    .populate('servicoId', 'nome preco duracaoMinutos')
    .sort({ data: -1, horarioInicio: -1, createdAt: -1 })
    .limit(5);

  res.json(agendamentos.map(agendamento => {
    const serializado = serializarAgendamento(
      agendamento,
      agendamento.profissionalId,
      agendamento.servicoId
    );
    return {
      _id: serializado._id,
      nomeCliente: serializado.nomeCliente,
      data: serializado.data,
      horario: serializado.horario,
      profissional: serializado.profissional,
      servico: serializado.servico,
      status: serializado.status
    };
  }));
}));

router.get('/', autenticar, asyncHandler(async (req, res) => {
  const data = typeof req.query.data === 'string' ? req.query.data.trim() : '';
  const query = {};
  if (req.auth.role !== 'admin') {
    if (!req.auth.profissionalId) return respostaErro(res, 403, 'Acesso negado.');
    query.profissionalId = req.auth.profissionalId;
    query.status = { $ne: 'cancelado' };
  }
  if (data) {
    if (!dataValida(data)) return respostaErro(res, 400, 'Data inválida.');
    query.data = {
      $gte: new Date(`${data}T00:00:00-03:00`),
      $lt: new Date(new Date(`${data}T00:00:00-03:00`).getTime() + 24 * 60 * 60 * 1000)
    };
  }
  const agendamentos = await Appointment.find(query)
    .populate('profissionalId', 'nome')
    .populate('servicoId', 'nome preco duracaoMinutos')
    .sort({ data: 1, horarioInicio: 1 });
  const resultado = await Promise.all(agendamentos.map(async a => {
    const links = await linksNotificacao(a, a.profissionalId, a.servicoId);
    return {
      ...serializarAgendamento(a, a.profissionalId, a.servicoId),
      whatsappConfirmacao: links.whatsappConfirmacao,
      whatsappLembrete: links.whatsappLembrete
    };
  }));
  res.json(resultado);
}));

router.put('/:id/whatsapp-enviado', autenticar, asyncHandler(async (req, res) => {
  const id = sanitizarObjectId(req.params.id);
  if (!id) return respostaErro(res, 400, 'ID inválido.');
  const tipo = typeof req.body?.tipo === 'string' ? req.body.tipo : '';
  const campo = tipo === 'confirmacao'
    ? 'whatsappConfirmacaoEnviadaEm'
    : tipo === 'lembrete'
      ? 'whatsappLembreteEnviadoEm'
      : null;
  if (!campo) return respostaErro(res, 400, 'Tipo de mensagem WhatsApp inválido.');

  const filtro = { _id: id };
  if (req.auth.role !== 'admin') {
    if (!req.auth.profissionalId) return respostaErro(res, 403, 'Acesso negado.');
    filtro.profissionalId = req.auth.profissionalId;
  }

  const agendamento = await Appointment.findOneAndUpdate(
    filtro,
    { $set: { [campo]: new Date() } },
    { new: true }
  ).populate('profissionalId', 'nome').populate('servicoId', 'nome preco duracaoMinutos');
  if (!agendamento) return respostaErro(res, 404, 'Agendamento não encontrado.');
  res.json(serializarAgendamento(agendamento, agendamento.profissionalId, agendamento.servicoId));
}));

router.put('/:id/sinal-pix', autenticar, asyncHandler(async (req, res) => {
  const id = sanitizarObjectId(req.params.id);
  if (!id) return respostaErro(res, 400, 'ID inválido.');
  const filtro = {
    _id: id,
    status: { $ne: 'cancelado' },
    'pagamento.tipo': 'sinal_pix',
    'pagamento.statusSinal': { $ne: 'recebido' }
  };
  if (req.auth.role !== 'admin') {
    if (!req.auth.profissionalId) return respostaErro(res, 403, 'Acesso negado.');
    filtro.profissionalId = req.auth.profissionalId;
  }
  const agendamento = await Appointment.findOneAndUpdate(
    filtro,
    { $set: { 'pagamento.statusSinal': 'recebido' } },
    { new: true }
  ).populate('profissionalId', 'nome').populate('servicoId', 'nome preco duracaoMinutos');
  if (!agendamento) return respostaErro(res, 404, 'Agendamento não encontrado ou sinal já confirmado.');
  res.json(serializarAgendamento(agendamento, agendamento.profissionalId, agendamento.servicoId));
}));

router.delete('/:id/sinal-pendente', autenticar, asyncHandler(async (req, res) => {
  const id = sanitizarObjectId(req.params.id);
  if (!id) return respostaErro(res, 400, 'ID inválido.');
  const filtro = {
    _id: id,
    status: { $ne: 'cancelado' },
    'pagamento.tipo': 'sinal_pix',
    'pagamento.statusSinal': { $ne: 'recebido' }
  };
  if (req.auth.role !== 'admin') {
    if (!req.auth.profissionalId) return respostaErro(res, 403, 'Acesso negado.');
    filtro.profissionalId = req.auth.profissionalId;
  }
  const agendamento = await Appointment.findOneAndUpdate(
    filtro,
    { $set: { status: 'cancelado' } },
    { new: true }
  );
  if (!agendamento) return respostaErro(res, 404, 'Agendamento não encontrado ou sinal já recebido.');
  await registrarEventoCancelamento(agendamento);
  await gerarSugestoesHorarioLiberado(agendamento, { motivo: 'cancelamento' });
  await registrarAuditoria({
    origem: 'painel', acao: 'agendamento_cancelado',
    profissionalId: agendamento.profissionalId?._id || agendamento.profissionalId,
    usuarioId: req.auth.role === 'admin' ? req.auth.userId || null : null,
    agendamentoId: agendamento._id, detalhes: { motivo: 'sinal_pix_pendente' }, ip: req.ip || ''
  });
  res.json({ mensagem: 'Agendamento sem sinal recebido excluído.' });
}));

router.delete('/:id', autenticar, asyncHandler(async (req, res) => {
  const id = sanitizarObjectId(req.params.id);
  if (!id) return respostaErro(res, 400, 'ID inválido.');
  const filtro = { _id: id };
  if (req.auth.role !== 'admin') {
    if (!req.auth.profissionalId) return respostaErro(res, 403, 'Acesso negado.');
    filtro.profissionalId = req.auth.profissionalId;
  }
  const agendamento = await Appointment.findOneAndDelete(filtro);
  if (!agendamento) return respostaErro(res, 404, 'Agendamento não encontrado.');
  await registrarEventoCancelamento(agendamento);
  await gerarSugestoesHorarioLiberado(agendamento, { motivo: 'cancelamento' });
  await registrarAuditoria({
    origem: 'painel', acao: 'agendamento_excluido',
    profissionalId: agendamento.profissionalId?._id || agendamento.profissionalId,
    usuarioId: req.auth.role === 'admin' ? req.auth.userId || null : null,
    agendamentoId: agendamento._id, ip: req.ip || ''
  });
  res.json({ mensagem: 'Agendamento excluído.', agendamento: serializarAgendamento(agendamento) });
}));

router.put('/:id/status', autenticar, asyncHandler(async (req, res) => {
  const id = sanitizarObjectId(req.params.id);
  if (!id) return respostaErro(res, 400, 'ID inválido.');
  const permitidos = [
    'agendado',
    'confirmado',
    'em_atendimento',
    'finalizado',
    'cancelado',
    'nao_compareceu',
    'pendente',
    'concluido'
  ];
  const status = typeof req.body.status === 'string' ? req.body.status : '';
  if (!permitidos.includes(status)) return respostaErro(res, 400, 'Status inválido.');
  const filtro = { _id: id };
  if (req.auth.role !== 'admin') {
    if (!req.auth.profissionalId) return respostaErro(res, 403, 'Acesso negado.');
    filtro.profissionalId = req.auth.profissionalId;
    filtro.status = { $ne: 'cancelado' };
  }
  const agendamento = await Appointment.findOne(filtro);
  if (!agendamento) return respostaErro(res, 404, 'Agendamento não encontrado.');
  const statusAnterior = agendamento.status;
  agendamento.status = status;
  // Comanda amarrada ao atendimento: abre ao iniciar, fecha ao finalizar
  // (idempotente — finalizar de novo não duplica nem rebaixa estoque).
  let comandaFechada = null;
  if (status === 'em_atendimento') {
    await garantirComanda(agendamento);
  }
  if (status === 'finalizado' || status === 'concluido') {
    try {
      const resultado = await fecharComanda(agendamento, {
        formaPagamento: req.body?.formaPagamento,
        desconto: req.body?.desconto,
        produtos: req.body?.produtos
      });
      comandaFechada = resultado.comanda;
    } catch (error) {
      agendamento.status = statusAnterior;
      if (error.status) return respostaErro(res, error.status, error.message);
      throw error;
    }
  }
  if (status === 'cancelado' && statusAnterior !== 'cancelado') {
    agendamento.canceladoEm = new Date();
    agendamento.motivoCancelamento = String(req.body?.motivo || 'painel').slice(0, 300);
  }
  const isFinalized = status === 'finalizado' || status === 'concluido';
  const shouldAwardLoyalty = isFinalized && agendamento.telefoneNormalizado && !agendamento.fidelidadeJaPontuada && statusAnterior !== 'finalizado' && statusAnterior !== 'concluido';
  if (shouldAwardLoyalty) {
    agendamento.fidelidadeJaPontuada = true;
  }
  await agendamento.save();
  const profissionalDoc = await agendamento.populate('profissionalId', 'nome').populate('servicoId', 'nome preco duracaoMinutos');
  const resultado = serializarAgendamento(profissionalDoc, profissionalDoc.profissionalId, profissionalDoc.servicoId);
  if (profissionalDoc.comissaoValor !== undefined) {
    resultado.comissaoValor = profissionalDoc.comissaoValor;
    resultado.comissaoPercentual = profissionalDoc.comissaoPercentual;
  }
  if (comandaFechada) resultado.comanda = serializarComanda(comandaFechada);
  if (status === 'cancelado' && statusAnterior !== 'cancelado') {
    await registrarEventoCancelamento(agendamento);
    await gerarSugestoesHorarioLiberado(agendamento, { motivo: 'cancelamento' });
  }
  if (status === 'confirmado' || status === 'cancelado') {
    await registrarAuditoria({
      origem: 'painel',
      acao: status === 'confirmado' ? 'agendamento_confirmado' : 'agendamento_cancelado',
      profissionalId: agendamento.profissionalId?._id || agendamento.profissionalId,
      usuarioId: req.auth.role === 'admin' ? req.auth.userId || null : null,
      agendamentoId: agendamento._id,
      detalhes: { statusAnterior, status },
      ip: req.ip || ''
    });
  }
  if (shouldAwardLoyalty && agendamento.telefoneNormalizado) {
    const ClienteFidelidade = require('../models/ClienteFidelidade');
    let cliente = await ClienteFidelidade.findOne({ telefoneNormalizado: agendamento.telefoneNormalizado });
    if (!cliente) cliente = new ClienteFidelidade({ telefoneNormalizado: agendamento.telefoneNormalizado });
    cliente.pontos += 1;
    cliente.ajustes.push({ tipo: 'adicionar', pontos: 1, motivo: 'Agendamento finalizado', criadoPor: req.auth.role === 'admin' ? req.auth.userId || null : null });
    await cliente.save();
    resultado.fidelidadePontos = cliente.pontos;
  }
  res.json(resultado);
}));

router.get('/balanco', autenticar, asyncHandler(async (req, res) => {
  const profissores = req.auth.role === 'admin' ? await require('../models/Profissional').find({ ativo: true }).select('_id nome') : [{ _id: req.auth.profissionalId }];
  const resultados = [];
  for (const prof of profissores) {
    const agendamentos = await Appointment.find({
      profissionalId: prof._id,
      status: { $in: ['finalizado', 'concluido'] }
    });
    const totalServicos = agendamentos.reduce((s, a) => s + (a.pagamento?.valorFinal || 0), 0);
    const totalComissao = agendamentos.reduce((s, a) => s + (a.comissaoValor || 0), 0);
    const totalSalao = totalServicos - totalComissao;
    resultados.push({
      profissionalId: prof._id,
      profissionalNome: prof.nome,
      totalServicos,
      totalComissao,
      totalSalao
    });
  }
  const totalGeral = resultados.reduce((s, r) => ({ totalServicos: s.totalServicos + r.totalServicos, totalComissao: s.totalComissao + r.totalComissao, totalSalao: s.totalSalao + r.totalSalao }), { totalServicos: 0, totalComissao: 0, totalSalao: 0 });
  res.json({ porProfissional: resultados, total: totalGeral });
}));

module.exports = router;
