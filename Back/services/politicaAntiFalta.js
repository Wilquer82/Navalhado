const { diaSemana, horarioValido, minutos } = require('./validacoes');

// Política anti-falta: padrão conservador DESLIGADO. Ao ligar, o sinal Pix
// é seletivo (horário de pico e/ou cliente com falta anterior) — nunca
// obrigatório para todo cliente novo.
const POLITICA_PADRAO = {
  ativa: false,
  antecedenciaCancelamentoHoras: 4,
  sinalPercentual: 50,
  sinalValorFixo: 0,
  descontoSinalPercentual: 10,
  textoReembolso:
    'Cancelando dentro do prazo de antecedência, o sinal é devolvido ou vira crédito para remarcar. Fora do prazo, o sinal pode ser retido pelo horário reservado.',
  sinalSeletivo: {
    horarioPico: false,
    clienteComFaltaAnterior: true,
    diasSemanaPico: [5, 6],
    horaPicoInicio: '17:00',
    horaPicoFim: '20:00'
  }
};

const numeroLimitado = (valor, padrao, min, max) => {
  const n = Number(valor);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : padrao;
};

function normalizarPolitica(bruta) {
  const p = bruta && typeof bruta === 'object'
    ? (typeof bruta.toObject === 'function' ? bruta.toObject() : bruta)
    : {};
  const seletivo = p.sinalSeletivo && typeof p.sinalSeletivo === 'object'
    ? (typeof p.sinalSeletivo.toObject === 'function' ? p.sinalSeletivo.toObject() : p.sinalSeletivo)
    : {};
  const dias = Array.isArray(seletivo.diasSemanaPico)
    ? [...new Set(seletivo.diasSemanaPico.map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))]
    : POLITICA_PADRAO.sinalSeletivo.diasSemanaPico;
  return {
    ativa: p.ativa === true,
    antecedenciaCancelamentoHoras: numeroLimitado(
      p.antecedenciaCancelamentoHoras, POLITICA_PADRAO.antecedenciaCancelamentoHoras, 0, 168),
    sinalPercentual: numeroLimitado(p.sinalPercentual, POLITICA_PADRAO.sinalPercentual, 0, 100),
    sinalValorFixo: numeroLimitado(p.sinalValorFixo, 0, 0, 100000),
    descontoSinalPercentual: numeroLimitado(
      p.descontoSinalPercentual, POLITICA_PADRAO.descontoSinalPercentual, 0, 100),
    textoReembolso: typeof p.textoReembolso === 'string' && p.textoReembolso.trim()
      ? p.textoReembolso.trim().slice(0, 500)
      : POLITICA_PADRAO.textoReembolso,
    sinalSeletivo: {
      horarioPico: seletivo.horarioPico === true,
      clienteComFaltaAnterior: seletivo.clienteComFaltaAnterior !== false,
      diasSemanaPico: dias,
      horaPicoInicio: horarioValido(seletivo.horaPicoInicio || '')
        ? seletivo.horaPicoInicio : POLITICA_PADRAO.sinalSeletivo.horaPicoInicio,
      horaPicoFim: horarioValido(seletivo.horaPicoFim || '')
        ? seletivo.horaPicoFim : POLITICA_PADRAO.sinalSeletivo.horaPicoFim
    }
  };
}

function ehHorarioPico(politica, data, horarioInicio) {
  const seletivo = politica.sinalSeletivo;
  if (!seletivo.horarioPico) return false;
  if (!seletivo.diasSemanaPico.includes(diaSemana(data))) return false;
  const inicio = minutos(horarioInicio);
  return inicio >= minutos(seletivo.horaPicoInicio) && inicio < minutos(seletivo.horaPicoFim);
}

// Avalia se o sinal é obrigatório para este agendamento.
function avaliarSinal({ politica, data, horarioInicio, faltasAnteriores = 0 }) {
  const motivos = [];
  if (politica.ativa) {
    if (ehHorarioPico(politica, data, horarioInicio)) motivos.push('horario_pico');
    if (politica.sinalSeletivo.clienteComFaltaAnterior && faltasAnteriores > 0) {
      motivos.push('falta_anterior');
    }
  }
  return { obrigatorio: motivos.length > 0, motivos };
}

// Valores do sinal a partir do preço do serviço (centavos, sem erro de float).
function valoresSinal({ politica, preco, obrigatorio }) {
  const originalCentavos = Math.round(Number(preco || 0) * 100);
  const descontoCentavos = Math.round(originalCentavos * politica.descontoSinalPercentual / 100);
  let sinalCentavos = politica.sinalValorFixo > 0
    ? Math.round(politica.sinalValorFixo * 100)
    : Math.round(originalCentavos * politica.sinalPercentual / 100);
  sinalCentavos = Math.min(sinalCentavos, Math.max(0, originalCentavos - descontoCentavos));
  return {
    valorOriginal: originalCentavos / 100,
    valorSinal: sinalCentavos / 100,
    desconto: descontoCentavos / 100,
    valorFinal: (originalCentavos - descontoCentavos) / 100,
    valorRestante: (originalCentavos - descontoCentavos - sinalCentavos) / 100,
    sinalObrigatorio: Boolean(obrigatorio)
  };
}

// Cliente pode cancelar sozinho até X horas antes (política ativa).
// Com a política desligada, pode cancelar até o horário começar.
function avaliarCancelamentoCliente({ politica, inicioEm, agora = new Date() }) {
  const inicio = new Date(inicioEm);
  if (Number.isNaN(inicio.getTime())) return { permitido: false, motivo: 'horario_invalido' };
  if (inicio <= agora) return { permitido: false, motivo: 'ja_comecou' };
  if (!politica.ativa) return { permitido: true, motivo: null };
  const limite = new Date(
    inicio.getTime() - politica.antecedenciaCancelamentoHoras * 60 * 60 * 1000);
  if (agora > limite) {
    return {
      permitido: false,
      motivo: 'fora_do_prazo',
      antecedenciaCancelamentoHoras: politica.antecedenciaCancelamentoHoras,
      textoReembolso: politica.textoReembolso
    };
  }
  return { permitido: true, motivo: null, textoReembolso: politica.textoReembolso };
}

function politicaPublica(politica) {
  return {
    ativa: politica.ativa,
    antecedenciaCancelamentoHoras: politica.antecedenciaCancelamentoHoras,
    sinalPercentual: politica.sinalPercentual,
    sinalValorFixo: politica.sinalValorFixo,
    descontoSinalPercentual: politica.descontoSinalPercentual,
    textoReembolso: politica.textoReembolso,
    sinalSeletivo: {
      horarioPico: politica.sinalSeletivo.horarioPico,
      clienteComFaltaAnterior: politica.sinalSeletivo.clienteComFaltaAnterior,
      diasSemanaPico: politica.sinalSeletivo.diasSemanaPico,
      horaPicoInicio: politica.sinalSeletivo.horaPicoInicio,
      horaPicoFim: politica.sinalSeletivo.horaPicoFim
    }
  };
}

module.exports = {
  POLITICA_PADRAO,
  normalizarPolitica,
  ehHorarioPico,
  avaliarSinal,
  valoresSinal,
  avaliarCancelamentoCliente,
  politicaPublica
};
