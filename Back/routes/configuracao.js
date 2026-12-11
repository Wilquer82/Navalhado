const express = require('express');
const { autenticar, exigirAdmin, asyncHandler } = require('../middlewares/auth');
const { obterConfiguracao } = require('../services/agenda');
const { normalizarPolitica, politicaPublica } = require('../services/politicaAntiFalta');
const { registrarAuditoria } = require('../services/auditoria');

const router = express.Router();

// Política anti-falta exibida ao cliente antes de confirmar o agendamento.
router.get('/publica', asyncHandler(async (req, res) => {
  const config = await obterConfiguracao();
  res.json({ politicaAntiFalta: politicaPublica(normalizarPolitica(config.politicaAntiFalta)) });
}));

// Configuração completa (admin): política anti-falta + intervalo entre atendimentos.
router.get('/', autenticar, exigirAdmin, asyncHandler(async (req, res) => {
  const config = await obterConfiguracao();
  res.json({
    duracaoIntervaloEntre: config.duracaoIntervaloEntre,
    politicaAntiFalta: politicaPublica(normalizarPolitica(config.politicaAntiFalta))
  });
}));

router.put('/', autenticar, exigirAdmin, asyncHandler(async (req, res) => {
  const config = await obterConfiguracao();
  const body = req.body || {};
  if (body.duracaoIntervaloEntre !== undefined) {
    const intervalo = Number(body.duracaoIntervaloEntre);
    if (!Number.isFinite(intervalo) || intervalo < 0 || intervalo > 120) {
      return res.status(400).json({ erro: 'Intervalo entre atendimentos inválido (0-120 min).' });
    }
    config.duracaoIntervaloEntre = Math.floor(intervalo);
  }
  if (body.politicaAntiFalta !== undefined) {
    if (!body.politicaAntiFalta || typeof body.politicaAntiFalta !== 'object') {
      return res.status(400).json({ erro: 'politicaAntiFalta deve ser um objeto.' });
    }
    // Mescla com a atual para permitir ajuste parcial sem zerar o resto.
    const atual = normalizarPolitica(config.politicaAntiFalta);
    const entrada = body.politicaAntiFalta;
    config.politicaAntiFalta = normalizarPolitica({
      ...atual,
      ...entrada,
      sinalSeletivo: { ...atual.sinalSeletivo, ...(entrada.sinalSeletivo || {}) }
    });
  }
  await config.save();
  await registrarAuditoria({
    origem: 'admin', acao: 'configuracao_atualizada',
    usuarioId: req.auth.userId || null,
    detalhes: { politicaAntiFaltaAtiva: normalizarPolitica(config.politicaAntiFalta).ativa },
    ip: req.ip || ''
  });
  res.json({
    duracaoIntervaloEntre: config.duracaoIntervaloEntre,
    politicaAntiFalta: politicaPublica(normalizarPolitica(config.politicaAntiFalta))
  });
}));

module.exports = router;
