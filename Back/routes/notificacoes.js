const express = require('express');
const ConfiguracaoGeral = require('../models/ConfiguracaoGeral');
const { autenticar, exigirAdmin, asyncHandler } = require('../middlewares/auth');
const { validarAssinaturaPush } = require('../services/validacoes');

const router = express.Router();
const respostaErro = (res, status, mensagem) => res.status(status).json({ erro: mensagem });

router.get('/salao/status', autenticar, exigirAdmin, asyncHandler(async (_req, res) => {
  const config = await ConfiguracaoGeral.findOne().select('assinaturaPushSalao');
  res.json({ ativada: Boolean(config?.assinaturaPushSalao) });
}));

router.put('/salao/inscricao', autenticar, exigirAdmin, asyncHandler(async (req, res) => {
  const assinatura = req.body?.assinatura;
  if (!validarAssinaturaPush(assinatura)) return respostaErro(res, 400, 'Assinatura de notificações inválida.');
  await ConfiguracaoGeral.findOneAndUpdate(
    {},
    { $set: { assinaturaPushSalao: assinatura } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  res.json({ mensagem: 'Notificações do salão ativadas.' });
}));

router.delete('/salao/inscricao', autenticar, exigirAdmin, asyncHandler(async (req, res) => {
  await ConfiguracaoGeral.updateOne({}, { $unset: { assinaturaPushSalao: '' } });
  res.json({ mensagem: 'Notificações do salão desativadas.' });
}));

module.exports = router;
