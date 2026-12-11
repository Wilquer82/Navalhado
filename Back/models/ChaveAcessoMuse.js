const mongoose = require('mongoose');

const ESCOPOS_MUSE = [
  'agenda:ler',
  'agenda:escrever',
  'bloqueios:escrever',
  'eventos:ler',
  'clientes:ler'
];

const chaveAcessoMuseSchema = new mongoose.Schema({
  profissionalId: { type: mongoose.Schema.Types.ObjectId, ref: 'Profissional', required: true, index: true },
  nome: { type: String, required: true, trim: true, maxlength: 80 },
  // Prefixo visível para identificar a chave sem expor o segredo.
  prefixo: { type: String, required: true, index: true },
  // SHA-256 (com pepper opcional de env) da chave completa. Nunca a chave em claro.
  hash: { type: String, required: true, unique: true },
  escopos: { type: [String], enum: ESCOPOS_MUSE, default: () => [...ESCOPOS_MUSE] },
  expiraEm: { type: Date, default: null },
  revogadaEm: { type: Date, default: null },
  ultimoUsoEm: { type: Date, default: null },
  ultimoUsoIp: { type: String, default: '' },
  criadaPor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true });

module.exports = mongoose.model('ChaveAcessoMuse', chaveAcessoMuseSchema);
module.exports.ESCOPOS_MUSE = ESCOPOS_MUSE;
