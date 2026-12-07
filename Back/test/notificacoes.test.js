const test = require('node:test');
const assert = require('node:assert/strict');
const webpush = require('web-push');
const ConfiguracaoGeral = require('../models/ConfiguracaoGeral');
const { notificarSalaoNovoAgendamento } = require('../services/lembretes');

const subscription = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/salon-test',
  keys: { p256dh: 'public-key', auth: 'auth-key' }
};

function configurarVapid(t) {
  const keys = webpush.generateVAPIDKeys();
  const originalPublicKey = process.env.VAPID_PUBLIC_KEY;
  const originalPrivateKey = process.env.VAPID_PRIVATE_KEY;
  const originalSubject = process.env.VAPID_SUBJECT;
  process.env.VAPID_PUBLIC_KEY = keys.publicKey;
  process.env.VAPID_PRIVATE_KEY = keys.privateKey;
  process.env.VAPID_SUBJECT = 'mailto:test@example.com';
  t.after(() => {
    if (originalPublicKey === undefined) delete process.env.VAPID_PUBLIC_KEY;
    else process.env.VAPID_PUBLIC_KEY = originalPublicKey;
    if (originalPrivateKey === undefined) delete process.env.VAPID_PRIVATE_KEY;
    else process.env.VAPID_PRIVATE_KEY = originalPrivateKey;
    if (originalSubject === undefined) delete process.env.VAPID_SUBJECT;
    else process.env.VAPID_SUBJECT = originalSubject;
  });
}

function configurarConsulta(subscriptionValue) {
  ConfiguracaoGeral.findOne = () => ({
    select: async () => ({ assinaturaPushSalao: subscriptionValue })
  });
}

test('public booking notification sends a push to the salon subscription', async t => {
  configurarVapid(t);
  const originalFindOne = ConfiguracaoGeral.findOne;
  const originalSetVapidDetails = webpush.setVapidDetails;
  const originalSendNotification = webpush.sendNotification;
  let enviada;
  configurarConsulta(subscription);
  webpush.sendNotification = async (...args) => { enviada = args; };
  t.after(() => {
    ConfiguracaoGeral.findOne = originalFindOne;
    webpush.setVapidDetails = originalSetVapidDetails;
    webpush.sendNotification = originalSendNotification;
  });

  const status = await notificarSalaoNovoAgendamento(
    { _id: 'booking-1', nomeCliente: 'Cliente', data: new Date('2026-11-12T15:00:00Z'), horarioInicio: '12:00' },
    { nome: 'Profissional' },
    { nome: 'Corte' }
  );
  assert.equal(status, 'enviada');
  assert.equal(enviada[0], subscription);
  assert.equal(JSON.parse(enviada[1]).title, 'Novo agendamento');
  assert.match(JSON.parse(enviada[1]).body, /Cliente.*Corte.*Profissional/);
});

test('expired salon subscription is removed only if it is still the same subscription', async t => {
  configurarVapid(t);
  const originalFindOne = ConfiguracaoGeral.findOne;
  const originalUpdateOne = ConfiguracaoGeral.updateOne;
  const originalSetVapidDetails = webpush.setVapidDetails;
  const originalSendNotification = webpush.sendNotification;
  let cleanup;
  configurarConsulta(subscription);
  ConfiguracaoGeral.updateOne = async (...args) => { cleanup = args; };
  webpush.sendNotification = async () => {
    const error = new Error('Subscription expired');
    error.statusCode = 410;
    throw error;
  };
  t.after(() => {
    ConfiguracaoGeral.findOne = originalFindOne;
    ConfiguracaoGeral.updateOne = originalUpdateOne;
    webpush.setVapidDetails = originalSetVapidDetails;
    webpush.sendNotification = originalSendNotification;
  });

  const status = await notificarSalaoNovoAgendamento(
    { _id: 'booking-2', nomeCliente: 'Cliente', data: new Date('2026-11-12T15:00:00Z'), horarioInicio: '12:00' },
    { nome: 'Profissional' },
    { nome: 'Corte' }
  );
  assert.equal(status, 'assinatura_expirada');
  assert.deepEqual(cleanup[0], { 'assinaturaPushSalao.endpoint': subscription.endpoint });
});
