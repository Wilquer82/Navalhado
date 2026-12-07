import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { AbaProdutos, AbaVendas } from './ProdutosVendas';
import CampoData from '../components/CampoData';

const API = import.meta.env.VITE_API || 'https://navalhadoback-v81k.onrender.com/api';
const dataLocalISO = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const mesLocalISO = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;
const primeiroDiaMes = d => `${mesLocalISO(d)}-01`;
const chaveVapidParaBytes = chave => {
  const base64 = chave.replace(/-/g, '+').replace(/_/g, '/');
  const preenchida = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
  return Uint8Array.from(window.atob(preenchida), caractere => caractere.charCodeAt(0));
};
const statusAgendamentoLabel = {
  agendado: 'Agendado',
  pendente: 'Pendente',
  confirmado: 'Confirmado',
  em_atendimento: 'Em atendimento',
  finalizado: 'Finalizado',
  concluido: 'Finalizado',
  cancelado: 'Cancelado',
  nao_compareceu: 'Não compareceu'
};
const statusAgendamentoTerminal = ['finalizado', 'concluido', 'cancelado', 'nao_compareceu'];
const formProfissionalVazio = {
  nome: '',
  foto: '',
  especialidade: '',
  bio: '',
  telefone: '',
  chavePix: ''
};
const formatarDataHistorico = valor => {
  const dataISO = String(valor || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dataISO)) return 'Data indisponível';
  const data = new Date(`${dataISO}T12:00:00`);
  return Number.isNaN(data.getTime())
    ? 'Data indisponível'
    : data.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' });
};

function AvatarProfissional({ nome, foto, className = '' }) {
  const [imagemFalhou, setImagemFalhou] = useState(false);

  useEffect(() => {
    setImagemFalhou(false);
  }, [foto]);

  const iniciais = String(nome || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(parte => parte[0])
    .join('')
    .toLocaleUpperCase('pt-BR');

  return (
    <span className={`professional-avatar ${className}`} aria-label={`Foto de ${nome || 'profissional'}`}>
      {foto && !imagemFalhou
        ? <img src={foto} alt="" onError={() => setImagemFalhou(true)} />
        : <span aria-hidden="true">{iniciais || '?'}</span>}
    </span>
  );
}

function HistoricoCliente({ estado }) {
  if (!estado) {
    return <p className="client-history-message">Aguardando consulta automática...</p>;
  }
  if (estado.status === 'loading') {
    return <p className="client-history-message">Carregando últimos atendimentos...</p>;
  }
  if (estado.status === 'error') {
    return <p className="client-history-message client-history-error" role="alert">{estado.erro}</p>;
  }
  if (!estado.dados?.length) {
    return <p className="client-history-message">Nenhum atendimento finalizado encontrado.</p>;
  }

  return (
    <ul className="client-history-list">
      {estado.dados.map((item, index) => (
        <li key={item._id || `${item.data}-${item.horario || item.horarioInicio || index}`}>
          <strong>{formatarDataHistorico(item.data)}{item.horario || item.horarioInicio ? ` · ${item.horario || item.horarioInicio}` : ''}</strong>
          <span>{item.servico?.nome || 'Serviço não informado'} · {item.profissional?.nome || 'Profissional não informado'}</span>
        </li>
      ))}
    </ul>
  );
}

export default function Painel() {
  const [aba, setAba] = useState('agendamentos');
  const [agendamentos, setAgendamentos] = useState([]);
  const [profissionais, setProfissionais] = useState([]);
  const [servicos, setServicos] = useState([]);
  const [bloqueios, setBloqueios] = useState([]);
  const [dataFiltro, setDataFiltro] = useState(() => dataLocalISO(new Date()));
  const [filtroProfissional, setFiltroProfissional] = useState('');
  const [filtroStatus, setFiltroStatus] = useState('');
  const [buscaCliente, setBuscaCliente] = useState('');
  const [mostrarFormManual, setMostrarFormManual] = useState(false);
  const [carregandoAgendamentos, setCarregandoAgendamentos] = useState(false);
  const [salvandoManual, setSalvandoManual] = useState(false);
  const [servicosManuais, setServicosManuais] = useState([]);
  const [carregandoServicosManuais, setCarregandoServicosManuais] = useState(false);
  const [erroServicosManuais, setErroServicosManuais] = useState('');
  const [horariosDisponiveis, setHorariosDisponiveis] = useState([]);
  const [carregandoHorarios, setCarregandoHorarios] = useState(false);
  const [erroHorarios, setErroHorarios] = useState('');
  const [historicosClientes, setHistoricosClientes] = useState({});
  const [historicoExpandido, setHistoricoExpandido] = useState('');
  const historicosCache = useRef(new Map());
  const historicosRequisicoes = useRef(new Map());
  const historicosConsumidores = useRef(new Map());
  const [statusEmAtualizacao, setStatusEmAtualizacao] = useState('');
  const [whatsappEmRegistro, setWhatsappEmRegistro] = useState('');
  const [erroAgendamentos, setErroAgendamentos] = useState('');
  const [formManual, setFormManual] = useState({
    data: dataLocalISO(new Date()),
    horario: '',
    nomeCliente: '',
    telefoneCliente: '',
    observacoes: '',
    profissionalId: '',
    servicoId: ''
  });
  const [token] = useState(localStorage.getItem('token'));
  const [inicioBalanco, setInicioBalanco] = useState(() => primeiroDiaMes(new Date()));
  const [fimBalanco, setFimBalanco] = useState(() => dataLocalISO(new Date()));
  const [profissionalBalanco, setProfissionalBalanco] = useState('');
  const [servicoBalanco, setServicoBalanco] = useState('');
  const [balanco, setBalanco] = useState(null);
  const [carregandoBalanco, setCarregandoBalanco] = useState(false);
  const [confirmacoes, setConfirmacoes] = useState([]);
  const [carregandoConfirmacoes, setCarregandoConfirmacoes] = useState(false);
  const [confirmacaoEmAtualizacao, setConfirmacaoEmAtualizacao] = useState('');
  const [erroConfirmacoes, setErroConfirmacoes] = useState('');
  const [notificacaoSalaoAtiva, setNotificacaoSalaoAtiva] = useState(false);
  const [notificacaoSalaoEmAtualizacao, setNotificacaoSalaoEmAtualizacao] = useState(false);
  const [msg, setMsg] = useState('');
  const [formProf, setFormProf] = useState(formProfissionalVazio);
  const [formServ, setFormServ] = useState({ nome: '', duracao: '', preco: '' });
  const [editandoProf, setEditandoProf] = useState(null);
  const [editandoServ, setEditandoServ] = useState(null);
  const nomeProfissional = localStorage.getItem('profissionalNome') || '';
  const isAdmin = localStorage.getItem('role') === 'admin';
  const [formAcesso, setFormAcesso] = useState({ profissionalId: '', email: '', senha: '' });
  const nav = useNavigate();

  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

  const apiFetch = async (url, options = {}) => {
    const res = await fetch(url, { ...options, headers: { ...headers, ...options.headers } });
    const texto = await res.text();
    let dado = null;
    if (texto) { try { dado = JSON.parse(texto); } catch (e) {} }
    if (res.status === 401) {
      localStorage.removeItem('token');
      nav('/login', { replace: true });
      throw new Error('Sessão expirada. Faça login novamente.');
    }
    if (!res.ok) throw new Error(dado?.erro || `Erro (${res.status})`);
    return dado;
  };

  const atualizarHistoricoCliente = (chave, estado) => {
    setHistoricosClientes(atual => {
      const proximo = { ...atual, [chave]: estado };
      const chaves = Object.keys(proximo);
      if (chaves.length > 30) delete proximo[chaves[0]];
      return proximo;
    });
  };

  const consultarHistorico = (telefone, consumidor) => {
    const chave = String(telefone || '').replace(/\D/g, '');
    if (chave.length < 10 || !isAdmin) return Promise.resolve();

    let consumidores = historicosConsumidores.current.get(chave);
    if (!consumidores) {
      consumidores = new Set();
      historicosConsumidores.current.set(chave, consumidores);
    }
    consumidores.add(consumidor);

    const emCache = historicosCache.current.get(chave);
    if (emCache) {
      historicosCache.current.delete(chave);
      historicosCache.current.set(chave, emCache);
      atualizarHistoricoCliente(chave, { status: 'loaded', dados: emCache });
      return Promise.resolve(emCache);
    }

    const requisicaoExistente = historicosRequisicoes.current.get(chave);
    if (requisicaoExistente) return requisicaoExistente.promise;

    const controller = new AbortController();
    atualizarHistoricoCliente(chave, { status: 'loading', dados: [] });
    const requisicao = { controller, promise: null };
    requisicao.promise = (async () => {
      try {
        const dados = await apiFetch(`${API}/agendamentos/historico?telefone=${encodeURIComponent(chave)}`, {
          signal: controller.signal
        });
        if (!Array.isArray(dados)) throw new Error('Resposta inválida ao carregar histórico do cliente.');
        if (controller.signal.aborted) return [];
        const historico = dados.slice(0, 5);
        historicosCache.current.delete(chave);
        historicosCache.current.set(chave, historico);
        if (historicosCache.current.size > 30) {
          historicosCache.current.delete(historicosCache.current.keys().next().value);
        }
        atualizarHistoricoCliente(chave, { status: 'loaded', dados: historico });
        return historico;
      } catch (e) {
        if (e.name !== 'AbortError') {
          atualizarHistoricoCliente(chave, { status: 'error', dados: [], erro: e.message || 'Não foi possível carregar o histórico.' });
        }
        return [];
      } finally {
        if (historicosRequisicoes.current.get(chave) === requisicao) {
          historicosRequisicoes.current.delete(chave);
        }
      }
    })();
    historicosRequisicoes.current.set(chave, requisicao);
    return requisicao.promise;
  };

  const liberarHistorico = (telefone, consumidor) => {
    const chave = String(telefone || '').replace(/\D/g, '');
    const consumidores = historicosConsumidores.current.get(chave);
    if (!consumidores) return;
    consumidores.delete(consumidor);
    if (consumidores.size) return;
    historicosConsumidores.current.delete(chave);
    const requisicao = historicosRequisicoes.current.get(chave);
    if (requisicao) {
      historicosRequisicoes.current.delete(chave);
      requisicao.controller.abort();
    }
  };

  const limparHistoricosCache = () => {
    historicosRequisicoes.current.forEach(requisicao => requisicao.controller.abort());
    historicosRequisicoes.current.clear();
    historicosConsumidores.current.clear();
    historicosCache.current.clear();
  };

  useEffect(() => () => limparHistoricosCache(), []);

  const telefoneManualNormalizado = formManual.telefoneCliente.replace(/\D/g, '');
  useEffect(() => {
    if (!isAdmin || aba !== 'agendamentos' || !mostrarFormManual || telefoneManualNormalizado.length < 10) return undefined;
    const consumidor = 'form-manual';
    const timer = window.setTimeout(() => consultarHistorico(telefoneManualNormalizado, consumidor), 450);
    return () => {
      window.clearTimeout(timer);
      liberarHistorico(telefoneManualNormalizado, consumidor);
    };
  }, [aba, isAdmin, mostrarFormManual, telefoneManualNormalizado]);

  useEffect(() => {
    if (!isAdmin || aba !== 'agendamentos' || !historicoExpandido) return undefined;
    const consumidor = `card-${historicoExpandido}`;
    consultarHistorico(historicoExpandido, consumidor);
    return () => liberarHistorico(historicoExpandido, consumidor);
  }, [aba, isAdmin, historicoExpandido]);

  useEffect(() => {
    if (aba === 'agendamentos') {
      (async () => {
        setCarregandoAgendamentos(true);
        try {
          let url = `${API}/agendamentos`;
          if (dataFiltro) url += `?data=${encodeURIComponent(dataFiltro)}`;
          const dados = await apiFetch(url);
          setAgendamentos(Array.isArray(dados) ? dados : []);
          setErroAgendamentos('');
        } catch (e) {
          setAgendamentos([]);
          setErroAgendamentos(e.message || 'Não foi possível carregar os agendamentos.');
        } finally {
          setCarregandoAgendamentos(false);
        }
      })();
    }
    if (aba === 'profissionais') {
      (async () => {
        try { const d = await apiFetch(`${API}/profissionais`); setProfissionais(Array.isArray(d) ? d : []); }
        catch (e) { setProfissionais([]); }
      })();
    }
    if (aba === 'servicos') {
      (async () => {
        try { const d = await apiFetch(`${API}/servicos`); setServicos(Array.isArray(d) ? d : []); }
        catch (e) { setServicos([]); }
      })();
    }
    if (aba === 'bloqueios') {
      (async () => {
        try {
          const [p, b] = await Promise.all([apiFetch(`${API}/profissionais`), apiFetch(`${API}/bloqueios`)]);
          setProfissionais(Array.isArray(p) ? p : []);
          setBloqueios(Array.isArray(b) ? b : []);
        } catch (e) { setBloqueios([]); }
      })();
    }
    if (aba === 'balanco') {
      (async () => {
        setCarregandoBalanco(true);
        try {
          const params = new URLSearchParams({ inicio: inicioBalanco, fim: fimBalanco });
          if (isAdmin && profissionalBalanco) params.set('profissionalId', profissionalBalanco);
          if (servicoBalanco) params.set('servicoId', servicoBalanco);
          const dados = await apiFetch(`${API}/relatorios?${params}`);
          setBalanco(dados);
        } catch (e) { setBalanco(null); if (e.message) setMsg(e.message); }
        finally { setCarregandoBalanco(false); }
      })();
    }
    if (aba === 'confirmacoes') {
      (async () => {
        setCarregandoConfirmacoes(true);
        setErroConfirmacoes('');
        try {
          const dados = await apiFetch(`${API}/confirmacoes`);
          setConfirmacoes(Array.isArray(dados) ? dados : []);
        } catch (e) {
          setConfirmacoes([]);
          setErroConfirmacoes(e.message || 'Não foi possível carregar as confirmações.');
        } finally {
          setCarregandoConfirmacoes(false);
        }
      })();
    }
  }, [aba, dataFiltro, inicioBalanco, fimBalanco, profissionalBalanco, servicoBalanco]);

  useEffect(() => {
    if (!isAdmin || aba !== 'agendamentos') return;
    apiFetch(`${API}/notificacoes/salao/status`)
      .then(dados => setNotificacaoSalaoAtiva(Boolean(dados?.ativada)))
      .catch(e => setErroAgendamentos(e.message || 'Não foi possível consultar as notificações do salão.'));
  }, [aba, isAdmin]);

  useEffect(() => {
    if (aba !== 'balanco') return;
    Promise.all([apiFetch(`${API}/profissionais`), apiFetch(`${API}/servicos`)])
      .then(([listaProfissionais, listaServicos]) => {
        setProfissionais(Array.isArray(listaProfissionais) ? listaProfissionais : []);
        setServicos(Array.isArray(listaServicos) ? listaServicos : []);
      })
      .catch(e => setMsg(e.message || 'Não foi possível carregar os filtros do relatório.'));
  }, [aba]);

  useEffect(() => {
    if (aba !== 'agendamentos') return;
    (async () => {
      try {
        const [listaProfissionais, listaServicos] = await Promise.all([
          apiFetch(`${API}/profissionais`),
          apiFetch(`${API}/servicos`)
        ]);
        setProfissionais(Array.isArray(listaProfissionais) ? listaProfissionais : []);
        setServicos(Array.isArray(listaServicos) ? listaServicos : []);
      } catch (e) {
        setErroAgendamentos(e.message || 'Não foi possível carregar profissionais e serviços.');
      }
    })();
  }, [aba]);

  useEffect(() => {
    if (!mostrarFormManual || !formManual.profissionalId) {
      setServicosManuais([]);
      setCarregandoServicosManuais(false);
      setErroServicosManuais('');
      return;
    }

    const controller = new AbortController();
    setServicosManuais([]);
    setCarregandoServicosManuais(true);
    setErroServicosManuais('');

    (async () => {
      try {
        const dados = await apiFetch(
          `${API}/profissionais/${encodeURIComponent(formManual.profissionalId)}/servicos`,
          { signal: controller.signal }
        );
        if (!Array.isArray(dados)) throw new Error('Resposta inválida ao carregar serviços do profissional.');
        setServicosManuais(dados);
      } catch (e) {
        if (e.name !== 'AbortError') {
          setErroServicosManuais(e.message || 'Não foi possível carregar os serviços do profissional.');
        }
      } finally {
        if (!controller.signal.aborted) setCarregandoServicosManuais(false);
      }
    })();

    return () => controller.abort();
  }, [aba, mostrarFormManual, formManual.profissionalId]);

  useEffect(() => {
    if (!mostrarFormManual || !formManual.profissionalId || !formManual.servicoId || !formManual.data) {
      setHorariosDisponiveis([]);
      setCarregandoHorarios(false);
      setErroHorarios('');
      return;
    }

    const controller = new AbortController();
    const params = new URLSearchParams({
      data: formManual.data,
      servicoId: formManual.servicoId
    });
    setHorariosDisponiveis([]);
    setCarregandoHorarios(true);
    setErroHorarios('');
    setFormManual(form => ({ ...form, horario: '' }));

    (async () => {
      try {
        const dados = await apiFetch(
          `${API}/profissionais/${encodeURIComponent(formManual.profissionalId)}/horarios-disponiveis?${params}`,
          { signal: controller.signal }
        );
        if (!Array.isArray(dados)) throw new Error('Resposta inválida ao carregar horários disponíveis.');
        setHorariosDisponiveis(dados);
      } catch (e) {
        if (e.name !== 'AbortError') {
          setErroHorarios(e.message || 'Não foi possível carregar os horários disponíveis.');
        }
      } finally {
        if (!controller.signal.aborted) setCarregandoHorarios(false);
      }
    })();

    return () => controller.abort();
  }, [aba, mostrarFormManual, formManual.profissionalId, formManual.servicoId, formManual.data]);

  const formatarMoeda = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const agendamentosAtivosDoDia = agendamentos.filter(a => a.status !== 'cancelado').length;
  const termoBusca = buscaCliente.trim().toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const telefoneBusca = buscaCliente.replace(/\D/g, '');
  const agendamentosVisiveis = agendamentos.filter(a => {
    const nome = String(a.nomeCliente || '').toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const telefone = String(a.telefoneCliente || a.telefone || '').replace(/\D/g, '');
    return (!filtroProfissional || String(a.profissional?._id || a.profissionalId) === filtroProfissional)
      && (!filtroStatus
        || (filtroStatus === 'finalizado' ? ['finalizado', 'concluido'].includes(a.status) : a.status === filtroStatus))
      && (!termoBusca || nome.includes(termoBusca) || (telefoneBusca && telefone.includes(telefoneBusca)));
  });

  const atualizarStatusAgendamento = async (agendamento, status) => {
    if (status === 'cancelado' && !confirm(`Cancelar o agendamento de ${agendamento.nomeCliente}?`)) return;
    setStatusEmAtualizacao(agendamento._id);
    setErroAgendamentos('');
    try {
      const atualizado = await apiFetch(`${API}/agendamentos/${agendamento._id}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status })
      });
      setAgendamentos(lista => lista.map(item => item._id === atualizado._id ? atualizado : item));
      const resultado = status === 'em_atendimento'
        ? 'iniciado'
        : ['finalizado', 'concluido'].includes(status)
          ? 'finalizado'
          : status === 'nao_compareceu'
            ? 'marcado como não compareceu'
            : status === 'cancelado'
              ? 'cancelado'
              : 'confirmado';
      setMsg(`Agendamento ${resultado}.`);
    } catch (e) {
      setErroAgendamentos(e.message || 'Não foi possível atualizar o agendamento.');
    } finally {
      setStatusEmAtualizacao('');
    }
  };

  const atualizarConfirmacao = async (agendamento, acao) => {
    if (acao === 'cancelar' && !confirm(`Cancelar o agendamento de ${agendamento.nomeCliente}?`)) return;
    setConfirmacaoEmAtualizacao(agendamento._id);
    setErroConfirmacoes('');
    try {
      await apiFetch(`${API}/confirmacoes/${agendamento._id}`, {
        method: 'PUT',
        body: JSON.stringify({ acao })
      });
      setConfirmacoes(lista => lista.filter(item => item._id !== agendamento._id));
      setMsg(acao === 'confirmar' ? 'Agendamento confirmado.' : 'Agendamento cancelado.');
    } catch (e) {
      setErroConfirmacoes(e.message || 'Não foi possível atualizar a confirmação.');
    } finally {
      setConfirmacaoEmAtualizacao('');
    }
  };

  const atualizarNotificacaoSalao = async () => {
    setNotificacaoSalaoEmAtualizacao(true);
    setErroAgendamentos('');
    try {
      if (notificacaoSalaoAtiva) {
        await apiFetch(`${API}/notificacoes/salao/inscricao`, { method: 'DELETE' });
        setNotificacaoSalaoAtiva(false);
      } else {
        if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
          throw new Error('Este navegador não oferece suporte a notificações push.');
        }
        let permissao = Notification.permission;
        if (permissao === 'default') permissao = await Notification.requestPermission();
        if (permissao !== 'granted') throw new Error('Permissão de notificações não concedida.');

        const respostaChave = await fetch(`${API}/push/vapid-public-key`);
        if (!respostaChave.ok) throw new Error('Não foi possível carregar a chave de notificações.');
        const dadosChave = await respostaChave.json();
        if (!dadosChave.publicKey) throw new Error('Notificações push não estão configuradas no servidor.');
        const registro = await navigator.serviceWorker.ready;
        const assinatura = await registro.pushManager.getSubscription()
          || await registro.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: chaveVapidParaBytes(dadosChave.publicKey)
          });
        await apiFetch(`${API}/notificacoes/salao/inscricao`, {
          method: 'PUT',
          body: JSON.stringify({ assinatura: assinatura.toJSON() })
        });
        setNotificacaoSalaoAtiva(true);
      }
    } catch (e) {
      setErroAgendamentos(e.message || 'Não foi possível atualizar as notificações do salão.');
    } finally {
      setNotificacaoSalaoEmAtualizacao(false);
    }
  };

  const formatarDataHoraEnvio = valor => {
    if (!valor) return '';
    const data = new Date(valor);
    if (Number.isNaN(data.getTime())) return '';
    return data.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  };

  const registrarWhatsAppEnviado = async (agendamento, tipo) => {
    const chave = `${agendamento._id}-${tipo}`;
    setWhatsappEmRegistro(chave);
    setErroAgendamentos('');
    try {
      const atualizado = await apiFetch(`${API}/agendamentos/${agendamento._id}/whatsapp-enviado`, {
        method: 'PUT',
        body: JSON.stringify({ tipo })
      });
      setAgendamentos(lista => lista.map(item => item._id === agendamento._id
        ? {
            ...item,
            ...atualizado,
            whatsappConfirmacao: atualizado.whatsappConfirmacao || item.whatsappConfirmacao,
            whatsappLembrete: atualizado.whatsappLembrete || item.whatsappLembrete
          }
        : item));
      setMsg(`${tipo === 'confirmacao' ? 'Confirmação' : 'Lembrete'} registrado como enviado.`);
    } catch (e) {
      setErroAgendamentos(e.message || 'Não foi possível registrar o envio do WhatsApp.');
    } finally {
      setWhatsappEmRegistro('');
    }
  };

  const prepararWhatsApp = (evento, agendamento, tipo) => {
    const link = tipo === 'confirmacao' ? agendamento.whatsappConfirmacao : agendamento.whatsappLembrete;
    if (!link) {
      evento.preventDefault();
      setErroAgendamentos(`A API não retornou o link de WhatsApp para ${tipo === 'confirmacao' ? 'confirmação' : 'lembrete'} deste agendamento.`);
      return;
    }
    window.setTimeout(() => {
      if (window.confirm('Você enviou esta mensagem ao cliente pelo WhatsApp?')) {
        registrarWhatsAppEnviado(agendamento, tipo);
      }
    }, 350);
  };

  const criarAgendamentoManual = async e => {
    e.preventDefault();
    setSalvandoManual(true);
    setErroAgendamentos('');
    setMsg('');
    try {
      const criado = await apiFetch(`${API}/agendamentos`, {
        method: 'POST',
        body: JSON.stringify({
          profissionalId: formManual.profissionalId,
          servicoId: formManual.servicoId,
          data: formManual.data,
          horarioInicio: formManual.horario,
          nomeCliente: formManual.nomeCliente,
          telefoneCliente: formManual.telefoneCliente,
          observacoes: formManual.observacoes.trim()
        })
      });
      setDataFiltro(formManual.data);
      setMsg('Agendamento criado com sucesso.');
      setFormManual({
        data: formManual.data,
        horario: '',
        nomeCliente: '',
        telefoneCliente: '',
        observacoes: '',
        profissionalId: '',
        servicoId: ''
      });
      setMostrarFormManual(false);
    } catch (e) {
      setErroAgendamentos(e.message || 'Não foi possível criar o agendamento.');
      setSalvandoManual(false);
      return;
    }

    try {
      let url = `${API}/agendamentos`;
      if (formManual.data) url += `?data=${encodeURIComponent(formManual.data)}`;
      const atualizados = await apiFetch(url);
      setAgendamentos(Array.isArray(atualizados) ? atualizados : []);
      setErroAgendamentos('');
    } catch (e) {
      setErroAgendamentos(`Agendamento salvo, mas não foi possível atualizar a lista: ${e.message || 'erro desconhecido.'}`);
    } finally {
      setSalvandoManual(false);
    }
  };

  const estiloAba = ativa => ({
    flex: 1, padding: '12px 6px', background: ativa ? '#2d2d2d' : '#f5f5f5',
    color: ativa ? '#fff' : '#666', border: 'none', fontSize: 12,
    fontWeight: ativa ? '600' : 'normal', cursor: 'pointer'
  });

  const sair = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('profissionalNome');
    localStorage.removeItem('profissionalId');
    localStorage.removeItem('role');
    nav('/login');
  };

  const salvarAcesso = async e => {
    e.preventDefault();
    if (!formAcesso.profissionalId) { alert('Selecione o profissional'); return; }
    if (!formAcesso.email || formAcesso.senha.length < 4) {
      alert('Informe e-mail válido e senha com pelo menos 4 caracteres');
      return;
    }
    try {
      await apiFetch(`${API}/profissionais/${formAcesso.profissionalId}/acesso`, {
        method: 'PUT',
        body: JSON.stringify({ email: formAcesso.email, senha: formAcesso.senha })
      });
      setMsg('Acesso do profissional cadastrado!');
      setFormAcesso({ profissionalId: '', email: '', senha: '' });
      const d = await apiFetch(`${API}/profissionais`);
      setProfissionais(Array.isArray(d) ? d : []);
      setTimeout(() => setMsg(''), 3000);
    } catch (err) { alert(err.message); }
  };

  const removerAcesso = async p => {
    if (!confirm(`Remover login de ${p.nome}?`)) return;
    try {
      await apiFetch(`${API}/profissionais/${p._id}/acesso`, { method: 'DELETE' });
      setMsg('Acesso removido.');
      const d = await apiFetch(`${API}/profissionais`);
      setProfissionais(Array.isArray(d) ? d : []);
    } catch (err) { alert(err.message); }
  };

  return (
    <main className="admin-panel">
      <div className="admin-header">
        <div>
          <h2 style={{ fontSize: 18 }}>Painel</h2>
          <p style={{ fontSize: 12, opacity: 0.85 }}>
            {isAdmin ? 'Administrador' : (nomeProfissional || 'Profissional')}
          </p>
        </div>
        <button onClick={sair}>Sair</button>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap' }}>
        <button style={estiloAba(aba === 'agendamentos')} onClick={() => setAba('agendamentos')}>Agend.</button>
        <button style={estiloAba(aba === 'confirmacoes')} onClick={() => setAba('confirmacoes')}>Confirmações</button>
        <button style={estiloAba(aba === 'vendas')} onClick={() => setAba('vendas')}>Vendas</button>
        <button style={estiloAba(aba === 'produtos')} onClick={() => setAba('produtos')}>Produtos</button>
        <button style={estiloAba(aba === 'balanco')} onClick={() => setAba('balanco')}>Balanço</button>
        <button style={estiloAba(aba === 'profissionais')} onClick={() => setAba('profissionais')}>Equipe</button>
        <button style={estiloAba(aba === 'servicos')} onClick={() => setAba('servicos')}>Serviços</button>
        <button style={estiloAba(aba === 'bloqueios')} onClick={() => setAba('bloqueios')}>Bloqueios</button>
      </div>

      {msg && <div style={{ padding: 12, margin: 12, background: '#d1e7dd', color: '#1b5e20', borderRadius: 8, textAlign: 'center' }}>{msg}</div>}

      {aba === 'agendamentos' && (
        <div className="appointments-page">
          <div className="appointments-heading">
            <div>
              <p className="appointments-eyebrow">Agenda do salão</p>
              <h1>Agendamentos</h1>
              <p className="appointments-date">
                {dataFiltro
                  ? new Date(`${dataFiltro}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })
                  : 'Selecione uma data'}
              </p>
            </div>
            <div className="appointments-heading-actions">
              <label className="appointments-date-input">
                <span>Data</span>
                <CampoData value={dataFiltro} onChange={data => {
                  if (!data) return;
                  setDataFiltro(data);
                  setFormManual(form => ({ ...form, data }));
                }} style={{ marginBottom: 0 }} />
              </label>
              {isAdmin && (
                <button className="appointment-create-toggle" onClick={() => setMostrarFormManual(aberto => !aberto)}>
                  {mostrarFormManual ? 'Fechar formulário' : '+ Novo agendamento'}
                </button>
              )}
            </div>
          </div>

          <div className="appointments-summary">
            <strong>{agendamentosAtivosDoDia}</strong>
            <span>{agendamentosAtivosDoDia === 1 ? 'agendamento no dia' : 'agendamentos no dia'}</span>
          </div>
          {isAdmin && (
            <div style={{ padding: '0 12px 12px' }}>
              <button
                type="button"
                onClick={atualizarNotificacaoSalao}
                disabled={notificacaoSalaoEmAtualizacao}
                aria-pressed={notificacaoSalaoAtiva}
              >
                {notificacaoSalaoEmAtualizacao
                  ? 'Atualizando notificações...'
                  : notificacaoSalaoAtiva
                    ? 'Desativar alerta de novos agendamentos'
                    : 'Ativar alerta de novos agendamentos'}
              </button>
            </div>
          )}

          {isAdmin && mostrarFormManual && (
            <form className="manual-appointment-form" onSubmit={criarAgendamentoManual}>
              <div className="manual-form-heading">
                <div>
                  <h2>Novo agendamento</h2>
                  <p>Adicione um horário diretamente à agenda.</p>
                </div>
              </div>
              <div className="manual-form-grid">
                <label>
                  <span>Cliente</span>
                  <input value={formManual.nomeCliente} onChange={e => setFormManual({ ...formManual, nomeCliente: e.target.value })} placeholder="Nome do cliente" minLength={3} required />
                </label>
                <label>
                  <span>Telefone</span>
                  <input type="tel" value={formManual.telefoneCliente} onChange={e => setFormManual({ ...formManual, telefoneCliente: e.target.value })} placeholder="(00) 00000-0000" required />
                  {telefoneManualNormalizado.length >= 10 && (
                    <div className="client-history-lookup">
                      <div className="client-history-heading">
                        <strong>Histórico do cliente</strong>
                        <button type="button" onClick={() => consultarHistorico(telefoneManualNormalizado, 'form-manual')}>
                          Consultar agora
                        </button>
                      </div>
                      <HistoricoCliente estado={historicosClientes[telefoneManualNormalizado]} />
                    </div>
                  )}
                </label>
                <label>
                  <span>Profissional</span>
                  <select value={formManual.profissionalId} onChange={e => {
                    const profissionalId = e.target.value;
                    setFormManual(form => ({ ...form, profissionalId, servicoId: '', horario: '' }));
                  }} required>
                    <option value="">Selecione</option>
                    {profissionais.map(p => <option key={p._id} value={p._id}>{p.nome}</option>)}
                  </select>
                </label>
                <label>
                  <span>Serviço</span>
                  <select
                    value={formManual.servicoId}
                    onChange={e => setFormManual(form => ({ ...form, servicoId: e.target.value, horario: '' }))}
                    required
                    disabled={carregandoServicosManuais || !servicosManuais.length || !formManual.profissionalId}
                  >
                    <option value="">
                      {carregandoServicosManuais
                        ? 'Carregando serviços...'
                        : erroServicosManuais
                          ? 'Falha ao carregar serviços'
                          : !formManual.profissionalId
                            ? 'Selecione um profissional'
                            : servicosManuais.length
                              ? 'Selecione um serviço'
                              : 'Nenhum serviço disponível'}
                    </option>
                    {servicosManuais.map(s => <option key={s._id} value={s._id}>{s.nome} · {formatarMoeda(s.preco)}</option>)}
                  </select>
                </label>
                <label>
                  <span>Data</span>
                  <input type="date" value={formManual.data} onChange={e => setFormManual(form => ({ ...form, data: e.target.value, horario: '' }))} required />
                </label>
                <label>
                  <span>Horário</span>
                  <select
                    value={formManual.horario}
                    onChange={e => setFormManual(form => ({ ...form, horario: e.target.value }))}
                    required
                    disabled={carregandoHorarios || !horariosDisponiveis.length || !formManual.profissionalId || !formManual.servicoId}
                  >
                    <option value="">
                      {carregandoHorarios
                        ? 'Carregando horários...'
                        : !formManual.profissionalId || !formManual.servicoId || !formManual.data
                          ? 'Selecione profissional, serviço e data'
                          : horariosDisponiveis.length
                            ? 'Selecione um horário'
                            : 'Nenhum horário disponível'}
                    </option>
                    {horariosDisponiveis.map(item => {
                      const horario = typeof item === 'string' ? item : item.horarioInicio;
                      return <option key={horario} value={horario}>{horario}</option>;
                    })}
                  </select>
                </label>
                <label className="manual-form-observations">
                  <span>Observação <small>{formManual.observacoes.length}/500 · opcional</small></span>
                  <textarea
                    value={formManual.observacoes}
                    onChange={e => setFormManual(form => ({ ...form, observacoes: e.target.value.slice(0, 500) }))}
                    maxLength={500}
                    rows={3}
                    placeholder="Detalhes úteis sobre o atendimento"
                  />
                </label>
              </div>
              {erroServicosManuais && <div className="appointments-error" role="alert">{erroServicosManuais}</div>}
              {!carregandoServicosManuais && !erroServicosManuais && formManual.profissionalId && !servicosManuais.length && (
                <p className="manual-no-slots">Este profissional não possui serviços disponíveis.</p>
              )}
              {erroHorarios && <div className="appointments-error" role="alert">{erroHorarios}</div>}
              {!carregandoHorarios && !erroHorarios && formManual.profissionalId && formManual.servicoId && formManual.data && !horariosDisponiveis.length && (
                <p className="manual-no-slots">Não há horários disponíveis para esta combinação.</p>
              )}
              <div className="manual-form-actions">
                <button type="button" className="appointment-secondary-button" onClick={() => setMostrarFormManual(false)}>Voltar</button>
                <button type="submit" className="appointment-primary-button" disabled={salvandoManual || carregandoServicosManuais || Boolean(erroServicosManuais) || carregandoHorarios || !servicosManuais.some(s => s._id === formManual.servicoId) || !horariosDisponiveis.some(item => (typeof item === 'string' ? item : item.horarioInicio) === formManual.horario)}>
                  {salvandoManual ? 'Salvando...' : 'Criar agendamento'}
                </button>
              </div>
            </form>
          )}

          <div className="appointments-filters">
            <label className="appointments-search">
              <span>Buscar cliente</span>
              <input type="search" value={buscaCliente} onChange={e => setBuscaCliente(e.target.value)} placeholder="Nome ou telefone" />
            </label>
            {isAdmin && (
              <label>
                <span>Profissional</span>
                <select value={filtroProfissional} onChange={e => setFiltroProfissional(e.target.value)}>
                  <option value="">Todos</option>
                  {profissionais.map(p => <option key={p._id} value={p._id}>{p.nome}</option>)}
                </select>
              </label>
            )}
            <label>
              <span>Status</span>
              <select value={filtroStatus} onChange={e => setFiltroStatus(e.target.value)}>
                <option value="">Todos</option>
                <option value="agendado">Agendado</option>
                <option value="pendente">Pendente</option>
                <option value="confirmado">Confirmado</option>
                <option value="em_atendimento">Em atendimento</option>
                <option value="finalizado">Finalizado</option>
                <option value="nao_compareceu">Não compareceu</option>
                {isAdmin && <option value="cancelado">Cancelado</option>}
              </select>
            </label>
          </div>

          {erroAgendamentos && <div className="appointments-error" role="alert">{erroAgendamentos}</div>}
          {carregandoAgendamentos ? (
            <p className="appointments-empty">Carregando agenda...</p>
          ) : agendamentosVisiveis.length === 0 ? (
            <div className="appointments-empty">
              <strong>{agendamentos.length ? 'Nenhum resultado para esses filtros' : 'Nenhum agendamento nesta data'}</strong>
              <span>{agendamentos.length ? 'Ajuste a busca ou os filtros para ver outros horários.' : 'Escolha outra data ou crie um agendamento manual.'}</span>
            </div>
          ) : (
            <div className="appointments-list">
              {agendamentosVisiveis.map(a => (
                <article key={a._id} className={`appointment-card appointment-card-${a.status}`}>
                  <div className="appointment-card-main">
                    <div className="appointment-time">{a.horarioInicio || a.horario}</div>
                    <div className="appointment-details">
                      <div className="appointment-client">{a.nomeCliente}</div>
                      <a className="appointment-phone" href={`tel:${a.telefoneCliente || a.telefone}`}>{a.telefoneCliente || a.telefone}</a>
                    </div>
                    <div className="appointment-service">
                      <strong>{a.servico?.nome || 'Serviço'}</strong>
                      <span>{formatarMoeda(a.pagamento?.valorFinal ?? a.servico?.preco)}</span>
                    </div>
                    <div className="appointment-professional">{a.profissional?.nome || 'Profissional'}</div>
                    <span className={`status-badge status-${a.status}`}>
                      {statusAgendamentoLabel[a.status] || a.status}
                    </span>
                  </div>
                  {!statusAgendamentoTerminal.includes(a.status) && (
                    <div className="appointment-actions">
                      {['agendado', 'pendente'].includes(a.status) && (
                        <button className="appointment-primary-button" onClick={() => atualizarStatusAgendamento(a, 'confirmado')} disabled={statusEmAtualizacao === a._id}>
                          {statusEmAtualizacao === a._id ? 'Atualizando...' : 'Confirmar'}
                        </button>
                      )}
                      {a.status === 'confirmado' && (
                        <button className="appointment-primary-button" onClick={() => atualizarStatusAgendamento(a, 'em_atendimento')} disabled={statusEmAtualizacao === a._id}>
                          {statusEmAtualizacao === a._id ? 'Atualizando...' : 'Iniciar atendimento'}
                        </button>
                      )}
                      {a.status === 'em_atendimento' && (
                        <button className="appointment-primary-button" onClick={() => atualizarStatusAgendamento(a, 'finalizado')} disabled={statusEmAtualizacao === a._id}>
                          {statusEmAtualizacao === a._id ? 'Atualizando...' : 'Finalizar'}
                        </button>
                      )}
                      {['agendado', 'pendente', 'confirmado'].includes(a.status) && (
                        <button className="appointment-secondary-button" onClick={() => atualizarStatusAgendamento(a, 'nao_compareceu')} disabled={statusEmAtualizacao === a._id}>Não compareceu</button>
                      )}
                      <button className="appointment-cancel-button" onClick={() => atualizarStatusAgendamento(a, 'cancelado')} disabled={statusEmAtualizacao === a._id}>Cancelar</button>
                    </div>
                  )}
                  <div className="appointment-whatsapp">
                    {[
                      ['confirmacao', 'Enviar confirmação', a.whatsappConfirmacao, a.whatsappConfirmacaoEnviadaEm],
                      ['lembrete', 'Enviar lembrete', a.whatsappLembrete, a.whatsappLembreteEnviadoEm]
                    ].map(([tipo, rotulo, link, enviadoEm]) => {
                      const chave = `${a._id}-${tipo}`;
                      return (
                        <div key={tipo} className="appointment-whatsapp-item">
                          {link ? (
                            <a
                              className="appointment-whatsapp-link"
                              href={link}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={evento => prepararWhatsApp(evento, a, tipo)}
                            >
                              {rotulo}
                            </a>
                          ) : (
                            <span className="appointment-whatsapp-unavailable">
                              {tipo === 'confirmacao' ? 'Confirmação' : 'Lembrete'} indisponível
                            </span>
                          )}
                          {whatsappEmRegistro === chave
                            ? <span className="appointment-whatsapp-status">Registrando envio...</span>
                            : enviadoEm
                              ? <span className="appointment-whatsapp-status">Enviado em {formatarDataHoraEnvio(enviadoEm) || 'horário indisponível'}</span>
                              : <span className="appointment-whatsapp-status">Ainda não enviado</span>}
                        </div>
                      );
                    })}
                  </div>
                  {isAdmin && (() => {
                    const telefone = String(a.telefoneCliente || a.telefone || '').replace(/\D/g, '');
                    if (telefone.length < 10) return null;
                    const expandido = historicoExpandido === telefone;
                    return (
                      <div className="appointment-history">
                        <button
                          type="button"
                          className="appointment-history-toggle"
                          aria-expanded={expandido}
                          onClick={() => setHistoricoExpandido(expandido ? '' : telefone)}
                        >
                          {expandido ? 'Ocultar histórico' : 'Últimos atendimentos'}
                        </button>
                        {expandido && <HistoricoCliente estado={historicosClientes[telefone]} />}
                      </div>
                    );
                  })()}
                </article>
              ))}
            </div>
          )}
        </div>
      )}

      {aba === 'produtos' && (
        <AbaProdutos apiFetch={apiFetch} API={API} formatarMoeda={formatarMoeda} msg={msg} setMsg={setMsg} />
      )}

      {aba === 'vendas' && (
        <AbaVendas
          apiFetch={apiFetch}
          API={API}
          formatarMoeda={formatarMoeda}
          msg={msg}
          setMsg={setMsg}
          dataVenda={dataFiltro}
          setDataVenda={setDataFiltro}
        />
      )}

      {aba === 'confirmacoes' && (
        <section style={{ padding: 12 }} aria-labelledby="confirmacoes-titulo">
          <h1 id="confirmacoes-titulo">Agendamentos aguardando confirmação</h1>
          {erroConfirmacoes && <p role="alert">{erroConfirmacoes}</p>}
          {carregandoConfirmacoes && <p>Carregando confirmações...</p>}
          {!carregandoConfirmacoes && !erroConfirmacoes && confirmacoes.length === 0 && (
            <p>Nenhum agendamento aguardando confirmação.</p>
          )}
          {confirmacoes.map(item => (
            <article key={item._id} className="appointment-item">
              <div className="top">
                <span className="prof">{item.nomeCliente}</span>
                <span className="time">{item.data} · {item.horario}</span>
              </div>
              <div className="cliente">
                {item.servico?.nome} · {item.profissional?.nome}
              </div>
              <div className="appointment-actions">
                <button
                  type="button"
                  className="appointment-primary-button"
                  disabled={confirmacaoEmAtualizacao === item._id}
                  onClick={() => atualizarConfirmacao(item, 'confirmar')}
                >
                  Confirmar
                </button>
                <button
                  type="button"
                  disabled={confirmacaoEmAtualizacao === item._id}
                  onClick={() => atualizarConfirmacao(item, 'cancelar')}
                >
                  Cancelar
                </button>
              </div>
            </article>
          ))}
        </section>
      )}

      {aba === 'balanco' && (
        <section style={{ padding: 12 }} aria-labelledby="relatorio-titulo">
          <h1 id="relatorio-titulo">Relatório de serviços finalizados</h1>
          <div className="manual-form-grid">
            <label>
              <span>De</span>
              <input type="date" value={inicioBalanco} onChange={e => setInicioBalanco(e.target.value)} />
            </label>
            <label>
              <span>Até</span>
              <input type="date" value={fimBalanco} onChange={e => setFimBalanco(e.target.value)} />
            </label>
            {isAdmin && (
              <label>
                <span>Profissional</span>
                <select value={profissionalBalanco} onChange={e => setProfissionalBalanco(e.target.value)}>
                  <option value="">Todos</option>
                  {profissionais.map(item => <option key={item._id} value={item._id}>{item.nome}</option>)}
                </select>
              </label>
            )}
            <label>
              <span>Serviço</span>
              <select value={servicoBalanco} onChange={e => setServicoBalanco(e.target.value)}>
                <option value="">Todos</option>
                {servicos.map(item => <option key={item._id} value={item._id}>{item.nome}</option>)}
              </select>
            </label>
          </div>
          {carregandoBalanco && <p role="status">Carregando relatório...</p>}
          {!carregandoBalanco && balanco && (
            <>
              <p>
                Período: {balanco.periodo.inicio} a {balanco.periodo.fim} · {balanco.resumo.quantidade} atendimentos
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, margin: '16px 0' }}>
                <div className="appointment-item">
                  <div className="cliente">Total de serviços</div>
                  <strong>{formatarMoeda(balanco.resumo.totalServicos)}</strong>
                </div>
                <div className="appointment-item">
                  <div className="cliente">Comissões</div>
                  <strong>{formatarMoeda(balanco.resumo.totalComissao)}</strong>
                </div>
                <div className="appointment-item">
                  <div className="cliente">Parte do salão</div>
                  <strong>{formatarMoeda(balanco.resumo.totalSalao)}</strong>
                </div>
                <div className="appointment-item">
                  <div className="cliente">Vendas</div>
                  <strong>{formatarMoeda(balanco.resumo.totalVendas)}</strong>
                </div>
                <div className="appointment-item">
                  <div className="cliente">Total geral</div>
                  <strong>{formatarMoeda(balanco.resumo.totalGeral)}</strong>
                </div>
              </div>
              <p>O filtro de serviço afeta os atendimentos; as vendas seguem somente o período e o profissional selecionados.</p>
              <h2>Por profissional</h2>
              {balanco.porProfissional.map(item => (
                <div key={item.id} className="appointment-item">
                  <div className="top"><span className="prof">{item.nome}</span><span className="time">{formatarMoeda(item.total)}</span></div>
                  <div className="cliente">{item.quantidade} atendimentos · comissão {formatarMoeda(item.comissao)}</div>
                </div>
              ))}
              <h2>Por serviço</h2>
              {balanco.porServico.map(item => (
                <div key={item.id} className="appointment-item">
                  <div className="top"><span className="prof">{item.nome}</span><span className="time">{formatarMoeda(item.total)}</span></div>
                  <div className="cliente">{item.quantidade} atendimentos</div>
                </div>
              ))}
              <h2>Atendimentos</h2>
              {balanco.agendamentos.map(item => (
                <div key={item._id} className="appointment-item">
                  <div className="top"><span className="prof">{item.data} · {item.horario}</span><span className="time">{formatarMoeda(item.valor)}</span></div>
                  <div className="cliente">{item.servico} · {item.profissional} · comissão {formatarMoeda(item.comissao)}</div>
                </div>
              ))}
              <h2>Vendas por produto</h2>
              {balanco.porProduto.map(item => (
                <div key={item.produto} className="appointment-item">
                  <div className="top"><span className="prof">{item.produto}</span><span className="time">{formatarMoeda(item.total)}</span></div>
                  <div className="cliente">{item.quantidade} unidades</div>
                </div>
              ))}
              <h2>Vendas</h2>
              {balanco.vendas.map(item => (
                <div key={item._id} className="appointment-item">
                  <div className="top"><span className="prof">{item.data} · {item.nomeCliente || 'Avulso'}</span><span className="time">{formatarMoeda(item.total)}</span></div>
                  <div className="cliente">{item.itens.map(produto => `${produto.quantidade}x ${produto.nome}`).join(' · ')}</div>
                </div>
              ))}
            </>
          )}
        </section>
      )}

      {aba === 'profissionais' && (
        <div style={{ padding: 12 }}>
          <form onSubmit={async e => {
            e.preventDefault();
            try {
              if (editandoProf) await apiFetch(`${API}/profissionais/${editandoProf._id}`, { method: 'PUT', body: JSON.stringify(formProf) });
              else await apiFetch(`${API}/profissionais`, { method: 'POST', body: JSON.stringify(formProf) });
              setFormProf(formProfissionalVazio);
              setEditandoProf(null);
              setMsg('Salvo!');
              const d = await apiFetch(`${API}/profissionais`); setProfissionais(Array.isArray(d) ? d : []);
            } catch (err) { alert(err.message); }
          }} className="professional-form">
            <h3>{editandoProf ? 'Editar profissional' : 'Adicionar profissional'}</h3>
            <label>
              <span>Nome</span>
              <input value={formProf.nome} onChange={e => setFormProf({ ...formProf, nome: e.target.value })} required />
            </label>
            <label>
              <span>Foto por URL</span>
              <input type="url" value={formProf.foto} onChange={e => setFormProf({ ...formProf, foto: e.target.value })} placeholder="https://exemplo.com/foto.jpg" />
            </label>
            {formProf.foto.trim() && (
              <div className="professional-photo-preview">
                <AvatarProfissional nome={formProf.nome} foto={formProf.foto.trim()} />
                <span>Prévia da foto</span>
              </div>
            )}
            <label>
              <span>Especialidade</span>
              <input value={formProf.especialidade} onChange={e => setFormProf({ ...formProf, especialidade: e.target.value })} placeholder="Ex.: Barbeiro" />
            </label>
            <label>
              <span>Bio <small>{formProf.bio.length}/120</small></span>
              <textarea value={formProf.bio} onChange={e => setFormProf({ ...formProf, bio: e.target.value.slice(0, 120) })} maxLength={120} rows={3} placeholder="Uma breve apresentação profissional" />
            </label>
            <label>
              <span>Telefone</span>
              <input type="tel" value={formProf.telefone} onChange={e => setFormProf({ ...formProf, telefone: e.target.value })} />
            </label>
            <label>
              <span>Chave PIX</span>
              <input value={formProf.chavePix} onChange={e => setFormProf({ ...formProf, chavePix: e.target.value })} />
            </label>
            <div className="professional-form-actions">
              <button type="submit">{editandoProf ? 'Atualizar profissional' : 'Adicionar profissional'}</button>
              {editandoProf && (
                <button type="button" className="professional-form-cancel" onClick={() => {
                  setEditandoProf(null);
                  setFormProf(formProfissionalVazio);
                }}>Cancelar edição</button>
              )}
            </div>
          </form>

          {isAdmin && (
            <form onSubmit={salvarAcesso} style={{ background: '#eef6ff', padding: 16, borderRadius: 12, marginBottom: 16 }}>
              <h3 style={{ fontSize: 15, marginBottom: 12 }}>Cadastrar login do profissional</h3>
              <select
                value={formAcesso.profissionalId}
                onChange={e => {
                  const id = e.target.value;
                  const p = profissionais.find(x => x._id === id);
                  setFormAcesso({
                    profissionalId: id,
                    email: p?.emailAcesso || '',
                    senha: ''
                  });
                }}
                required
                style={{ width: '100%', padding: 12, marginBottom: 8, borderRadius: 8, border: '1px solid #ddd' }}
              >
                <option value="">Selecione o profissional...</option>
                {profissionais.map(p => (
                  <option key={p._id} value={p._id}>{p.nome}{p.temAcesso ? ' (já tem acesso)' : ''}</option>
                ))}
              </select>
              <input
                type="email"
                placeholder="E-mail de login"
                value={formAcesso.email}
                onChange={e => setFormAcesso({ ...formAcesso, email: e.target.value })}
                required
                style={{ width: '100%', padding: 12, marginBottom: 8, borderRadius: 8, border: '1px solid #ddd' }}
              />
              <input
                type="password"
                placeholder="Senha (m�n. 8 caracteres)"
                value={formAcesso.senha}
                onChange={e => setFormAcesso({ ...formAcesso, senha: e.target.value })}
                required
                minLength={8}
                style={{ width: '100%', padding: 12, marginBottom: 8, borderRadius: 8, border: '1px solid #ddd' }}
              />
              <button type="submit" style={{ width: '100%', padding: 12, background: '#1565c0', color: '#fff', border: 'none', borderRadius: 8, fontWeight: 600 }}>
                Salvar acesso
              </button>
            </form>
          )}

          {profissionais.map(p => (
            <div key={p._id} className="team-professional-card">
              <AvatarProfissional nome={p.nome} foto={p.foto} />
              <div className="team-professional-info">
                <strong>{p.nome}</strong>
                <span>{p.especialidade || p.descricao || 'Especialidade não informada'}</span>
                {p.bio && <p>{p.bio}</p>}
                {isAdmin && (
                  <small>
                    {p.temAcesso
                      ? `Login: ${p.emailAcesso || 'cadastrado'}`
                      : 'Sem login cadastrado'}
                  </small>
                )}
              </div>
              <div className="actions">
                <button className="whats-btn" onClick={() => {
                  setEditandoProf(p);
                  setFormProf({
                    nome: p.nome || '',
                    foto: p.foto || '',
                    especialidade: p.especialidade || p.descricao || '',
                    bio: p.bio || '',
                    telefone: p.telefone || '',
                    chavePix: p.chavePix || ''
                  });
                }}>Editar</button>
                {isAdmin && p.temAcesso && (
                  <button className="cancel-btn" onClick={() => removerAcesso(p)}>Remover login</button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {aba === 'servicos' && (
        <div style={{ padding: 12 }}>
          <form onSubmit={async e => {
            e.preventDefault();
            const dados = { ...formServ, duracao: Number(formServ.duracao), preco: Number(formServ.preco) };
            try {
              if (editandoServ) await apiFetch(`${API}/servicos/${editandoServ._id}`, { method: 'PUT', body: JSON.stringify(dados) });
              else await apiFetch(`${API}/servicos`, { method: 'POST', body: JSON.stringify(dados) });
              setFormServ({ nome: '', duracao: '', preco: '' });
              setEditandoServ(null);
              setMsg('Salvo!');
              const d = await apiFetch(`${API}/servicos`); setServicos(Array.isArray(d) ? d : []);
            } catch (err) { alert(err.message); }
          }} style={{ background: '#fafafa', padding: 16, borderRadius: 12, marginBottom: 16 }}>
            <input placeholder="Nome" value={formServ.nome} onChange={e => setFormServ({ ...formServ, nome: e.target.value })} required style={{ width: '100%', padding: 12, marginBottom: 8, borderRadius: 8, border: '1px solid #ddd' }} />
            <input type="number" placeholder="Duração min" value={formServ.duracao} onChange={e => setFormServ({ ...formServ, duracao: e.target.value })} required style={{ width: '100%', padding: 12, marginBottom: 8, borderRadius: 8, border: '1px solid #ddd' }} />
            <input type="number" step="0.01" placeholder="Preço" value={formServ.preco} onChange={e => setFormServ({ ...formServ, preco: e.target.value })} required style={{ width: '100%', padding: 12, marginBottom: 8, borderRadius: 8, border: '1px solid #ddd' }} />
            <button type="submit" style={{ width: '100%', padding: 12, background: '#2d2d2d', color: '#fff', border: 'none', borderRadius: 8 }}>{editandoServ ? 'Atualizar' : 'Adicionar'}</button>
          </form>
          {servicos.map(s => (
            <div key={s._id} className="appointment-item">
              <div className="top"><span className="prof">{s.nome}</span><span className="time">{formatarMoeda(s.preco)}</span></div>
              <div className="actions">
                <button className="whats-btn" onClick={() => { setEditandoServ(s); setFormServ({ nome: s.nome, duracao: s.duracao || s.duracaoMinutos, preco: s.preco }); }}>Editar</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {aba === 'bloqueios' && (
        <div style={{ padding: 12 }}>
          {bloqueios.length === 0 ? <p style={{ textAlign: 'center', color: '#999' }}>Nenhum bloqueio.</p> : bloqueios.map(b => (
            <div key={b._id} className="appointment-item" style={{ borderLeftColor: '#c62828' }}>
              <div className="top"><span className="prof">{b.profissional}</span></div>
              <div className="cliente">{b.tipo === 'data' ? b.data : `Dia ${b.diaSemana}`}</div>
              <div className="actions">
                <button className="cancel-btn" onClick={async () => {
                  if (!confirm('Remover?')) return;
                  try { await apiFetch(`${API}/bloqueios/${b._id}`, { method: 'DELETE' }); const d = await apiFetch(`${API}/bloqueios`); setBloqueios(Array.isArray(d) ? d : []); }
                  catch (e) { alert(e.message); }
                }}>Remover</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </main>
  );
}
