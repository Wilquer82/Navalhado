const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const Profissional = require('../models/Profissional');
const User = require('../models/User');
const { autenticar, asyncHandler, JWT_SECRET } = require('../middlewares/auth');
const { criarRateLimit } = require('../middlewares/rateLimit');
const { senhaValida, erroSenhaInvalida, ehSenhaLegada, gerarHashSenha } = require('../services/senhas');
const { registrarAuditoria } = require('../services/auditoria');
const { adminDemonstracaoPermitido, AVISO_MODO_DEMONSTRACAO } = require('../services/modoDemonstracao');

const router = express.Router();

const respostaErro = (res, status, mensagem) => res.status(status).json({ erro: mensagem });

const limiteLogin = criarRateLimit({
  janelaMs: 15 * 60 * 1000,
  max: 20,
  mensagem: 'Muitas tentativas de login. Aguarde alguns minutos e tente novamente.'
});

function emitirToken(payload, precisaAlterarSenha) {
  return jwt.sign(
    { ...payload, ...(precisaAlterarSenha ? { precisaAlterarSenha: true } : {}) },
    JWT_SECRET,
    { expiresIn: '8h' }
  );
}

router.post('/login', limiteLogin, asyncHandler(async (req, res) => {
  const identificador = String(req.body?.email || req.body?.usuario || '').trim().toLowerCase();
  const senha = String(req.body?.senha || '');

  if (!identificador || !senha) {
    return respostaErro(res, 400, 'Informe e-mail e senha.');
  }

  const admin = await User.findOne({
    $or: [{ email: identificador }, { usuario: identificador }]
  });
  const hashAdmin = admin?.senhaHash || admin?.senha;
  if (admin && hashAdmin && await bcrypt.compare(senha, hashAdmin)) {
    const precisaAlterarOriginal = Boolean(admin.precisaAlterarSenha) || ehSenhaLegada(senha);
    // Modo demonstração (flag de ambiente, desligada por padrão): só o admin
    // de teste entra com a senha genérica sem trocar agora. Ver
    // services/modoDemonstracao.js — desligar antes de dados reais.
    const demonstracao = precisaAlterarOriginal
      && adminDemonstracaoPermitido(admin.email || identificador);
    const precisaAlterar = precisaAlterarOriginal && !demonstracao;
    const token = emitirToken(
      { role: 'admin', userId: String(admin._id), ...(demonstracao ? { demo: true } : {}) },
      precisaAlterar
    );
    return res.json({
      token,
      role: 'admin',
      precisaAlterarSenha: precisaAlterar,
      ...(demonstracao ? { modoDemonstracao: true, aviso: AVISO_MODO_DEMONSTRACAO } : {}),
      ...(precisaAlterar ? { mensagem: 'Altere sua senha para continuar.' } : {}),
      profissional: { id: null, nome: 'Administrador' }
    });
  }

  const profissional = await Profissional.findOne({
    'usuario.email': identificador,
    ativo: true
  });
  if (!profissional?.usuario?.senhaHash) {
    return respostaErro(res, 401, 'E-mail ou senha inválidos.');
  }
  if (!await bcrypt.compare(senha, profissional.usuario.senhaHash)) {
    return respostaErro(res, 401, 'E-mail ou senha inválidos.');
  }

  const precisaAlterar = Boolean(profissional.usuario.precisaAlterarSenha) || ehSenhaLegada(senha);
  const token = emitirToken(
    { role: 'profissional', profissionalId: String(profissional._id) },
    precisaAlterar
  );
  return res.json({
    token,
    role: 'profissional',
    precisaAlterarSenha: precisaAlterar,
    ...(precisaAlterar ? { mensagem: 'Altere sua senha para continuar.' } : {}),
    profissional: { id: profissional._id, nome: profissional.nome }
  });
}));

router.get('/eu', autenticar, asyncHandler(async (req, res) => {
  if (req.auth.role === 'admin') {
    return res.json({
      role: 'admin',
      precisaAlterarSenha: Boolean(req.auth.precisaAlterarSenha),
      ...(req.auth.demo ? { modoDemonstracao: true, aviso: AVISO_MODO_DEMONSTRACAO } : {}),
      profissional: { id: null, nome: 'Administrador' }
    });
  }
  const profissional = await Profissional.findById(req.auth.profissionalId)
    .select('nome usuario.email usuario.precisaAlterarSenha');
  if (!profissional) return respostaErro(res, 404, 'Profissional não encontrado.');
  return res.json({
    role: 'profissional',
    precisaAlterarSenha: Boolean(req.auth.precisaAlterarSenha),
    profissional: { id: profissional._id, nome: profissional.nome }
  });
}));

// Troca de senha: exige login (token, inclusive o restrito de primeiro acesso)
// + senha atual. Grava somente hash bcrypt, mínimo de 8 caracteres.
router.post('/alterar-senha', autenticar, asyncHandler(async (req, res) => {
  const senhaAtual = String(req.body?.senhaAtual || '');
  const novaSenha = String(req.body?.novaSenha || '');
  if (!senhaAtual || !novaSenha) {
    return respostaErro(res, 400, 'Informe a senha atual e a nova senha.');
  }
  if (!senhaValida(novaSenha)) {
    return respostaErro(res, 400, erroSenhaInvalida());
  }
  if (novaSenha === senhaAtual) {
    return respostaErro(res, 400, 'A nova senha deve ser diferente da atual.');
  }

  if (req.auth.role === 'admin') {
    const admin = await User.findById(req.auth.userId);
    if (!admin) return respostaErro(res, 404, 'Usuário não encontrado.');
    const hashAtual = admin.senhaHash || admin.senha;
    if (!hashAtual || !await bcrypt.compare(senhaAtual, hashAtual)) {
      return respostaErro(res, 401, 'Senha atual incorreta.');
    }
    const hash = await gerarHashSenha(novaSenha);
    admin.senha = hash;
    admin.senhaHash = hash;
    admin.precisaAlterarSenha = false;
    admin.tokenRecuperacao = undefined;
    admin.expiraTokenRecuperacao = undefined;
    await admin.save();
    await registrarAuditoria({
      origem: 'painel', acao: 'senha_alterada', usuarioId: admin._id, ip: req.ip || ''
    });
    return res.json({ mensagem: 'Senha alterada com sucesso. Faça login novamente.' });
  }

  if (req.auth.role === 'profissional' && req.auth.profissionalId) {
    const profissional = await Profissional.findById(req.auth.profissionalId);
    if (!profissional?.usuario?.senhaHash) {
      return respostaErro(res, 404, 'Usuário não encontrado.');
    }
    if (!await bcrypt.compare(senhaAtual, profissional.usuario.senhaHash)) {
      return respostaErro(res, 401, 'Senha atual incorreta.');
    }
    profissional.usuario.senhaHash = await gerarHashSenha(novaSenha);
    profissional.usuario.precisaAlterarSenha = false;
    await profissional.save();
    await registrarAuditoria({
      origem: 'painel',
      acao: 'senha_alterada',
      profissionalId: profissional._id,
      ip: req.ip || ''
    });
    return res.json({ mensagem: 'Senha alterada com sucesso. Faça login novamente.' });
  }

  return respostaErro(res, 403, 'Acesso negado.');
}));

// Recuperação por e-mail removida (era insegura e dependia de SMTP/nodemailer
// não configurados). Quem esquece a senha pede ao admin para redefinir o acesso
// do profissional no painel; o admin redefine a própria via script no servidor.
// Ver docs/integracao-muse.md.
const recuperacaoDesativada = (req, res) => res.status(410).json({
  erro: 'Recuperação de senha por e-mail desativada. Peça ao administrador para redefinir seu acesso.'
});
router.post('/recuperar-senha', recuperacaoDesativada);
router.post('/recuperar-senha/confirmar', recuperacaoDesativada);

module.exports = router;
