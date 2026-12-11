const AuditoriaAcesso = require('../models/AuditoriaAcesso');

// Auditoria é best-effort: falha ao auditar não desfaz a operação principal,
// mas fica registrada no log do servidor para investigação.
async function registrarAuditoria(dados, { modelo = AuditoriaAcesso } = {}) {
  try {
    const registro = new modelo(dados);
    await registro.save();
    return registro;
  } catch (error) {
    console.error(`Falha ao registrar auditoria (${dados?.acao || 'sem ação'}): ${error.message}`);
    return null;
  }
}

module.exports = { registrarAuditoria };
