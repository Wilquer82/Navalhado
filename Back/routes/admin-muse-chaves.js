const express = require('express');
const ChaveAcessoMuse = require('../models/ChaveAcessoMuse');
const Profissional = require('../models/Profissional');
const { autenticar, exigirAdmin, asyncHandler } = require('../middlewares/auth');
const { sanitizarObjectId } = require('../services/validacoes');
const { criarChaveMuse, serializarChave } = require('../services/chavesMuse');
const { registrarAuditoria } = require('../services/auditoria');

const router = express.Router();
const respostaErro = (res, status, mensagem) => res.status(status).json({ erro: mensagem });

router.use(autenticar, exigirAdmin);

// Gera chave para um profissional. A chave completa aparece SÓ nesta resposta:
// entregar ao profissional para guardar no cofre do Muse dele, nunca em chat.
router.post('/', asyncHandler(async (req, res) => {
  const profissionalId = sanitizarObjectId(req.body?.profissionalId);
  if (!profissionalId) return respostaErro(res, 400, 'profissionalId inválido.');
  const profissional = await Profissional.findOne({ _id: profissionalId, ativo: true });
  if (!profissional) return respostaErro(res, 404, 'Profissional não encontrado.');
  let resultado;
  try {
    resultado = await criarChaveMuse({
      profissionalId,
      nome: req.body?.nome || `Muse de ${profissional.nome}`,
      escopos: req.body?.escopos,
      validadeDias: req.body?.validadeDias,
      criadaPor: req.auth.userId || null
    });
  } catch (error) {
    if (error.status === 400) return respostaErro(res, 400, error.message);
    throw error;
  }
  await registrarAuditoria({
    origem: 'admin',
    acao: 'chave_muse_criada',
    profissionalId,
    chaveId: resultado.chave._id,
    usuarioId: req.auth.userId || null,
    detalhes: { prefixo: resultado.chave.prefixo, escopos: resultado.chave.escopos },
    ip: req.ip || ''
  });
  res.status(201).json({
    ...serializarChave(resultado.chave),
    chaveCompleta: resultado.chaveCompleta,
    aviso: 'Guarde esta chave agora: ela não será mostrada novamente. Cole no cofre do Muse do profissional, nunca em chat/WhatsApp.'
  });
}));

router.get('/', asyncHandler(async (req, res) => {
  const query = {};
  if (req.query.profissionalId) {
    const profissionalId = sanitizarObjectId(req.query.profissionalId);
    if (!profissionalId) return respostaErro(res, 400, 'profissionalId inválido.');
    query.profissionalId = profissionalId;
  }
  const chaves = await ChaveAcessoMuse.find(query).sort({ createdAt: -1 });
  // Listagem nunca expõe hash nem chave completa, só o prefixo.
  res.json(chaves.map(serializarChave));
}));

// DELETE revoga a chave (efeito imediato), sem apagar o histórico.
router.delete('/:id', asyncHandler(async (req, res) => {
  const id = sanitizarObjectId(req.params.id);
  if (!id) return respostaErro(res, 400, 'ID inválido.');
  const chave = await ChaveAcessoMuse.findOne({ _id: id });
  if (!chave) return respostaErro(res, 404, 'Chave não encontrada.');
  if (!chave.revogadaEm) {
    chave.revogadaEm = new Date();
    await chave.save();
  }
  await registrarAuditoria({
    origem: 'admin',
    acao: 'chave_muse_revogada',
    profissionalId: chave.profissionalId,
    chaveId: chave._id,
    usuarioId: req.auth.userId || null,
    detalhes: { prefixo: chave.prefixo },
    ip: req.ip || ''
  });
  res.json({ mensagem: 'Chave revogada.', chave: serializarChave(chave) });
}));

module.exports = router;
