const express = require('express');
const Appointment = require('../models/Appointment');
const Bloqueio = require('../models/Bloqueio');
const EventoAgenda = require('../models/EventoAgenda');
const Profissional = require('../models/Profissional');
const Servico = require('../models/Servico');
const AssinaturaPushProfissional = require('../models/AssinaturaPushProfissional');
const { asyncHandler } = require('../middlewares/auth');
const {
  autenticarMuse,
  exigirEscopo,
  exigirIdempotencia,
  limiteMusePorChave,
  limiteMusePorIp
} = require('../middlewares/museAuth');
const {
  dataValida,
  horarioValido,
  formatarDataAPI,
  dataBanco,
  minutos,
  horario,
  sanitizarObjectId,
  normalizarTelefone,
  normalizarTelefoneBrasileiro,
  validarNome
} = require('../services/validacoes');
const {
  obterConfiguracao,
  horarioDoProfissional,
  servicoDoProfissional,
  horariosDisponiveis,
  validarAgendamento,
  linksNotificacao
} = require('../services/agenda');
const {
  registrarEventosNovoAgendamento,
  registrarEventoCancelamento,
  registrarEventoRemarcacao
} = require('../services/eventosAgenda');
const { registrarAuditoria } = require('../services/auditoria');

const router = express.Router();
const respostaErro = (res, status, mensagem) => res.status(status).json({ erro: mensagem });

router.use(limiteMusePorIp, autenticarMuse, limiteMusePorChave);

async function profissionalDaChave(req) {
  return Profissional.findOne({ _id: req.muse.profissionalId, ativo: true });
}

function serializarAgendamentoMuse(agendamento, servico) {
  const servicoDoc = servico || (agendamento.servicoId?.nome ? agendamento.servicoId : null);
  return {
    _id: agendamento._id,
    profissionalId: agendamento.profissionalId?._id || agendamento.profissionalId,
    servicoId: servicoDoc?._id || agendamento.servicoId,
    servico: servicoDoc
      ? { _id: servicoDoc._id, nome: servicoDoc.nome, duracaoMinutos: servicoDoc.duracaoMinutos }
      : null,
    data: formatarDataAPI(agendamento.data),
    horarioInicio: agendamento.horarioInicio,
    horarioFim: agendamento.horarioFim,
    nomeCliente: agendamento.nomeCliente,
    telefoneCliente: agendamento.telefoneCliente,
    cliente: { nome: agendamento.nomeCliente, telefone: agendamento.telefoneCliente },
    observacoes: agendamento.observacoes || '',
    status: agendamento.status
  };
}

async function comLinksWhatsApp(agendamento, profissional) {
  const servicoDoc = agendamento.servicoId?.nome ? agendamento.servicoId : null;
  const base = serializarAgendamentoMuse(agendamento, servicoDoc);
  if (!servicoDoc || !profissional) return base;
  const links = await linksNotificacao(agendamento, profissional, servicoDoc);
  // Links wa.me para o cliente (1 toque, envio manual). Nunca token de confirmação.
  return {
    ...base,
    whatsappConfirmacao: links.whatsappConfirmacao,
    whatsappLembrete: links.whatsappLembrete
  };
}

function auditoriaMuse(req, acao, agendamentoId, detalhes) {
  return registrarAuditoria({
    origem: 'muse',
    acao,
    profissionalId: req.muse.profissionalId,
    chaveId: req.muse.chaveId,
    agendamentoId: agendamentoId || null,
    detalhes: detalhes || {},
    ip: req.ip || ''
  });
}

router.get('/eu', asyncHandler(async (req, res) => {
  const profissional = await profissionalDaChave(req);
  if (!profissional) return respostaErro(res, 404, 'Profissional não encontrado.');
  const config = await obterConfiguracao();
  const hoje = formatarDataAPI(new Date());
  const expedienteHoje = horarioDoProfissional(profissional, hoje, config);
  res.json({
    profissional: { id: profissional._id, nome: profissional.nome },
    escopos: req.muse.escopos,
    chave: { nome: req.muse.nome, prefixo: req.muse.prefixo },
    hoje,
    expedienteHoje: expedienteHoje || null
  });
}));

router.get('/agenda', exigirEscopo('agenda:ler'), asyncHandler(async (req, res) => {
  const data = typeof req.query.data === 'string' ? req.query.data.trim() : '';
  const de = typeof req.query.de === 'string' ? req.query.de.trim() : '';
  const ate = typeof req.query.ate === 'string' ? req.query.ate.trim() : '';
  let inicio;
  let fim;
  if (data) {
    if (!dataValida(data)) return respostaErro(res, 400, 'Data inválida.');
    inicio = new Date(`${data}T00:00:00-03:00`);
    fim = new Date(inicio.getTime() + 24 * 60 * 60 * 1000);
  } else if (de || ate) {
    if (!dataValida(de) || !dataValida(ate) || de > ate) {
      return respostaErro(res, 400, 'Informe de e ate válidos (YYYY-MM-DD), com de <= ate.');
    }
    inicio = new Date(`${de}T00:00:00-03:00`);
    fim = new Date(new Date(`${ate}T00:00:00-03:00`).getTime() + 24 * 60 * 60 * 1000);
    if (fim - inicio > 32 * 24 * 60 * 60 * 1000) {
      return respostaErro(res, 400, 'Período máximo de 31 dias.');
    }
  } else {
    const hoje = formatarDataAPI(new Date());
    inicio = new Date(`${hoje}T00:00:00-03:00`);
    fim = new Date(inicio.getTime() + 24 * 60 * 60 * 1000);
  }
  const profissional = await profissionalDaChave(req);
  if (!profissional) return respostaErro(res, 404, 'Profissional não encontrado.');
  const agendamentos = await Appointment.find({
    profissionalId: req.muse.profissionalId,
    data: { $gte: inicio, $lt: fim },
    status: { $ne: 'cancelado' }
  }).populate('servicoId', 'nome preco duracaoMinutos').sort({ data: 1, horarioInicio: 1 });
  const resultado = [];
  for (const agendamento of agendamentos) {
    resultado.push(await comLinksWhatsApp(agendamento, profissional));
  }
  res.json(resultado);
}));

router.get('/horarios-disponiveis', exigirEscopo('agenda:ler'), asyncHandler(async (req, res) => {
  const data = typeof req.query.data === 'string' ? req.query.data.trim() : '';
  const servicoId = sanitizarObjectId(req.query.servicoId);
  if (!dataValida(data)) return respostaErro(res, 400, 'Data inválida.');
  if (req.query.servicoId && !servicoId) return respostaErro(res, 400, 'servicoId inválido.');
  const profissional = await profissionalDaChave(req);
  if (!profissional) return respostaErro(res, 404, 'Profissional não encontrado.');
  const config = await obterConfiguracao();
  const livres = await horariosDisponiveis(profissional, data, servicoId, config);
  res.json(livres);
}));

router.get('/servicos', exigirEscopo('agenda:ler'), asyncHandler(async (req, res) => {
  const profissional = await profissionalDaChave(req);
  if (!profissional) return respostaErro(res, 404, 'Profissional não encontrado.');
  const resultado = [];
  for (const vinculo of profissional.servicos || []) {
    const servico = await Servico.findOne({ _id: vinculo.servicoId, ativo: true });
    if (servico) {
      resultado.push({
        _id: servico._id,
        nome: servico.nome,
        preco: vinculo.preco,
        duracaoMinutos: vinculo.duracaoMinutos
      });
    }
  }
  if (resultado.length === 0) {
    const idsVinculados = await Profissional.distinct('servicos.servicoId', {
      'servicos.servicoId': { $exists: true }
    });
    const globais = await Servico.find({ ativo: true, _id: { $nin: idsVinculados } }).sort({ nome: 1 });
    for (const servico of globais) {
      resultado.push({
        _id: servico._id,
        nome: servico.nome,
        preco: servico.preco,
        duracaoMinutos: servico.duracaoMinutos
      });
    }
  }
  resultado.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  res.json(resultado);
}));

router.get('/clientes', exigirEscopo('clientes:ler'), asyncHandler(async (req, res) => {
  const busca = String(req.query.busca || '').trim().toLowerCase();
  const limiteBruto = Number(req.query.limite || 20);
  const limite = Number.isFinite(limiteBruto)
    ? Math.min(50, Math.max(1, Math.floor(limiteBruto)))
    : 20;
  // Só clientes da própria agenda; varredura limitada, sem exportação em massa.
  const agendamentos = await Appointment.find({
    profissionalId: req.muse.profissionalId,
    status: { $ne: 'cancelado' }
  }).sort({ data: -1, horarioInicio: -1 }).limit(1000);
  const porTelefone = new Map();
  for (const agendamento of agendamentos) {
    const chave = agendamento.telefoneNormalizado
      || normalizarTelefoneBrasileiro(agendamento.telefoneCliente)
      || normalizarTelefone(agendamento.telefoneCliente);
    if (!chave || porTelefone.has(chave)) continue;
    porTelefone.set(chave, {
      nome: agendamento.nomeCliente,
      telefone: agendamento.telefoneCliente,
      ultimaVisita: formatarDataAPI(agendamento.data)
    });
  }
  let clientes = [...porTelefone.values()];
  if (busca) {
    const buscaDigitos = normalizarTelefone(busca);
    clientes = clientes.filter(cliente =>
      cliente.nome.toLowerCase().includes(busca)
      || (buscaDigitos && normalizarTelefone(cliente.telefone).includes(buscaDigitos))
    );
  }
  res.json(clientes.slice(0, limite));
}));

router.post(
  '/agendamentos',
  exigirEscopo('agenda:escrever'),
  exigirIdempotencia,
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    // profissionalId do corpo é ignorado: vale sempre o da chave.
    const servicoId = sanitizarObjectId(body.servicoId);
    const data = String(body.data || '').trim();
    const horarioInicio = String(body.horarioInicio || body.horario || '').trim();
    const nomeCliente = String(body.nomeCliente || body.cliente?.nome || '').trim();
    const telefoneCliente = String(body.telefoneCliente || body.cliente?.telefone || '').trim();
    const observacoes = typeof body.observacoes === 'string' ? body.observacoes.trim() : '';
    if (!servicoId || !data || !horarioInicio || !nomeCliente || !telefoneCliente) {
      return respostaErro(res, 400, 'Preencha servicoId, data, horarioInicio, nomeCliente e telefoneCliente.');
    }
    if (!validarNome(nomeCliente)) return respostaErro(res, 400, 'Nome deve ter pelo menos 3 caracteres.');
    if (!dataValida(data)) return respostaErro(res, 400, 'Data inválida.');
    if (!horarioValido(horarioInicio)) return respostaErro(res, 400, 'Horário inválido.');
    if (observacoes.length > 500) return respostaErro(res, 400, 'Observações devem ter no máximo 500 caracteres.');
    if (normalizarTelefone(telefoneCliente).length < 10) return respostaErro(res, 400, 'Telefone inválido.');

    const profissional = await profissionalDaChave(req);
    if (!profissional) return respostaErro(res, 404, 'Profissional não encontrado.');
    const vinculo = await servicoDoProfissional(profissional, servicoId);
    if (!vinculo) return respostaErro(res, 400, 'Serviço não atendido por este profissional.');
    const duracao = vinculo.vinculo.duracaoMinutos;
    const validacao = await validarAgendamento({
      profissionalId: req.muse.profissionalId,
      servicoId,
      data,
      horarioInicio,
      duracaoMinutos: duracao
    });
    if (validacao.erro) {
      const status = /reservado/i.test(validacao.erro) ? 409 : 400;
      return respostaErro(res, status, validacao.erro);
    }
    const telefoneNormalizado = normalizarTelefoneBrasileiro(telefoneCliente);
    const agendamento = new Appointment({
      profissionalId: req.muse.profissionalId,
      servicoId,
      data: dataBanco(data),
      horarioInicio,
      horarioFim: horario(minutos(horarioInicio) + duracao),
      inicioEm: new Date(`${data}T${horarioInicio}:00-03:00`),
      lembreteEm: new Date(new Date(`${data}T${horarioInicio}:00-03:00`).getTime() - 15 * 60 * 1000),
      nomeCliente,
      telefoneCliente,
      ...(telefoneNormalizado ? { telefoneNormalizado } : {}),
      observacoes,
      pagamento: {
        tipo: 'integral',
        valorOriginal: vinculo.vinculo.preco,
        valorFinal: vinculo.vinculo.preco,
        valorRestante: vinculo.vinculo.preco
      },
      status: 'agendado'
    });
    try {
      await agendamento.save();
    } catch (error) {
      if (error.code === 11000) return respostaErro(res, 409, 'Horário já reservado.');
      throw error;
    }
    await registrarEventosNovoAgendamento(agendamento, { servico: vinculo.servico });
    await auditoriaMuse(req, 'agendamento_criado', agendamento._id);
    res.status(201).json(serializarAgendamentoMuse(agendamento, vinculo.servico));
  })
);

async function agendamentoProprio(req, res) {
  const id = sanitizarObjectId(req.params.id);
  if (!id) {
    respostaErro(res, 400, 'ID inválido.');
    return null;
  }
  const agendamento = await Appointment.findOne({
    _id: id,
    profissionalId: req.muse.profissionalId
  });
  if (!agendamento) {
    respostaErro(res, 404, 'Agendamento não encontrado.');
    return null;
  }
  return agendamento;
}

router.post(
  '/agendamentos/:id/confirmar',
  exigirEscopo('agenda:escrever'),
  exigirIdempotencia,
  asyncHandler(async (req, res) => {
    const agendamento = await agendamentoProprio(req, res);
    if (!agendamento) return;
    if (agendamento.status === 'cancelado') {
      return respostaErro(res, 409, 'Agendamento cancelado não pode ser confirmado.');
    }
    if (agendamento.status !== 'confirmado') {
      agendamento.status = 'confirmado';
      await agendamento.save();
    }
    await auditoriaMuse(req, 'agendamento_confirmado', agendamento._id);
    res.json({
      mensagem: 'Agendamento confirmado com sucesso.',
      agendamento: serializarAgendamentoMuse(agendamento)
    });
  })
);

router.post(
  '/agendamentos/:id/cancelar',
  exigirEscopo('agenda:escrever'),
  exigirIdempotencia,
  asyncHandler(async (req, res) => {
    const agendamento = await agendamentoProprio(req, res);
    if (!agendamento) return;
    const motivo = typeof req.body?.motivo === 'string' ? req.body.motivo.trim().slice(0, 300) : '';
    if (agendamento.status !== 'cancelado') {
      agendamento.status = 'cancelado';
      await agendamento.save();
      await registrarEventoCancelamento(agendamento);
    }
    await auditoriaMuse(req, 'agendamento_cancelado', agendamento._id, { motivo });
    res.json({
      mensagem: 'Agendamento cancelado.',
      agendamento: serializarAgendamentoMuse(agendamento)
    });
  })
);

router.post(
  '/agendamentos/:id/remarcar',
  exigirEscopo('agenda:escrever'),
  exigirIdempotencia,
  asyncHandler(async (req, res) => {
    const agendamento = await agendamentoProprio(req, res);
    if (!agendamento) return;
    if (agendamento.status === 'cancelado') {
      return respostaErro(res, 409, 'Agendamento cancelado não pode ser remarcado.');
    }
    const data = String(req.body?.data || '').trim();
    const horarioInicio = String(req.body?.horarioInicio || req.body?.horario || '').trim();
    if (!dataValida(data)) return respostaErro(res, 400, 'Data inválida.');
    if (!horarioValido(horarioInicio)) return respostaErro(res, 400, 'Horário inválido.');

    const profissional = await profissionalDaChave(req);
    if (!profissional) return respostaErro(res, 404, 'Profissional não encontrado.');
    const servicoId = agendamento.servicoId?._id || agendamento.servicoId;
    const vinculo = await servicoDoProfissional(profissional, servicoId);
    const duracao = vinculo?.vinculo.duracaoMinutos
      || (minutos(agendamento.horarioFim) - minutos(agendamento.horarioInicio));
    const validacao = await validarAgendamento({
      profissionalId: req.muse.profissionalId,
      servicoId,
      data,
      horarioInicio,
      duracaoMinutos: duracao,
      excluirId: agendamento._id
    });
    if (validacao.erro) {
      const status = /reservado/i.test(validacao.erro) ? 409 : 400;
      return respostaErro(res, status, validacao.erro);
    }
    const antes = { data: formatarDataAPI(agendamento.data), horarioInicio: agendamento.horarioInicio };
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
    await auditoriaMuse(req, 'agendamento_remarcado', agendamento._id, {
      antes,
      depois: { data, horarioInicio }
    });
    res.json({
      mensagem: 'Agendamento remarcado.',
      agendamento: serializarAgendamentoMuse(agendamento, vinculo?.servico)
    });
  })
);

router.post(
  '/bloqueios',
  exigirEscopo('bloqueios:escrever'),
  exigirIdempotencia,
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    const data = typeof body.data === 'string' ? body.data.trim() : '';
    const recorrente = body.recorrente === true || body.tipo === 'dia-semana';
    const dia = recorrente ? Number(body.diaSemana) : undefined;
    const recorrenteAte = typeof body.recorrenteAte === 'string' ? body.recorrenteAte.trim() : '';
    if (recorrente) {
      if (!Number.isInteger(dia) || dia < 0 || dia > 6) {
        return respostaErro(res, 400, 'Dia da semana inválido (0-6).');
      }
      if (recorrenteAte && !dataValida(recorrenteAte)) {
        return respostaErro(res, 400, 'Data final da recorrência inválida (YYYY-MM-DD).');
      }
    } else if (!dataValida(data)) {
      return respostaErro(res, 400, 'Data inválida (YYYY-MM-DD).');
    }
    const { horarioInicio, horarioFim } = body;
    if (horarioInicio || horarioFim) {
      if (!horarioInicio || !horarioFim || !horarioValido(horarioInicio) || !horarioValido(horarioFim)) {
        return respostaErro(res, 400, 'Horário inválido (HH:MM).');
      }
      if (horarioInicio >= horarioFim) {
        return respostaErro(res, 400, 'Horário de início deve ser anterior ao fim.');
      }
    }
    const bloqueio = new Bloqueio({
      profissionalId: req.muse.profissionalId,
      data: recorrente ? undefined : data,
      horarioInicio: horarioInicio || undefined,
      horarioFim: horarioFim || undefined,
      motivo: String(body.motivo || '').slice(0, 300),
      diaSemana: dia,
      recorrente,
      recorrenteAte: recorrente ? recorrenteAte || undefined : undefined,
      ativo: true
    });
    await bloqueio.save();
    await auditoriaMuse(req, 'bloqueio_criado', null, { bloqueioId: String(bloqueio._id) });
    res.status(201).json({
      _id: bloqueio._id,
      profissionalId: bloqueio.profissionalId,
      data: bloqueio.data,
      diaSemana: bloqueio.diaSemana,
      horarioInicio: bloqueio.horarioInicio,
      horarioFim: bloqueio.horarioFim,
      recorrente: bloqueio.recorrente,
      recorrenteAte: bloqueio.recorrenteAte || '',
      motivo: bloqueio.motivo,
      ativo: bloqueio.ativo
    });
  })
);

router.delete(
  '/bloqueios/:id',
  exigirEscopo('bloqueios:escrever'),
  exigirIdempotencia,
  asyncHandler(async (req, res) => {
    const id = sanitizarObjectId(req.params.id);
    if (!id) return respostaErro(res, 400, 'ID inválido.');
    const bloqueio = await Bloqueio.findOne({
      _id: id,
      profissionalId: req.muse.profissionalId,
      ativo: true
    });
    if (!bloqueio) return respostaErro(res, 404, 'Bloqueio não encontrado.');
    bloqueio.ativo = false;
    await bloqueio.save();
    await auditoriaMuse(req, 'bloqueio_removido', null, { bloqueioId: String(bloqueio._id) });
    res.json({ mensagem: 'Bloqueio removido.' });
  })
);

router.post(
  '/folgas',
  exigirEscopo('bloqueios:escrever'),
  exigirIdempotencia,
  asyncHandler(async (req, res) => {
    const data = String(req.body?.data || '').trim();
    if (!dataValida(data)) return respostaErro(res, 400, 'Data inválida.');
    const profissional = await profissionalDaChave(req);
    if (!profissional) return respostaErro(res, 404, 'Profissional não encontrado.');
    const folga = new Date(`${data}T12:00:00-03:00`);
    const jaExiste = (profissional.folgas || []).some(
      item => new Date(item).toISOString().slice(0, 10) === folga.toISOString().slice(0, 10)
    );
    if (!jaExiste) {
      profissional.folgas = [...(profissional.folgas || []), folga];
      await profissional.save();
    }
    await auditoriaMuse(req, 'folga_criada', null, { data });
    res.json({ mensagem: 'Folga registrada.', folgas: profissional.folgas });
  })
);

// Cursor opaco baseado em disponivelEm + _id (lembrete nasce antes de ficar
// disponível, então cursor por criadoEm pularia o lembrete).
function codificarCursor(evento) {
  return Buffer.from(JSON.stringify({
    disponivelEm: new Date(evento.disponivelEm).toISOString(),
    id: String(evento._id)
  })).toString('base64url');
}

function decodificarCursor(cursor) {
  try {
    const dados = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8'));
    const disponivelEm = new Date(dados.disponivelEm);
    if (Number.isNaN(disponivelEm.getTime()) || !sanitizarObjectId(dados.id)) return null;
    return { disponivelEm, id: dados.id };
  } catch {
    return null;
  }
}

router.get('/eventos', exigirEscopo('eventos:ler'), asyncHandler(async (req, res) => {
  const agora = new Date();
  const query = {
    profissionalId: req.muse.profissionalId,
    status: { $in: ['pendente', 'entregue'] },
    disponivelEm: { $lte: agora }
  };
  let cursorAtual = null;
  if (req.query.desde) {
    const cursor = decodificarCursor(req.query.desde);
    if (!cursor) return respostaErro(res, 400, 'Cursor inválido.');
    cursorAtual = String(req.query.desde);
    query.$or = [
      { disponivelEm: { $gt: cursor.disponivelEm, $lte: agora } },
      { disponivelEm: cursor.disponivelEm, _id: { $gt: cursor.id } }
    ];
    delete query.disponivelEm;
  }
  const limiteBruto = Number(req.query.limite || 50);
  const limite = Number.isFinite(limiteBruto)
    ? Math.min(100, Math.max(1, Math.floor(limiteBruto)))
    : 50;
  const eventos = await EventoAgenda.find(query)
    .sort({ disponivelEm: 1, _id: 1 })
    .limit(limite);

  // Marca entrega (best-effort); evento só sai da caixa com ack.
  const pendentes = eventos.filter(evento => evento.status === 'pendente');
  if (pendentes.length) {
    await EventoAgenda.updateMany(
      { _id: { $in: pendentes.map(evento => evento._id) }, status: 'pendente' },
      { $set: { status: 'entregue', entregueEm: agora } }
    ).catch(() => {});
    for (const evento of pendentes) {
      evento.status = 'entregue';
      evento.entregueEm = agora;
    }
  }

  res.json({
    eventos: eventos.map(evento => ({
      _id: evento._id,
      tipo: evento.tipo,
      agendamentoId: evento.agendamentoId,
      disponivelEm: evento.disponivelEm,
      status: evento.status,
      payload: evento.payload || {}
    })),
    proximoCursor: eventos.length ? codificarCursor(eventos[eventos.length - 1]) : cursorAtual
  });
}));

router.post(
  '/eventos/:id/ack',
  exigirEscopo('eventos:ler'),
  exigirIdempotencia,
  asyncHandler(async (req, res) => {
    const id = sanitizarObjectId(req.params.id);
    if (!id) return respostaErro(res, 400, 'ID inválido.');
    const evento = await EventoAgenda.findOne({
      _id: id,
      profissionalId: req.muse.profissionalId
    });
    if (!evento) return respostaErro(res, 404, 'Evento não encontrado.');
    if (evento.status !== 'confirmado') {
      evento.status = 'confirmado';
      evento.confirmadoEm = new Date();
      await evento.save();
    }
    res.json({ mensagem: 'Evento confirmado.', eventoId: evento._id });
  })
);

function assinaturaPushValida(assinatura) {
  if (!assinatura?.endpoint || !assinatura.keys?.p256dh || !assinatura.keys?.auth) return false;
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

router.post(
  '/push-assinatura',
  exigirEscopo('eventos:ler'),
  exigirIdempotencia,
  asyncHandler(async (req, res) => {
    const assinatura = req.body?.assinatura || req.body;
    if (!assinaturaPushValida(assinatura)) {
      return respostaErro(res, 400, 'Assinatura de notificações inválida.');
    }
    let registro = await AssinaturaPushProfissional.findOne({ endpoint: assinatura.endpoint });
    if (registro) {
      registro.profissionalId = req.muse.profissionalId;
      registro.keys = assinatura.keys;
      registro.ativo = true;
      registro.userAgent = String(req.headers['user-agent'] || '').slice(0, 300);
      await registro.save();
    } else {
      registro = new AssinaturaPushProfissional({
        profissionalId: req.muse.profissionalId,
        endpoint: assinatura.endpoint,
        keys: assinatura.keys,
        userAgent: String(req.headers['user-agent'] || '').slice(0, 300),
        ativo: true
      });
      await registro.save();
    }
    await auditoriaMuse(req, 'push_assinatura_registrada', null);
    res.status(201).json({ mensagem: 'Assinatura push registrada.', _id: registro._id });
  })
);

module.exports = router;
module.exports.assinaturaPushValida = assinaturaPushValida;
