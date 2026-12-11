const mongoose = require('mongoose');

const configuracaoGeralSchema = new mongoose.Schema({
  horarioFuncionamento: {
    type: Map,
    of: {
      inicio: { type: String },
      fim: { type: String }
    },
    default: {}
  },
  duracaoIntervaloEntre: { type: Number, default: 15, min: 0 },
  // Política anti-falta configurável pelo admin. Padrão conservador:
  // desligada; ao ligar, sinal só seletivo (pico e/ou falta anterior),
  // nunca para todo cliente novo.
  politicaAntiFalta: {
    ativa: { type: Boolean, default: false },
    antecedenciaCancelamentoHoras: { type: Number, default: 4, min: 0, max: 168 },
    sinalPercentual: { type: Number, default: 50, min: 0, max: 100 },
    sinalValorFixo: { type: Number, default: 0, min: 0 },
    descontoSinalPercentual: { type: Number, default: 10, min: 0, max: 100 },
    textoReembolso: {
      type: String,
      default: 'Cancelando dentro do prazo de antecedência, o sinal é devolvido ou vira crédito para remarcar. Fora do prazo, o sinal pode ser retido pelo horário reservado.',
      maxlength: 500
    },
    sinalSeletivo: {
      horarioPico: { type: Boolean, default: false },
      clienteComFaltaAnterior: { type: Boolean, default: true },
      diasSemanaPico: { type: [Number], default: [5, 6] },
      horaPicoInicio: { type: String, default: '17:00' },
      horaPicoFim: { type: String, default: '20:00' }
    }
  }
});

module.exports = mongoose.model('ConfiguracaoGeral', configuracaoGeralSchema);
