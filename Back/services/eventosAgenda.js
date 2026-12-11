const EventoAgenda = require('../models/EventoAgenda');
const { formatarDataAPI } = require('./validacoes');
const { tentarPushEvento } = require('./pushProfissional');

function inicioDoAgendamento(agendamento) {
  if (agendamento.inicioEm) return new Date(agendamento.inicioEm);
  const data = formatarDataAPI(agendamento.data);
  return new Date(`${data}T${agendamento.horarioInicio}:00-03:00`);
}

function payloadDoAgendamento(agendamento, servico) {
  return {
    nomeCliente: agendamento.nomeCliente,
    telefoneCliente: agendamento.telefoneCliente,
    servicoNome: servico?.nome || agendamento.servicoNome || '',
    data: formatarDataAPI(agendamento.data),
    horarioInicio: agendamento.horarioInicio,
    horarioFim: agendamento.horarioFim,
    status: agendamento.status
  };
}

function dedupeKey(agendamento, tipo) {
  return `${agendamento._id}:${tipo}:${inicioDoAgendamento(agendamento).toISOString()}`;
}

// Cria (ou reaproveita) um evento. Dedupe pela dedupeKey única:
// - já existe pendente/entregue/confirmado -> devolve o existente, sem duplicar;
// - existe invalidado (ex.: lembrete de horário antigo que voltou) -> reativa.
async function criarEvento({ agendamento, tipo, disponivelEm, servico, payloadExtra }, { modelo = EventoAgenda } = {}) {
  const chave = dedupeKey(agendamento, tipo);
  const dados = {
    profissionalId: agendamento.profissionalId?._id || agendamento.profissionalId,
    agendamentoId: agendamento._id,
    tipo,
    dedupeKey: chave,
    disponivelEm,
    payload: { ...payloadDoAgendamento(agendamento, servico), ...(payloadExtra || {}) }
  };

  const existente = await modelo.findOne({ dedupeKey: chave });
  if (existente) {
    if (existente.status === 'invalidado') {
      existente.status = 'pendente';
      existente.disponivelEm = disponivelEm;
      existente.payload = dados.payload;
      existente.entregueEm = null;
      existente.confirmadoEm = null;
      existente.pushStatus = 'pendente';
      existente.pushTentativas = 0;
      existente.pushEnviadoEm = null;
      await existente.save();
    }
    return existente;
  }

  try {
    const evento = new modelo(dados);
    await evento.save();
    return evento;
  } catch (error) {
    if (error.code === 11000) {
      // Corrida entre duas criações simultâneas: o índice único decidiu.
      return modelo.findOne({ dedupeKey: chave });
    }
    throw error;
  }
}

async function invalidarLembretesPendentes(agendamento, { modelo = EventoAgenda, excetoDedupeKey } = {}) {
  const filtro = {
    agendamentoId: agendamento._id,
    tipo: 'lembrete_15min',
    status: { $in: ['pendente', 'entregue'] }
  };
  if (excetoDedupeKey) filtro.dedupeKey = { $ne: excetoDedupeKey };
  await modelo.updateMany(filtro, { $set: { status: 'invalidado' } });
}

// Eventos são best-effort em relação à operação principal (agendar/cancelar):
// falha aqui é logada, não desfaz o agendamento. O push também é best-effort.
async function registrarEventosNovoAgendamento(agendamento, { servico, agora = new Date(), modelo, tentarPush = tentarPushEvento } = {}) {
  try {
    const inicio = inicioDoAgendamento(agendamento);
    const novo = await criarEvento(
      { agendamento, tipo: 'novo_agendamento', disponivelEm: agora, servico },
      { modelo }
    );
    await criarEvento(
      { agendamento, tipo: 'lembrete_15min', disponivelEm: new Date(inicio.getTime() - 15 * 60 * 1000), servico },
      { modelo }
    );
    if (novo) {
      const resultadoPush = await tentarPush(novo).catch(() => 'falhou');
      if (resultadoPush === 'enviado' || resultadoPush === 'sem_assinatura') {
        novo.pushStatus = resultadoPush;
        novo.pushEnviadoEm = resultadoPush === 'enviado' ? new Date() : null;
        await novo.save().catch(() => {});
      }
    }
    return novo;
  } catch (error) {
    console.error(`Falha ao registrar eventos do agendamento ${agendamento?._id}: ${error.message}`);
    return null;
  }
}

async function registrarEventoCancelamento(agendamento, { servico, agora = new Date(), modelo } = {}) {
  try {
    await invalidarLembretesPendentes(agendamento, { modelo });
    return await criarEvento(
      { agendamento, tipo: 'cancelado', disponivelEm: agora, servico },
      { modelo }
    );
  } catch (error) {
    console.error(`Falha ao registrar cancelamento do agendamento ${agendamento?._id}: ${error.message}`);
    return null;
  }
}

async function registrarEventoRemarcacao(agendamento, { servico, agora = new Date(), modelo } = {}) {
  try {
    const inicio = inicioDoAgendamento(agendamento);
    const chaveLembreteNovo = dedupeKey(agendamento, 'lembrete_15min');
    await invalidarLembretesPendentes(agendamento, { modelo, excetoDedupeKey: chaveLembreteNovo });
    const remarcado = await criarEvento(
      { agendamento, tipo: 'remarcado', disponivelEm: agora, servico },
      { modelo }
    );
    await criarEvento(
      { agendamento, tipo: 'lembrete_15min', disponivelEm: new Date(inicio.getTime() - 15 * 60 * 1000), servico },
      { modelo }
    );
    return remarcado;
  } catch (error) {
    console.error(`Falha ao registrar remarcação do agendamento ${agendamento?._id}: ${error.message}`);
    return null;
  }
}

module.exports = {
  inicioDoAgendamento,
  payloadDoAgendamento,
  dedupeKey,
  criarEvento,
  invalidarLembretesPendentes,
  registrarEventosNovoAgendamento,
  registrarEventoCancelamento,
  registrarEventoRemarcacao
};
