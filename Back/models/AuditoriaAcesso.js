const mongoose = require('mongoose');

const auditoriaAcessoSchema = new mongoose.Schema({
  origem: { type: String, enum: ['muse', 'painel', 'publico', 'admin', 'sistema'], required: true },
  acao: { type: String, required: true, trim: true, maxlength: 80 },
  profissionalId: { type: mongoose.Schema.Types.ObjectId, ref: 'Profissional', default: null },
  chaveId: { type: mongoose.Schema.Types.ObjectId, ref: 'ChaveAcessoMuse', default: null },
  usuarioId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  agendamentoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Appointment', default: null },
  detalhes: { type: mongoose.Schema.Types.Mixed, default: {} },
  ip: { type: String, default: '' }
}, { timestamps: true });

auditoriaAcessoSchema.index({ profissionalId: 1, createdAt: -1 });
auditoriaAcessoSchema.index({ agendamentoId: 1, createdAt: -1 });

module.exports = mongoose.model('AuditoriaAcesso', auditoriaAcessoSchema);
