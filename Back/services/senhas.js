const bcrypt = require('bcryptjs');

const SENHA_MINIMA = 8;

// Senha fraca semeada por versões antigas. Mantida SOMENTE para detectar o
// login legado e forçar a troca; nunca é usada para criar conta nova.
// Remover esta detecção depois que a senha do admin em produção for rotacionada.
const SENHA_LEGADA_CONHECIDA = '12' + '34';

function senhaValida(senha) {
  return typeof senha === 'string'
    && senha.length >= SENHA_MINIMA
    && senha !== SENHA_LEGADA_CONHECIDA;
}

function erroSenhaInvalida() {
  return `Senha deve ter pelo menos ${SENHA_MINIMA} caracteres e não pode ser a senha padrão antiga.`;
}

function ehSenhaLegada(senhaDigitada) {
  return senhaDigitada === SENHA_LEGADA_CONHECIDA;
}

async function gerarHashSenha(senha) {
  if (!senhaValida(senha)) throw new Error(erroSenhaInvalida());
  return bcrypt.hash(senha, 10);
}

module.exports = {
  SENHA_MINIMA,
  senhaValida,
  erroSenhaInvalida,
  ehSenhaLegada,
  gerarHashSenha
};
