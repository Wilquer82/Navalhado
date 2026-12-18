// Modo demonstração: permite ao admin de teste demonstrar o painel com a
// senha genérica, sem a troca obrigatória de senha bloquear a entrada.
//
// Segurança:
// - DESLIGADO por padrão. Só liga com NAVALHADO_MODO_DEMONSTRACAO=true
//   (ou 1/sim) no ambiente do servidor — nunca por requisição do cliente.
// - Vale SOMENTE para a conta admin. Profissional continua obrigado a
//   trocar a senha de primeiro acesso mesmo com a flag ligada.
// - Opcionalmente escopado a um único admin via NAVALHADO_DEMO_ADMIN_EMAIL.
// - O token emitido carrega demo:true e o middleware o rejeita assim que a
//   flag é desligada, sem esperar o token expirar.
// - OBRIGATÓRIO antes de dados reais do cliente (uso oficial): desligar a
//   flag, trocar a senha do admin e remover NAVALHADO_MODO_DEMONSTRACAO do
//   ambiente (inclusive do render.yaml). Ver docs/integracao-muse.md.

function modoDemonstracaoAtivo(env = process.env) {
  return ['true', '1', 'sim'].includes(
    String(env.NAVALHADO_MODO_DEMONSTRACAO || '').trim().toLowerCase()
  );
}

function adminDemonstracaoPermitido(email, env = process.env) {
  if (!modoDemonstracaoAtivo(env)) return false;
  const escopo = String(env.NAVALHADO_DEMO_ADMIN_EMAIL || '').trim().toLowerCase();
  if (!escopo) return true;
  return String(email || '').trim().toLowerCase() === escopo;
}

const AVISO_MODO_DEMONSTRACAO =
  'Modo demonstração ativo: troca de senha suspensa só para o admin de teste. ' +
  'Desligue NAVALHADO_MODO_DEMONSTRACAO e troque a senha antes de usar com dados reais do cliente.';

module.exports = { modoDemonstracaoAtivo, adminDemonstracaoPermitido, AVISO_MODO_DEMONSTRACAO };
