const mongoose = require('mongoose');

const assinaturaPushProfissionalSchema = new mongoose.Schema({
  profissionalId: { type: mongoose.Schema.Types.ObjectId, ref: 'Profissional', required: true, index: true },
  endpoint: { type: String, required: true, unique: true, maxlength: 2048 },
  keys: {
    p256dh: { type: String, required: true },
    auth: { type: String, required: true }
  },
  userAgent: { type: String, default: '', maxlength: 300 },
  ativo: { type: Boolean, default: true },
  ultimoUsoEm: { type: Date, default: null }
}, { timestamps: true });

module.exports = mongoose.model('AssinaturaPushProfissional', assinaturaPushProfissionalSchema);
