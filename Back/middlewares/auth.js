const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { modoDemonstracaoAtivo } = require('../services/modoDemonstracao');

// Sem fallback hardcoded: fora de development, JWT_SECRET é obrigatório.
// Em development sem env, gera segredo efêmero por processo (sessões caem ao reiniciar).
function obterJwtSecret() {
  const segredo = process.env.JWT_SECRET;
  if (segredo) {
    if (process.env.NODE_ENV === 'production' && segredo.length < 16) {
      console.warn('⚠️ JWT_SECRET curto para produção; rotacione para um valor longo e aleatório.');
    }
    return segredo;
  }
  if (process.env.NODE_ENV === 'development') {
    console.warn('⚠️ JWT_SECRET não definido: usando segredo efêmero de desenvolvimento.');
    return crypto.randomBytes(32).toString('hex');
  }
  throw new Error(
    'JWT_SECRET não configurado. Defina a variável de ambiente JWT_SECRET (valor longo e aleatório) antes de subir a API.'
  );
}

const JWT_SECRET = obterJwtSecret();

const respostaErro = (res, status, mensagem, extra) =>
  res.status(status).json({ erro: mensagem, ...(extra || {}) });

// Rotas liberadas para token restrito de quem precisa trocar a senha.
const ROTAS_TROCA_SENHA = [
  { metodo: 'POST', caminho: '/api/auth/alterar-senha' },
  { metodo: 'GET', caminho: '/api/auth/eu' }
];

function rotaLiberadaParaTrocaSenha(req) {
  const caminho = `${req.baseUrl || ''}${req.path || ''}`;
  return ROTAS_TROCA_SENHA.some(rota => rota.metodo === req.method && rota.caminho === caminho);
}

const autenticar = (req, res, next) => {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) return respostaErro(res, 401, 'Login obrigatório.');
  try {
    req.auth = jwt.verify(token, JWT_SECRET);
  } catch {
    return respostaErro(res, 401, 'Token inválido ou expirado.');
  }
  // Token de demonstração só vale enquanto a flag estiver ligada no ambiente.
  if (req.auth.demo && !modoDemonstracaoAtivo()) {
    return respostaErro(
      res,
      403,
      'Modo demonstração desligado. Faça login novamente e altere sua senha para continuar.',
      { precisaAlterarSenha: true, modoDemonstracao: false }
    );
  }
  if (req.auth.precisaAlterarSenha && !rotaLiberadaParaTrocaSenha(req)) {
    return respostaErro(
      res,
      403,
      'Altere sua senha para continuar.',
      { precisaAlterarSenha: true }
    );
  }
  return next();
};

const autenticarOpcional = (req, res, next) => {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (token) {
    try { req.auth = jwt.verify(token, JWT_SECRET); } catch { delete req.auth; }
  }
  next();
};

const exigirAdmin = (req, res, next) => {
  if (!req.auth) return respostaErro(res, 401, 'Login obrigatório.');
  if (req.auth.role !== 'admin') {
    return respostaErro(res, 403, 'Apenas administradores podem fazer isso.');
  }
  next();
};

const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

module.exports = { autenticar, autenticarOpcional, exigirAdmin, asyncHandler, JWT_SECRET, obterJwtSecret };
