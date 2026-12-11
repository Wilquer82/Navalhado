const ListaEspera = require('../models/ListaEspera');
const Servico = require('../models/Servico');
const SugestaoListaEspera = require('../models/SugestaoListaEspera');
const { formatarDataAPI } = require('./validacoes');
const { linkWhatsApp } = require('./agenda');
const { criarEvento } = require('./eventosAgenda');

// Quem da lista combina com o horário liberado: mesmo serviço, profissional
// igual ou "qualquer um", e janela (data/horário preferidos) compatível.
function combinaComHorario(entrada, liberado) {
  if (entrada.status !== 'pendente') return false;
  const servicoEntrada = String(entrada.servicoId?._id || entrada.servicoId);
  if (servicoEntrada !== String(liberado.servicoId)) return false;
  if (entrada.profissionalId
    && String(entrada.profissionalId?._id || entrada.profissionalId) !== String(liberado.profissionalId)) {
    return false;
  }
  if (entrada.dataPreferida && entrada.dataPreferida !== liberado.data) return false;
  if (entrada.horarioInicioPreferido && liberado.horarioInicio < entrada.horarioInicioPreferido) return false;
  if (entrada.horarioFimPreferido && liberado.horarioInicio > entrada.horarioFimPreferido) return false;
  return true;
}

function serializarSugestao(sugestao) {
  return {
    _id: sugestao._id,
    profissionalId: sugestao.profissionalId,
    listaEsperaId: sugestao.listaEsperaId,
    agendamentoOrigemId: sugestao.agendamentoOrigemId || null,
    servicoId: sugestao.servicoId || null,
    servicoNome: sugestao.servicoNome || '',
    data: sugestao.data,
    horarioInicio: sugestao.horarioInicio,
    horarioFim: sugestao.horarioFim || '',
    nomeCliente: sugestao.nomeCliente,
    telefoneCliente: sugestao.telefoneCliente,
    whatsappLink: sugestao.whatsappLink || null,
    motivo: sugestao.motivo,
    status: sugestao.status,
    criadoEm: sugestao.createdAt || null
  };
}

// Gera sugestões quando um horário abre (cancelamento/remarcação) e um evento
// horario_liberado na caixa do profissional dono. NUNCA envia mensagem:
// o link wa.me fica pronto para o profissional aprovar e tocar.
// Best-effort: falha aqui não desfaz o cancelamento/remarcação.
async function gerarSugestoesHorarioLiberado(agendamentoLiberado, {
  motivo = 'cancelamento',
  dataLiberada,
  horarioInicioLiberado,
  horarioFimLiberado
} = {}) {
  try {
    const liberado = {
      profissionalId: agendamentoLiberado.profissionalId?._id || agendamentoLiberado.profissionalId,
      servicoId: agendamentoLiberado.servicoId?._id || agendamentoLiberado.servicoId,
      data: dataLiberada || formatarDataAPI(agendamentoLiberado.data),
      horarioInicio: horarioInicioLiberado || agendamentoLiberado.horarioInicio,
      horarioFim: horarioFimLiberado || agendamentoLiberado.horarioFim || ''
    };
    // Horário no passado não serve para chamar ninguém.
    if (new Date(`${liberado.data}T${liberado.horarioInicio}:00-03:00`) <= new Date()) return [];
    const entradas = await ListaEspera.find({ status: 'pendente' });
    const compativeis = entradas.filter(entrada => combinaComHorario(entrada, liberado));
    if (!compativeis.length) return [];

    const servico = agendamentoLiberado.servicoId?.nome
      ? agendamentoLiberado.servicoId
      : await Servico.findById(liberado.servicoId);
    const servicoNome = servico?.nome || 'seu serviço';

    const sugestoes = [];
    for (const entrada of compativeis) {
      const dedupeKey = `${entrada._id}:${agendamentoLiberado._id}:${liberado.data}:${liberado.horarioInicio}`;
      const existente = await SugestaoListaEspera.findOne({ dedupeKey });
      if (existente) { sugestoes.push(existente); continue; }
      const mensagem = `Olá, ${entrada.nome}! Abriu um horário no Salão Navalhado para ${servicoNome} em ${liberado.data} às ${liberado.horarioInicio}. Quer que eu reserve para você?`;
      const sugestao = new SugestaoListaEspera({
        profissionalId: liberado.profissionalId,
        listaEsperaId: entrada._id,
        agendamentoOrigemId: agendamentoLiberado._id,
        servicoId: liberado.servicoId,
        servicoNome,
        data: liberado.data,
        horarioInicio: liberado.horarioInicio,
        horarioFim: liberado.horarioFim,
        nomeCliente: entrada.nome,
        telefoneCliente: entrada.telefoneNormalizado,
        whatsappLink: linkWhatsApp(entrada.telefoneNormalizado, mensagem),
        motivo,
        status: 'pendente',
        dedupeKey
      });
      try {
        await sugestao.save();
        sugestoes.push(sugestao);
      } catch (error) {
        if (error.code !== 11000) throw error;
        const corrida = await SugestaoListaEspera.findOne({ dedupeKey });
        if (corrida) sugestoes.push(corrida);
      }
    }

    if (sugestoes.length) {
      await criarEvento({
        agendamento: {
          _id: agendamentoLiberado._id,
          profissionalId: liberado.profissionalId,
          data: new Date(`${liberado.data}T12:00:00-03:00`),
          horarioInicio: liberado.horarioInicio,
          horarioFim: liberado.horarioFim,
          inicioEm: new Date(`${liberado.data}T${liberado.horarioInicio}:00-03:00`),
          nomeCliente: '',
          telefoneCliente: '',
          status: 'cancelado'
        },
        tipo: 'horario_liberado',
        disponivelEm: new Date(),
        servico,
        payloadExtra: {
          sugestoesListaEspera: sugestoes.length,
          requerAprovacao: true,
          mensagem: 'Horário liberado: há sugestões da lista de espera aguardando sua aprovação. Nada foi enviado.'
        }
      }).catch(() => null);
    }
    return sugestoes;
  } catch (error) {
    console.error(`Falha ao gerar sugestões de lista de espera: ${error.message}`);
    return [];
  }
}

module.exports = { combinaComHorario, serializarSugestao, gerarSugestoesHorarioLiberado };
