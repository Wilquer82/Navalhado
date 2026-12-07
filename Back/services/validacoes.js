const mongoose = require('mongoose');

const TIME_ZONE = 'America/Sao_Paulo';
const diasSemana = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];

const dataValida = (data) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return false;
  const [ano, mes, dia] = data.split('-').map(Number);
  const valor = new Date(`${data}T12:00:00-03:00`);
  return valor.getFullYear() === ano && valor.getMonth() + 1 === mes && valor.getDate() === dia;
};

const minutos = (horario) => {
  const [hora, minuto] = horario.split(':').map(Number);
  return hora * 60 + minuto;
};

const horario = (total) => `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;

const dataBanco = (data) => new Date(`${data}T12:00:00-03:00`);

const intervaloData = (data) => ({
  $gte: new Date(`${data}T00:00:00-03:00`),
  $lt: new Date(new Date(`${data}T00:00:00-03:00`).getTime() + 24 * 60 * 60 * 1000)
});

const diaSemana = (data) => new Date(`${data}T12:00:00-03:00`).getDay();

const dataFormatada = (data) => new Intl.DateTimeFormat('pt-BR', { timeZone: TIME_ZONE }).format(data);

const horarioValido = (horario) => /^([01]\d|2[0-3]):[0-5]\d$/.test(horario);

const horariosSobrepostos = (inicioA, fimA, inicioB, fimB) => inicioA < fimB && fimA > inicioB;

const normalizarTelefone = (telefone) => String(telefone || '').replace(/\D/g, '');

const normalizarTelefoneBrasileiro = (telefone) => {
  let digitos = normalizarTelefone(telefone);
  if (digitos.startsWith('00')) digitos = digitos.slice(2);

  if (digitos.startsWith('55')) {
    const numeroNacional = digitos.slice(2);
    return [10, 11].includes(numeroNacional.length) ? `55${numeroNacional}` : null;
  }

  return [10, 11].includes(digitos.length) ? `55${digitos}` : null;
};

const validarNome = (nome) => String(nome || '').trim().length >= 3;

const validarPreco = (preco) => Number(preco) >= 0;

const validarDuracao = (duracao) => Number(duracao) >= 1;

const validarBioProfissional = (bio) => typeof bio === 'string' && bio.trim().length <= 120;

const validarFotoUrl = (foto) => {
  if (typeof foto !== 'string') return false;
  const valor = foto.trim();
  if (!valor) return true;
  if (valor.length > 2048) return false;
  try {
    const url = new URL(valor);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
};

const formatarDataAPI = (date) => {
  const d = date instanceof Date ? date : new Date(date);
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(d);
};

/** Aceita apenas string hexadecimal de 24 chars (ObjectId). Rejeita objetos ($ne, etc.). */
const objectIdValido = (valor) => {
  if (typeof valor !== 'string' && typeof valor !== 'number') return false;
  const id = String(valor).trim();
  return mongoose.Types.ObjectId.isValid(id) && String(new mongoose.Types.ObjectId(id)) === id;
};

/** Retorna o id como string segura ou null. */
const sanitizarObjectId = (valor) => (objectIdValido(valor) ? String(valor).trim() : null);

const validarAssinaturaPush = (assinatura) => {
  if (!assinatura?.endpoint || !assinatura.keys?.p256dh || !assinatura.keys?.auth) return false;
  try {
    const url = new URL(assinatura.endpoint);
    const hostPermitido = url.hostname === 'fcm.googleapis.com'
      || url.hostname === 'web.push.apple.com'
      || url.hostname === 'push.services.mozilla.com'
      || url.hostname.endsWith('.push.services.mozilla.com')
      || url.hostname.endsWith('.notify.windows.com');
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && hostPermitido;
  } catch {
    return false;
  }
};

/** Garante que o valor é primitivo escalar (nunca objeto de operadores Mongo). */
const escalarSeguro = (valor) => {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === 'object') return null;
  return valor;
};

module.exports = {
  TIME_ZONE,
  diasSemana,
  dataValida,
  minutos,
  horario,
  dataBanco,
  intervaloData,
  diaSemana,
  dataFormatada,
  horarioValido,
  horariosSobrepostos,
  normalizarTelefone,
  normalizarTelefoneBrasileiro,
  validarNome,
  validarPreco,
  validarDuracao,
  validarBioProfissional,
  validarFotoUrl,
  formatarDataAPI,
  objectIdValido,
  sanitizarObjectId,
  validarAssinaturaPush,
  escalarSeguro
};
