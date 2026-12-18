const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../middlewares/auth');

// Identidade leve do cliente final do conector Muse (sem conta/senha):
// token assinado emitido na criação do agendamento, vinculado àquele
// agendamento e ao telefone normalizado. Serve para "meus agendamentos",
// remarcar e cancelar os próprios horários. Não confirma agendamento
// (confirmação continua ação autenticada do profissional/admin) e não
// dá acesso a dado de outro cliente: as rotas conferem agendamentoId
// e telefoneNormalizado do token contra o banco.
// Limitação conhecida da v1: quem agenda com o telefone de outra pessoa
// recebe token daquele agendamento. Conta/OAuth do cliente final é a
// etapa seguinte (submissão à Meta), documentada em docs/conector-muse-navalhado.md.
const TIPO = 'cliente-navalhado';
const VALIDADE = '180d';

function emitirTokenCliente(agendamento) {
  return jwt.sign(
    {
      tipo: TIPO,
      agendamentoId: String(agendamento._id),
      telefoneNormalizado: agendamento.telefoneNormalizado || ''
    },
    JWT_SECRET,
    { expiresIn: VALIDADE }
  );
}

function verificarTokenCliente(token) {
  if (!token || typeof token !== 'string') return null;
  try {
    const dados = jwt.verify(token, JWT_SECRET);
    if (dados.tipo !== TIPO || !dados.agendamentoId) return null;
    return dados;
  } catch {
    return null;
  }
}

module.exports = { emitirTokenCliente, verificarTokenCliente };
