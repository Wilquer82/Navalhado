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
  serializarAgendamento
} = require('../services/agenda');
const { criarRateLimit } = require('../middlewares/rateLimit');
const {
  registrarEventosNovoAgendamento,
  registrarEventoCancelamento
} = require('../services/eventosAgenda');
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
  if (usarSinalPix && !String(profissional.chavePix || '').trim()) {
    return respostaErro(res, 400, 'Este profissional ainda não cadastrou uma chave PIX.');
  }
  if (usarSinalPix && !aceiteSinal) {
    return respostaErro(res, 400, 'Confirme o compromisso de pagamento do sinal para continuar.');
  }
  const duracao = vinculo.vinculo.duracaoMinutos;
  const valorOriginalCentavos = Math.round(Number(vinculo.vinculo.preco) * 100);
  const valorSinalCentavos = usarSinalPix ? Math.round(valorOriginalCentavos / 2) : 0;
  const descontoCentavos = usarSinalPix ? Math.round(valorOriginalCentavos / 10) : 0;
  const pagamento = {
    tipo: usarSinalPix ? 'sinal_pix' : 'integral',
    valorOriginal: valorOriginalCentavos / 100,
    valorSinal: valorSinalCentavos / 100,
    desconto: descontoCentavos / 100,
    valorFinal: (valorOriginalCentavos - descontoCentavos) / 100,
    valorRestante: (valorOriginalCentavos - descontoCentavos - valorSinalCentavos) / 100,
    aceiteSinal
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
  const shouldAwardCommission = status === 'finalizado' && statusAnterior !== 'finalizado' && !agendamento.comissaoValor;
  if (shouldAwardCommission) {
    const Profissional = require('../models/Profissional');
    const profissional = await Profissional.findById(agendamento.profissionalId);
    const percentual = profissional?.comissaoPercentual ?? 50;
    const valorFinal = agendamento.pagamento?.valorFinal ?? 0;
    agendamento.comissaoValor = parseFloat((valorFinal * percentual / 100).toFixed(2));
    agendamento.comissaoPercentual = percentual;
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
  if (status === 'cancelado' && statusAnterior !== 'cancelado') {
    await registrarEventoCancelamento(agendamento);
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
