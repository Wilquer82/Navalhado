const webpush = require('web-push');
const AssinaturaPushProfissional = require('../models/AssinaturaPushProfissional');

function configuracaoVapid() {
  const { VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY } = process.env;
  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return null;
  return {
    publicKey: VAPID_PUBLIC_KEY,
    privateKey: VAPID_PRIVATE_KEY,
    subject: process.env.VAPID_SUBJECT || 'mailto:contato@navalhado.com'
  };
}

const TITULOS = {
  novo_agendamento: 'Novo agendamento',
  cancelado: 'Agendamento cancelado',
  remarcado: 'Agendamento remarcado',
  lembrete_15min: 'Atendimento em 15 minutos'
};

function textoEvento(evento) {
  const p = evento.payload || {};
  const partes = [p.nomeCliente, p.servicoNome, p.data && p.horarioInicio ? `${p.data} às ${p.horarioInicio}` : p.horarioInicio]
    .filter(Boolean);
  return partes.join(' — ') || 'Veja sua agenda no Navalhado.';
}

// Tenta push para todos os aparelhos do profissional. Best-effort:
// o evento continua na caixa (polling do Muse) mesmo se o push falhar.
// Retorna 'enviado' | 'sem_assinatura' | 'falhou' | 'sem_vapid'.
async function tentarPushEvento(evento, { modelo = AssinaturaPushProfissional, enviar } = {}) {
  const config = configuracaoVapid();
  if (!config && !enviar) return 'sem_vapid';

  let assinaturas;
  try {
    assinaturas = await modelo.find({ profissionalId: evento.profissionalId, ativo: true });
  } catch (error) {
    console.error(`Falha ao buscar assinaturas push do profissional: ${error.message}`);
    return 'falhou';
  }
  if (!assinaturas?.length) return 'sem_assinatura';

  const enviarPush = enviar || (async (assinatura, corpo) => {
    webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
    return webpush.sendNotification(
      { endpoint: assinatura.endpoint, keys: assinatura.keys },
      corpo,
      { TTL: 3600 }
    );
  });

  const corpo = JSON.stringify({
    title: TITULOS[evento.tipo] || 'Navalhado',
    body: textoEvento(evento),
    url: '/painel'
  });

  let algumEnviado = false;
  for (const assinatura of assinaturas) {
    try {
      await enviarPush(assinatura, corpo);
      algumEnviado = true;
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 410) {
        try {
          await modelo.updateOne({ _id: assinatura._id }, { $set: { ativo: false } });
        } catch { /* best-effort */ }
      } else {
        console.error(`Falha no push ao profissional: ${error.message}`);
      }
    }
  }
  return algumEnviado ? 'enviado' : 'falhou';
}

module.exports = { tentarPushEvento, configuracaoVapid, textoEvento };
