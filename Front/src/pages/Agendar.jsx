import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { baixarEventoICalendar, criarEventoCalendario } from '../utils/calendario';

const API = import.meta.env.VITE_API || 'https://navalhadoback-v81k.onrender.com/api';

function CartaoProfissional({ profissional, onSelecionar }) {
  const [fotoIndisponivel, setFotoIndisponivel] = useState(!profissional.foto);
  const bio = String(profissional.bio || '').trim().slice(0, 120);
  const iniciais = profissional.nome?.trim()?.[0]?.toLocaleUpperCase('pt-BR') || '?';

  return (
    <div className="card" onClick={onSelecionar} style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
      {fotoIndisponivel ? (
        <div
          aria-hidden="true"
          style={{
            width: 64,
            height: 64,
            flex: '0 0 64px',
            borderRadius: '50%',
            display: 'grid',
            placeItems: 'center',
            background: '#eee',
            color: '#555',
            fontSize: 24,
            fontWeight: 600
          }}
        >
          {iniciais}
        </div>
      ) : (
        <img
          src={profissional.foto}
          alt=""
          onError={() => setFotoIndisponivel(true)}
          style={{ width: 64, height: 64, flex: '0 0 64px', borderRadius: '50%', objectFit: 'cover' }}
        />
      )}
      <div style={{ minWidth: 0 }}>
        <h3>{profissional.nome}</h3>
        <p>{profissional.especialidade || profissional.descricao || 'Geral'}</p>
        {bio && <p style={{ marginTop: 4 }}>{bio}</p>}
      </div>
    </div>
  );
}

const dataLocalISO = data => {
  const ano = data.getFullYear();
  const mes = String(data.getMonth() + 1).padStart(2, '0');
  const dia = String(data.getDate()).padStart(2, '0');
  return `${ano}-${mes}-${dia}`;
};

const formatarMoeda = valor => Number(valor || 0).toLocaleString('pt-BR', {
  style: 'currency',
  currency: 'BRL'
});

const calcularDuracaoMinutos = (inicio, fim) => {
  const minutosDoHorario = horario => {
    const partes = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(horario || '');
    return partes ? Number(partes[1]) * 60 + Number(partes[2]) : null;
  };
  const inicioMinutos = minutosDoHorario(inicio);
  const fimMinutos = minutosDoHorario(fim);
  if (inicioMinutos === null || fimMinutos === null || inicioMinutos === fimMinutos) return null;
  return (fimMinutos - inicioMinutos + 1440) % 1440;
};

const telefoneWhatsAppProfissional = telefone => {
  const digitos = String(telefone || '').replace(/\D/g, '');
  const numero = digitos.length === 10 || digitos.length === 11
    ? `55${digitos}`
    : digitos;
  return /^55\d{10,11}$/.test(numero) ? numero : null;
};

const criarLinkWhatsAppProfissional = dados => {
  const numero = telefoneWhatsAppProfissional(dados.profissional?.telefone);
  if (!numero) return null;

  const data = dados.data
    ? new Date(`${dados.data}T00:00:00`).toLocaleDateString('pt-BR')
    : '';
  const observacoes = String(dados.observacoes || '').trim();
  const mensagem = [
    `Olá, ${dados.profissional?.nome || 'gostaria de falar sobre meu agendamento'}!`,
    'Solicitei um agendamento pelo site:',
    `Serviço: ${dados.servico?.nome || ''}`,
    `Data e horário: ${data} às ${dados.horario || ''}`,
    `Nome: ${dados.nomeCliente || ''}`,
    observacoes ? `Observação: ${observacoes}` : ''
  ].filter(Boolean).join('\n');

  return `https://wa.me/${numero}?text=${encodeURIComponent(mensagem)}`;
};

const calcularSinalPix = preco => {
  const original = Math.round(Number(preco || 0) * 100);
  const sinal = Math.round(original / 2);
  const desconto = Math.round(original / 10);
  return {
    original: original / 100,
    sinal: sinal / 100,
    desconto: desconto / 100,
    total: (original - desconto) / 100,
    restante: (original - desconto - sinal) / 100
  };
};

const chaveVapidParaBytes = chave => {
  const base64 = chave.replace(/-/g, '+').replace(/_/g, '/');
  const preenchida = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  return Uint8Array.from(window.atob(preenchida), caractere => caractere.charCodeAt(0));
};

async function obterChaveVapidPublica() {
  const doEnv = import.meta.env.VITE_VAPID_PUBLIC_KEY;
  if (doEnv) return doEnv;
  const res = await fetch(`${API}/push/vapid-public-key`);
  if (!res.ok) return null;
  const data = await res.json();
  return data.publicKey || null;
}

async function assinarNotificacoes() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return { assinatura: null, motivo: 'navegador' };
  }

  const chave = await obterChaveVapidPublica();
  if (!chave) return { assinatura: null, motivo: 'servidor' };

  let permissao = Notification.permission;
  if (permissao === 'default') permissao = await Notification.requestPermission();
  if (permissao !== 'granted') return { assinatura: null, motivo: 'permissao' };

  const registro = await navigator.serviceWorker.ready;
  const assinatura = await registro.pushManager.getSubscription()
    || await registro.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: chaveVapidParaBytes(chave)
    });
  return { assinatura: assinatura.toJSON(), motivo: null };
}

export default function Agendar() {
  const [step, setStep] = useState(1);
  const [dados, setDados] = useState({});
  const [profissionais, setProfissionais] = useState([]);
  const [servicos, setServicos] = useState([]);
  const [horarios, setHorarios] = useState([]);
  const [datas, setDatas] = useState([]);
  const [dataSel, setDataSel] = useState('');
  const [sucesso, setSucesso] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [carregandoProfissionais, setCarregandoProfissionais] = useState(true);
  const [carregandoServicos, setCarregandoServicos] = useState(false);
  const [carregandoHorarios, setCarregandoHorarios] = useState(false);
  const [erroHorarios, setErroHorarios] = useState('');
  const [erroAgendamento, setErroAgendamento] = useState('');
  const [querLembrete, setQuerLembrete] = useState(true);
  const [usarSinalPix, setUsarSinalPix] = useState(false);
  const [aceiteSinal, setAceiteSinal] = useState(false);
  const [aceiteJuridico, setAceiteJuridico] = useState(false);
  const [mensagemPix, setMensagemPix] = useState('');
  const [politicaAntiFalta, setPoliticaAntiFalta] = useState(null);
  const [avaliacaoSinal, setAvaliacaoSinal] = useState(null);
  const servicosRequestRef = useRef(null);

  useEffect(() => () => servicosRequestRef.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();

    fetch(`${API}/profissionais`)
      .then(r => {
        if (!r.ok) throw new Error('Falha ao carregar dados iniciais');
        return r.json();
      })
      .then(d => {
        setProfissionais(d || []);
      })
      .catch(e => {
        if (e.name !== 'AbortError') console.log('Erro ao carregar dados iniciais:', e);
      })
      .finally(() => {
        if (!controller.signal.aborted) setCarregandoProfissionais(false);
      });
    gerarDatas();

    return () => controller.abort();
  }, []);

  const gerarDatas = () => {
    const arr = [];
    const hoje = new Date();
    for (let i = 0; arr.length < 14; i++) {
      const d = new Date(hoje);
      d.setDate(hoje.getDate() + i);
      arr.push({
        iso: dataLocalISO(d),
        dia: d.toLocaleDateString('pt-BR', { weekday: 'short' }),
        num: d.getDate(),
        mes: d.toLocaleDateString('pt-BR', { month: 'short' })
      });
    }
    setDatas(arr);
  };

  const profissionalId = dados.profissional?._id;
  const servicoId = dados.servico?._id;
  const valoresPixBase = calcularSinalPix(dados.servico?.preco);
  const valoresPix = avaliacaoSinal ? {
    original: valoresPixBase.original,
    sinal: avaliacaoSinal.valorSinal,
    desconto: avaliacaoSinal.desconto,
    total: avaliacaoSinal.valorFinal,
    restante: avaliacaoSinal.valorRestante
  } : valoresPixBase;
  const sinalObrigatorio = avaliacaoSinal?.sinalObrigatorio === true;
  const whatsappProfissional = sucesso ? criarLinkWhatsAppProfissional(dados) : null;
  const eventoCalendario = sucesso && dados.servico
    ? criarEventoCalendario({
      data: dados.data,
      horario: dados.horario,
      duracaoMinutos: dados.duracaoMinutos ?? dados.servico.duracaoMinutos ?? dados.servico.duracao,
      profissional: dados.profissional.nome,
      servico: dados.servico.nome
    })
    : null;

  useEffect(() => {
    if (!dataSel || !profissionalId || !servicoId) {
      setHorarios([]);
      setErroHorarios('');
      setCarregandoHorarios(false);
      return undefined;
    }

    const controller = new AbortController();
    const params = new URLSearchParams({
      data: dataSel,
      servicoId
    });

    setHorarios([]);
    setErroHorarios('');
    setCarregandoHorarios(true);
    fetch(`${API}/profissionais/${profissionalId}/horarios-disponiveis?${params}`, { signal: controller.signal })
      .then(r => {
        if (!r.ok) throw new Error('Falha ao carregar horários');
        return r.json();
      })
      .then(setHorarios)
      .catch(e => {
        if (e.name !== 'AbortError') setErroHorarios('Não foi possível carregar os horários. Tente selecionar a data novamente.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setCarregandoHorarios(false);
      });

    return () => controller.abort();
  }, [dataSel, profissionalId, servicoId]);

  useEffect(() => {
    fetch(`${API}/configuracao/publica`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => setPoliticaAntiFalta(d?.politicaAntiFalta || null))
      .catch(() => setPoliticaAntiFalta(null));
  }, []);

  // Avalia o sinal seletivo antes de confirmar (pico/falta anterior).
  useEffect(() => {
    if (step !== 4 || !profissionalId || !servicoId || !dados.data || !dados.horario) {
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(`${API}/agendamentos/avaliar-sinal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          profissionalId,
          servicoId,
          data: dados.data,
          horarioInicio: dados.horario,
          telefoneCliente: (dados.telefone || '').replace(/\D/g, '')
        })
      })
        .then(r => (r.ok ? r.json() : null))
        .then(avaliacao => {
          if (!avaliacao) return;
          setAvaliacaoSinal(avaliacao);
          setPoliticaAntiFalta(avaliacao.politicaAntiFalta || null);
          if (avaliacao.sinalObrigatorio) setUsarSinalPix(true);
        })
        .catch(() => {});
    }, 400);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [step, profissionalId, servicoId, dados.data, dados.horario, dados.telefone]);

  const selecionarProfissional = p => {
    servicosRequestRef.current?.abort();
    const controller = new AbortController();
    servicosRequestRef.current = controller;
    setDados({ profissional: p });
    setUsarSinalPix(false);
    setAceiteSinal(false);
    setAceiteJuridico(false);
    setMensagemPix('');
    setAvaliacaoSinal(null);
    setServicos([]);
    setErroAgendamento('');
    setCarregandoServicos(true);
    setDataSel('');
    fetch(`${API}/profissionais/${p._id}/servicos`, { signal: controller.signal })
      .then(res => {
        if (!res.ok) throw new Error('Não foi possível carregar os serviços.');
        return res.json();
      })
      .then(lista => {
        if (!Array.isArray(lista)) throw new Error('A lista de serviços recebida é inválida.');
        setServicos(lista);
      })
      .catch(e => {
        if (e.name !== 'AbortError') setErroAgendamento(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setCarregandoServicos(false);
      });
    setStep(2);
  };

  const selecionarServico = s => {
    setDados({ ...dados, servico: s });
    setStep(3);
  };

  const selecionarHorario = h => {
    setDados({ ...dados, horario: h, data: dataSel });
    setStep(4);
  };

  const atualizarDados = e => {
    setDados({ ...dados, [e.target.name]: e.target.value });
  };

  const horarioPassado = h => {
    if (dataSel !== dataLocalISO(new Date())) return false;
    const [hora, minuto] = h.split(':').map(Number);
    const agora = new Date();
    return hora * 60 + minuto <= agora.getHours() * 60 + agora.getMinutes();
  };

  const confirmar = async e => {
    e.preventDefault();
    if (!aceiteJuridico) {
      setErroAgendamento('Para continuar, confirme que leu e aceita os Termos de Uso e a Política de Privacidade.');
      return;
    }
    if (usarSinalPix && !aceiteSinal) {
      setErroAgendamento('Confirme o compromisso de pagamento do sinal para continuar.');
      return;
    }
    setCarregando(true);
    setErroAgendamento('');
    const telefone = (dados.telefone || '').replace(/\D/g, '');
    if ((dados.nomeCliente || '').trim().length < 3) {
      setErroAgendamento('Nome deve ter pelo menos 3 caracteres.');
      setCarregando(false);
      return;
    }
    if (telefone.length < 10 || telefone.length > 11) {
      setErroAgendamento('Informe um telefone válido.');
      setCarregando(false);
      return;
    }
    const observacoes = String(dados.observacoes || '').trim();
    if (observacoes.length > 500) {
      setErroAgendamento('A observação deve ter no máximo 500 caracteres.');
      setCarregando(false);
      return;
    }
    try {
      let pushSubscription = null;
      let motivoLembrete = null;
      if (querLembrete) {
        try {
          const resultado = await assinarNotificacoes();
          pushSubscription = resultado.assinatura;
          motivoLembrete = resultado.motivo;
        } catch (error) {
          console.warn('Não foi possível ativar os lembretes por notificação:', error);
          motivoLembrete = 'erro';
        }
      } else {
        motivoLembrete = 'recusado';
      }

      const res = await fetch(`${API}/agendamentos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profissionalId: dados.profissional._id,
          servicoId: dados.servico._id,
          data: dados.data,
          horarioInicio: dados.horario,
          nomeCliente: dados.nomeCliente,
          telefoneCliente: telefone,
          observacoes,
          pushSubscription,
          usarSinalPix,
          aceiteSinal
        })
      });

      const resposta = await res.json();
      if (!res.ok) throw new Error(resposta.erro || 'Erro ao agendar. Tente novamente.');
      const horarioInicio = resposta.horarioInicio || resposta.horario || dados.horario;
      const duracaoMinutos = calcularDuracaoMinutos(horarioInicio, resposta.horarioFim)
        ?? dados.servico.duracaoMinutos
        ?? dados.servico.duracao;
      setDados({
        ...dados,
        profissional: { ...dados.profissional, ...(resposta.profissional || {}) },
        servico: { ...dados.servico, ...(resposta.servico || {}) },
        data: resposta.data || dados.data,
        horario: horarioInicio,
        duracaoMinutos,
        nomeCliente: resposta.nomeCliente || dados.nomeCliente,
        telefone: resposta.telefoneCliente || resposta.telefone || telefone,
        observacoes: resposta.observacoes ?? observacoes,
        pagamento: resposta.pagamento,
        chavePix: resposta.chavePix,
        lembreteAtivado: Boolean(pushSubscription),
        motivoLembrete
      });
      setSucesso(true);
    } catch (e) {
      setErroAgendamento(e.message || 'Não foi possível concluir o agendamento.');
    } finally {
      setCarregando(false);
    }
  };

  const reiniciar = () => {
    setStep(1);
    setDados({});
    setDataSel('');
    setSucesso(false);
    setErroAgendamento('');
    setQuerLembrete(true);
    setUsarSinalPix(false);
    setAceiteSinal(false);
    setAceiteJuridico(false);
    setMensagemPix('');
    setAvaliacaoSinal(null);
  };

  const copiarChavePix = async () => {
    try {
      await navigator.clipboard.writeText(dados.profissional?.chavePix || dados.chavePix);
      setMensagemPix('Chave PIX copiada.');
    } catch {
      setMensagemPix('Não foi possível copiar automaticamente. Selecione o campo PIX e copie o conteúdo.');
    }
  };

  const textoLembreteSucesso = () => {
    if (dados.lembreteAtivado) {
      return 'Lembrete ativado: você receberá uma notificação neste aparelho 15 minutos antes do horário, depois que o profissional confirmar.';
    }
    if (dados.motivoLembrete === 'permissao') {
      return 'As notificações foram bloqueadas neste navegador. Ative-as nas configurações do site se quiser o lembrete de 15 minutos.';
    }
    if (dados.motivoLembrete === 'servidor' || dados.motivoLembrete === 'erro') {
      return 'Não foi possível ativar o lembrete automático neste momento. Você ainda pode anotar o horário.';
    }
    if (dados.motivoLembrete === 'navegador') {
      return 'Este navegador não suporta notificações push. No celular, use Chrome ou Safari atualizado.';
    }
    return 'Lembrete automático não foi solicitado.';
  };

  if (sucesso) {
    return (
      <div className="success">
        <div className="header">
          <div className="logo-container">
            <img
              src="/Logo.webp"
              alt="Logo Navalhado Cortes"
              className="logo-img"
              onError={(e) => { e.target.style.display = 'none'; }}
            />
            <h1 className="logo-nome">Navalhado Cortes</h1>
            <p className="logo-subtitulo">Agendamento Online</p>
          </div>
        </div>
        <div className="icon">✓</div>
        <h2>Solicitação enviada!</h2>
        <p>
          <strong>{dados.profissional?.nome}</strong><br />
          {dados.servico?.nome}<br />
          {new Date(dados.data + 'T00:00:00').toLocaleDateString('pt-BR', {
            weekday: 'long', day: 'numeric', month: 'long'
          })} às {dados.horario}
        </p>
        <p>Aguarde confirmação do profissional.</p>
        <div className="summary">
          <h4>Resumo do agendamento</h4>
          <div className="row"><span>Profissional</span><span>{dados.profissional?.nome}</span></div>
          <div className="row"><span>Serviço</span><span>{dados.servico?.nome}</span></div>
          <div className="row"><span>Duração</span><span>{dados.duracaoMinutos ?? dados.servico?.duracaoMinutos ?? dados.servico?.duracao} min</span></div>
          <div className="row"><span>Valor do serviço</span><span>{formatarMoeda(dados.pagamento?.valorOriginal ?? dados.servico?.preco)}</span></div>
          <div className="row"><span>Data e horário</span><span>{new Date(`${dados.data}T00:00:00`).toLocaleDateString('pt-BR')} às {dados.horario}</span></div>
          <div className="row"><span>Nome</span><span>{dados.nomeCliente}</span></div>
          <div className="row"><span>Telefone</span><span>{dados.telefone}</span></div>
          {dados.observacoes && <div className="row"><span>Observação</span><span>{dados.observacoes}</span></div>}
        </div>
        {dados.pagamento && (
          <div className="summary">
            <div className="row"><span>Total do serviço</span><span>{formatarMoeda(dados.pagamento.valorOriginal)}</span></div>
            {dados.pagamento.tipo === 'sinal_pix' ? (
              <>
                <div className="row"><span>Sinal PIX a pagar agora</span><span>{formatarMoeda(dados.pagamento.valorSinal)}</span></div>
                <div className="row"><span>Desconto (10%)</span><span>-{formatarMoeda(dados.pagamento.desconto)}</span></div>
                <div className="row"><span>Total com desconto</span><span>{formatarMoeda(dados.pagamento.valorFinal)}</span></div>
                <div className="row total"><span>Saldo restante</span><span>{formatarMoeda(dados.pagamento.valorRestante)}</span></div>
                <p>O pagamento PIX não é confirmado automaticamente. Faça a transferência no app do seu banco e aguarde a confirmação do profissional.</p>
                {dados.chavePix && (
                  <>
                    <input
                      aria-label="Chave PIX do profissional"
                      readOnly
                      value={dados.chavePix}
                      onClick={e => e.target.select()}
                    />
                    <button type="button" className="btn btn-outline" onClick={copiarChavePix}>Copiar PIX</button>
                    {mensagemPix && <p role="status">{mensagemPix}</p>}
                  </>
                )}
              </>
            ) : (
              <div className="row total"><span>Valor integral</span><span>{formatarMoeda(dados.pagamento.valorFinal)}</span></div>
            )}
          </div>
        )}
        {eventoCalendario && (
          <div className="calendar-actions">
            <a className="btn" href={eventoCalendario.urlGoogle} target="_blank" rel="noreferrer">
              Adicionar ao Google Agenda
            </a>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => baixarEventoICalendar(eventoCalendario.ics)}
            >
              Adicionar ao Calendário do iPhone
            </button>
            <p>O arquivo para iPhone inclui lembrete 15 minutos antes; o Google Agenda usa os alertas padrão da sua conta. O evento ficará como solicitação até a confirmação do profissional.</p>
          </div>
        )}
        <p>{textoLembreteSucesso()}</p>
        {whatsappProfissional ? (
          <a className="btn" href={whatsappProfissional} target="_blank" rel="noreferrer">
            Enviar resumo ao profissional pelo WhatsApp
          </a>
        ) : (
          <p role="status">WhatsApp do profissional indisponível no momento.</p>
        )}
        <button className="btn btn-outline" onClick={reiniciar}>Novo agendamento</button>
      </div>
    );
  }

  return (
    <>
      <div className="header">
        <div className="logo-container">
          <img
            src="/Logo.webp"
            alt="Logo Navalhado Cortes"
            className="logo-img"
            onError={(e) => { e.target.style.display = 'none'; }}
          />
        </div>
      </div>

      <div className="steps">
        <div className={`step ${step >= 1 ? (step > 1 ? 'done' : 'active') : ''}`}>
          <div className="dot">{step > 1 ? '✓' : '1'}</div>
          <div>Quem</div>
        </div>
        <div className={`step ${step >= 2 ? (step > 2 ? 'done' : 'active') : ''}`}>
          <div className="dot">{step > 2 ? '✓' : '2'}</div>
          <div>Serviço</div>
        </div>
        <div className={`step ${step >= 3 ? (step > 3 ? 'done' : 'active') : ''}`}>
          <div className="dot">{step > 3 ? '✓' : '3'}</div>
          <div>Quando</div>
        </div>
        <div className={`step ${step >= 4 ? 'active' : ''}`}>
          <div className="dot">4</div>
          <div>Seus dados</div>
        </div>
      </div>

      {step === 1 && (
        <>
          <div className="section-title">Escolha o profissional</div>
          {carregandoProfissionais ? (
            <div className="loading-state" role="status" aria-live="polite">
              <div className="loading-label">
                Carregando profissionais
                <span className="loading-dots" aria-hidden="true"><i>.</i><i>.</i><i>.</i></span>
              </div>
              <div className="professional-skeletons" aria-hidden="true">
                <div className="professional-skeleton"><span /><div><b /><em /></div></div>
                <div className="professional-skeleton"><span /><div><b /><em /></div></div>
              </div>
            </div>
          ) : profissionais.length > 0 ? (
            profissionais.map(p => (
              <CartaoProfissional
                key={p._id || p.id}
                profissional={p}
                onSelecionar={() => selecionarProfissional(p)}
              />
            ))
          ) : (
            <div className="loading">Nenhum profissional disponível.</div>
          )}
        </>
      )}

      {step === 2 && (
        <>
          <div className="section-title">Escolha o serviço</div>
          {carregandoServicos ? (
            <div className="loading" role="status">Carregando serviços...</div>
          ) : erroAgendamento ? (
            <div className="form-error" role="alert">{erroAgendamento}</div>
          ) : servicos.length > 0 ? servicos.map(s => (
            <div key={s._id || s.id} className="card" onClick={() => selecionarServico(s)}>
              <h3>{s.nome}</h3>
              <div className="meta">
                <span className="preco">{formatarMoeda(s.preco)}</span>
                <span className="duracao">{s.duracaoMinutos ?? s.duracao} min</span>
              </div>
            </div>
          )) : (
            <div className="loading">Nenhum serviço disponível para este profissional.</div>
          )}
          <button className="btn btn-outline" onClick={() => setStep(1)}>
            ← Voltar
          </button>
        </>
      )}

      {step === 3 && (
        <>
          <div className="section-title">Escolha a data</div>
          <div className="date-scroll">
            {datas.map(d => (
              <div
                key={d.iso}
                className={`date-item ${dataSel === d.iso ? 'selected' : ''}`}
                onClick={() => setDataSel(d.iso)}
              >
                <div className="dia">{d.dia}</div>
                <div className="num">{d.num}</div>
                <div className="mes">{d.mes}</div>
              </div>
            ))}
          </div>

          {dataSel && (
            <>
              <div className="calendar-heading">
                <div className="section-title">Escolha o horário</div>
                <span>
                  {new Date(`${dataSel}T00:00:00`).toLocaleDateString('pt-BR', {
                    weekday: 'long', day: 'numeric', month: 'long'
                  })}
                </span>
              </div>
              <div className="day-calendar" aria-label="Horários disponíveis">
                {carregandoHorarios ? (
                  <div className="loading" role="status">Carregando horários...</div>
                ) : erroHorarios ? (
                  <div className="form-error" role="alert">{erroHorarios}</div>
                ) : horarios.length > 0 ? (
                  horarios.map(h => (
                    <div
                      key={h.horarioInicio}
                      className={`calendar-slot ${horarioPassado(h.horarioInicio) ? 'past' : ''}`}
                    >
                      <span className="calendar-time">{h.horarioInicio}</span>
                      <button
                        type="button"
                        className="calendar-event"
                        disabled={horarioPassado(h.horarioInicio)}
                        onClick={() => !horarioPassado(h.horarioInicio) && selecionarHorario(h.horarioInicio)}
                      >
                        {horarioPassado(h.horarioInicio) ? 'Indisponível' : 'Disponível'}
                      </button>
                    </div>
                  ))
                ) : (
                  <div className="loading">Nenhum horário disponível para esta data.</div>
                )}
              </div>
            </>
          )}

          <button className="btn btn-outline" onClick={() => setStep(2)}>
            ← Voltar
          </button>
        </>
      )}

      {step === 4 && (
        <form onSubmit={confirmar}>
          <div className="section-title">Confirme seus dados</div>
          {erroAgendamento && <div className="form-error" role="alert">{erroAgendamento}</div>}

          <div className="summary">
            <h4>Resumo do agendamento</h4>
            <div className="row"><span>Profissional</span><span>{dados.profissional?.nome}</span></div>
            <div className="row"><span>Serviço</span><span>{dados.servico?.nome}</span></div>
            <div className="row"><span>Duração</span><span>{dados.servico?.duracaoMinutos ?? dados.servico?.duracao} min</span></div>
            <div className="row"><span>Data</span><span>{new Date(dados.data + 'T00:00:00').toLocaleDateString('pt-BR')}</span></div>
            <div className="row"><span>Horário</span><span>{dados.horario}</span></div>
            <div className="row"><span>Valor do serviço</span><span>{formatarMoeda(valoresPix.original)}</span></div>
            <div className="row"><span>Nome</span><span>{dados.nomeCliente || '—'}</span></div>
            <div className="row"><span>Telefone</span><span>{dados.telefone || '—'}</span></div>
            <div className="row"><span>Observação</span><span>{dados.observacoes?.trim() || 'Nenhuma'}</span></div>
            {usarSinalPix ? (
              <>
                <div className="row"><span>Sinal PIX{sinalObrigatorio ? ' (obrigatório para este horário)' : ''}</span><span>{formatarMoeda(valoresPix.sinal)}</span></div>
                <div className="row"><span>Desconto</span><span>-{formatarMoeda(valoresPix.desconto)}</span></div>
                <div className="row"><span>Total com desconto</span><span>{formatarMoeda(valoresPix.total)}</span></div>
                <div className="row total"><span>Saldo restante</span><span>{formatarMoeda(valoresPix.restante)}</span></div>
              </>
            ) : (
              <div className="row total"><span>Total integral</span><span>{formatarMoeda(valoresPix.original)}</span></div>
            )}
          </div>

          {politicaAntiFalta?.ativa && (
            <div className="summary" role="note">
              <h4>Política de cancelamento</h4>
              <p>
                Cancelamento online até {politicaAntiFalta.antecedenciaCancelamentoHoras}h antes do horário.
                {sinalObrigatorio
                  ? ' Para este horário o sinal Pix é necessário para reservar.'
                  : ' O sinal Pix é opcional para este horário.'}
              </p>
              <p>{politicaAntiFalta.textoReembolso}</p>
            </div>
          )}

          {dados.profissional?.chavePix ? (
            <>
              <div className="form-group" style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                <input
                  id="usarSinalPix"
                  type="checkbox"
                  checked={usarSinalPix}
                  disabled={sinalObrigatorio}
                  onChange={e => {
                    setUsarSinalPix(e.target.checked);
                    setAceiteSinal(false);
                    setMensagemPix('');
                  }}
                  style={{ marginTop: 4 }}
                />
                <label htmlFor="usarSinalPix" style={{ margin: 0, fontWeight: 400 }}>
                  {sinalObrigatorio
                    ? `Sinal Pix de ${formatarMoeda(valoresPix.sinal)} para garantir este horário.`
                    : `Quero pagar ${politicaAntiFalta?.sinalValorFixo > 0 ? formatarMoeda(politicaAntiFalta.sinalValorFixo) : `${politicaAntiFalta?.sinalPercentual ?? 50}% do valor`} adiantado via PIX e ganhar ${politicaAntiFalta?.descontoSinalPercentual ?? 10}% de desconto.`}
                </label>
              </div>
              {usarSinalPix && (
                <>
                  <div className="form-group">
                    <label htmlFor="chavePix">Chave PIX do profissional</label>
                    <input
                      id="chavePix"
                      readOnly
                      value={dados.profissional.chavePix}
                      onClick={e => e.target.select()}
                    />
                    <button type="button" className="btn btn-outline" onClick={copiarChavePix}>Copiar PIX</button>
                    {mensagemPix && <p role="status">{mensagemPix}</p>}
                  </div>
                  <div className="form-group" style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                    <input
                      id="aceiteSinal"
                      type="checkbox"
                      checked={aceiteSinal}
                      onChange={e => setAceiteSinal(e.target.checked)}
                      required
                      style={{ marginTop: 4 }}
                    />
                    <label htmlFor="aceiteSinal" style={{ margin: 0, fontWeight: 400 }}>
                      Confirmo e me comprometo a pagar o sinal de {formatarMoeda(valoresPix.sinal)} para garantir meu agendamento.
                      {politicaAntiFalta?.ativa
                        ? ` ${politicaAntiFalta.textoReembolso}`
                        : ' Estou ciente que em caso de falta, sem justificativa, o valor não será reembolsado.'}
                    </label>
                  </div>
                </>
              )}
            </>
          ) : (
            <p className="form-error" role="status">
              O PIX não está disponível para este profissional. O agendamento será feito pelo valor integral.
            </p>
          )}

          <div className="form-group">
            <label>Nome completo *</label>
            <input name="nomeCliente" value={dados.nomeCliente || ''} onChange={atualizarDados} required />
          </div>
          <div className="form-group">
            <label>Telefone *</label>
            <input name="telefone" value={dados.telefone || ''} onChange={e => {
              const valor = e.target.value.replace(/\D/g, '').slice(0, 11);
              const mascara = valor.length > 10 ? valor.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3') : valor.replace(/(\d{2})(\d{4})(\d{0,4})/, '($1) $2-$3');
              atualizarDados({ target: { name: 'telefone', value: mascara } });
            }} required placeholder="(11) 99999-9999" />
          </div>
          <div className="form-group">
            <label htmlFor="observacoes">Observação (opcional)</label>
            <textarea
              id="observacoes"
              name="observacoes"
              value={dados.observacoes || ''}
              onChange={atualizarDados}
              maxLength={500}
              rows={4}
              placeholder="Alguma informação que o profissional deva saber?"
            />
            <small>{(dados.observacoes || '').length}/500</small>
          </div>

          <div className="form-group" style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
            <input
              id="querLembrete"
              type="checkbox"
              checked={querLembrete}
              onChange={e => setQuerLembrete(e.target.checked)}
              style={{ marginTop: 4 }}
            />
            <label htmlFor="querLembrete" style={{ margin: 0, fontWeight: 400 }}>
              Receber lembrete neste aparelho <strong>15 minutos antes</strong> (notificação do navegador, sem custo de WhatsApp).
            </label>
          </div>

          <div className="form-group" style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
            <input
              id="aceiteJuridico"
              type="checkbox"
              checked={aceiteJuridico}
              onChange={e => setAceiteJuridico(e.target.checked)}
              required
              style={{ marginTop: 4, width: 'auto', flex: '0 0 auto' }}
            />
            <label htmlFor="aceiteJuridico" style={{ margin: 0, fontWeight: 400 }}>
              Li e aceito os{' '}
              <Link to="/termos" target="_blank" rel="noreferrer">Termos de Uso</Link>
              {' '}e a{' '}
              <Link to="/privacidade" target="_blank" rel="noreferrer">Política de Privacidade</Link>.
            </label>
          </div>

          <button type="submit" className="btn" disabled={carregando || !aceiteJuridico}>
            {carregando ? 'Agendando...' : '✓ Confirmar agendamento'}
          </button>
          <button type="button" className="btn btn-outline" onClick={() => setStep(3)}>
            ← Voltar
          </button>
        </form>
      )}

      <div style={{
        display: 'flex', justifyContent: 'center', flexWrap: 'wrap', gap: 12,
        padding: '20px', fontSize: 12
      }}>
        <a href="/sobre" style={{ color: '#999', textDecoration: 'none' }}>
          ℹ️ Sobre o salão
        </a>
        <span style={{ color: '#ddd' }}>|</span>
        <Link to="/privacidade" style={{ color: '#999', textDecoration: 'none' }}>
          Privacidade
        </Link>
        <span style={{ color: '#ddd' }}>|</span>
        <Link to="/termos" style={{ color: '#999', textDecoration: 'none' }}>
          Termos de Uso
        </Link>
        <span style={{ color: '#ddd' }}>|</span>
        <Link to="/login" style={{ color: '#999', textDecoration: 'none' }}>
          🔐 Área dos profissionais
        </Link>
      </div>
    </>
  );
}
