const mongoose = require('mongoose');

const idempotenciaMuseSchema = new mongoose.Schema({
  chaveId: { type: mongoose.Schema.Types.ObjectId, ref: 'ChaveAcessoMuse', required: true },
  idempotencyKey: { type: String, required: true, maxlength: 200 },
  metodo: { type: String, required: true },
  caminho: { type: String, required: true, maxlength: 300 },
  hashCorpo: { type: String, required: true },
  estado: { type: String, enum: ['processando', 'concluido'], default: 'processando' },
  statusResposta: { type: Number, default: null },
  corpoResposta: { type: mongoose.Schema.Types.Mixed, default: null },
  // Limpeza automática de registros antigos (30 dias).
  expiraEm: { type: Date, default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) }
}, { timestamps: true });

idempotenciaMuseSchema.index({ chaveId: 1, idempotencyKey: 1 }, { unique: true });
idempotenciaMuseSchema.index({ expiraEm: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('IdempotenciaMuse', idempotenciaMuseSchema);
