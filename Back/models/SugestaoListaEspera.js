const mongoose = require('mongoose');

// Sugestão de chamar alguém da lista de espera quando um horário abre.
// Nunca envia nada sozinha: o profissional aprova (acionar) ou descarta.
const sugestaoListaEsperaSchema = new mongoose.Schema({
  profissionalId: { type: mongoose.Schema.Types.ObjectId, ref: 'Profissional', required: true },
  listaEsperaId: { type: mongoose.Schema.Types.ObjectId, ref: 'ListaEspera', required: true },
  agendamentoOrigemId: { type: mongoose.Schema.Types.ObjectId, ref: 'Appointment' },
  servicoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Servico' },
  servicoNome: { type: String, default: '' },
  data: { type: String, required: true }, // YYYY-MM-DD do horário liberado
  horarioInicio: { type: String, required: true },
  horarioFim: { type: String, default: '' },
  nomeCliente: { type: String, required: true },
  telefoneCliente: { type: String, required: true },
  whatsappLink: { type: String, default: null },
  motivo: { type: String, enum: ['cancelamento', 'remarcacao'], default: 'cancelamento' },
  status: { type: String, enum: ['pendente', 'acionada', 'descartada'], default: 'pendente' },
  dedupeKey: { type: String, required: true, unique: true },
  acionadaEm: { type: Date, default: null },
  descartadaEm: { type: Date, default: null }
}, { timestamps: true });

sugestaoListaEsperaSchema.index({ profissionalId: 1, status: 1, createdAt: -1 });

module.exports = mongoose.model('SugestaoListaEspera', sugestaoListaEsperaSchema);
