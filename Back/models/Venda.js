const mongoose = require('mongoose');

const itemVendaSchema = new mongoose.Schema({
  produtoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Produto', required: true },
  nome: { type: String, required: true },
  precoUnitario: { type: Number, required: true, min: 0 },
  quantidade: { type: Number, required: true, min: 1 },
  subtotal: { type: Number, required: true, min: 0 },
  estoqueBaixado: { type: Boolean, default: false }
}, { _id: false });

const FORMAS_PAGAMENTO = [
  'nao_informado', 'dinheiro', 'pix', 'cartao_credito', 'cartao_debito', 'transferencia', 'outro'
];

const vendaSchema = new mongoose.Schema({
  profissionalId: { type: mongoose.Schema.Types.ObjectId, ref: 'Profissional', required: true },
  // Comanda: venda amarrada ao atendimento (única por agendamento).
  agendamentoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Appointment', default: undefined },
  servico: {
    servicoId: { type: mongoose.Schema.Types.ObjectId, ref: 'Servico' },
    nome: { type: String, default: '' },
    valor: { type: Number, min: 0, default: 0 }
  },
  itens: { type: [itemVendaSchema], default: [] },
  subtotal: { type: Number, min: 0, default: 0 },
  desconto: { type: Number, min: 0, default: 0 },
  total: { type: Number, required: true, min: 0 },
  formaPagamento: { type: String, enum: FORMAS_PAGAMENTO, default: 'nao_informado' },
  comissaoValor: { type: Number, min: 0, default: undefined },
  comissaoPercentual: { type: Number, min: 0, max: 100, default: undefined },
  nomeCliente: { type: String, default: '' },
  telefoneCliente: { type: String, default: '' },
  observacoes: { type: String, default: '' },
  data: { type: Date, required: true },
  fechadaEm: { type: Date, default: null },
  status: { type: String, enum: ['aberta', 'concluida', 'cancelada'], default: 'concluida' }
}, { timestamps: true });

vendaSchema.index({ profissionalId: 1, data: 1 });
vendaSchema.index({ agendamentoId: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model('Venda', vendaSchema);
module.exports.FORMAS_PAGAMENTO = FORMAS_PAGAMENTO;
