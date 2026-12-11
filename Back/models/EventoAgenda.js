const mongoose = require('mongoose');

const eventoAgendaSchema = new mongoose.Schema({
  profissionalId: { type: mongoose.Schema.Types.ObjectId, ref: 'Profissional', required: true },
  agendamentoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Appointment', required: true },
  tipo: {
    type: String,
    enum: ['novo_agendamento', 'cancelado', 'remarcado', 'lembrete_15min', 'horario_liberado'],
    required: true
  },
  // Chave única de deduplicação: agendamento + tipo + início do atendimento.
  dedupeKey: { type: String, required: true, unique: true },
  disponivelEm: { type: Date, required: true },
  status: {
    type: String,
    enum: ['pendente', 'entregue', 'confirmado', 'invalidado'],
    default: 'pendente'
  },
  entregueEm: { type: Date, default: null },
  confirmadoEm: { type: Date, default: null },
  payload: { type: mongoose.Schema.Types.Mixed, default: {} },
  // Tentativa de push PWA para o profissional (camada complementar ao polling).
  pushStatus: {
    type: String,
    enum: ['pendente', 'enviando', 'enviado', 'falhou', 'sem_assinatura'],
    default: 'pendente'
  },
  pushTentativas: { type: Number, default: 0 },
  pushEnviadoEm: { type: Date, default: null }
}, { timestamps: true });

eventoAgendaSchema.index({ profissionalId: 1, status: 1, disponivelEm: 1, _id: 1 });
eventoAgendaSchema.index({ tipo: 1, status: 1, disponivelEm: 1 });

module.exports = mongoose.model('EventoAgenda', eventoAgendaSchema);
