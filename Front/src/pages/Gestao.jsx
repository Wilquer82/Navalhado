import { useEffect, useState } from 'react';

const dataLocalISO = d =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DIAS_SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const campo = { width: '100%', padding: 10, borderRadius: 8, border: '1px solid #ddd', marginBottom: 10 };
const cartao = { background: '#f5f5f5', borderRadius: 12, padding: 14 };

// Aba do dono (admin): relatórios, exportação CSV e política anti-falta.
export function AbaGestao({ apiFetch, API, token, formatarMoeda, setMsg }) {
  const [periodo, setPeriodo] = useState('mes');
  const [dataRef, setDataRef] = useState(() => dataLocalISO(new Date()));
  const [relatorio, setRelatorio] = useState(null);
  const [erro, setErro] = useState('');
  const [de, setDe] = useState(() => {
    const d = new Date(); d.setDate(1); return dataLocalISO(d);
  });
  const [ate, setAte] = useState(() => dataLocalISO(new Date()));
  const [politica, setPolitica] = useState(null);
  const [salvandoPolitica, setSalvandoPolitica] = useState(false);

  const carregarRelatorio = async () => {
    try {
      const dados = await apiFetch(
        `${API}/admin/relatorios?periodo=${periodo}&data=${encodeURIComponent(dataRef)}`);
      setRelatorio(dados);
      setErro('');
    } catch (e) {
      setErro(e.message || 'Não foi possível carregar o relatório.');
    }
  };

  useEffect(() => { carregarRelatorio(); }, [periodo, dataRef]);
  useEffect(() => {
    apiFetch(`${API}/configuracao`)
      .then(d => setPolitica(d?.politicaAntiFalta || null))
      .catch(() => setPolitica(null));
  }, []);

  const baixarCsv = async tipo => {
    try {
      const res = await fetch(
        `${API}/admin/exportar/${tipo}?de=${encodeURIComponent(de)}&ate=${encodeURIComponent(ate)}`,
        { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) {
        const dado = await res.json().catch(() => null);
        throw new Error(dado?.erro || `Erro (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `navalhado-${tipo}-${de}-a-${ate}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      setMsg(`Exportação de ${tipo} baixada.`);
    } catch (e) {
      setErro(e.message || 'Não foi possível exportar.');
    }
  };

  const salvarPolitica = async e => {
    e.preventDefault();
    if (!politica) return;
    setSalvandoPolitica(true);
    try {
      const dados = await apiFetch(`${API}/configuracao`, {
        method: 'PUT',
        body: JSON.stringify({ politicaAntiFalta: politica })
      });
      setPolitica(dados.politicaAntiFalta);
      setMsg('Política anti-falta salva.');
    } catch (err) {
      setErro(err.message || 'Não foi possível salvar a política.');
    } finally {
      setSalvandoPolitica(false);
    }
  };

  const atualizarPolitica = (campoNome, valor) =>
    setPolitica(atual => ({ ...atual, [campoNome]: valor }));
  const atualizarSeletivo = (campoNome, valor) =>
    setPolitica(atual => ({
      ...atual,
      sinalSeletivo: { ...atual.sinalSeletivo, [campoNome]: valor }
    }));
  const alternarDiaPico = dia => {
    const dias = politica.sinalSeletivo.diasSemanaPico || [];
    atualizarSeletivo('diasSemanaPico',
      dias.includes(dia) ? dias.filter(d => d !== dia) : [...dias, dia].sort());
  };

  return (
    <div style={{ padding: 12 }}>
      <div className="section-title">Relatório do dono</div>
      {erro && <div className="appointments-error" role="alert">{erro}</div>}
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <select value={periodo} onChange={e => setPeriodo(e.target.value)} style={{ ...campo, marginBottom: 0 }}>
          <option value="dia">Dia</option>
          <option value="semana">Semana</option>
          <option value="mes">Mês</option>
        </select>
        <input type="date" value={dataRef} onChange={e => setDataRef(e.target.value)}
          style={{ ...campo, marginBottom: 0 }} />
      </div>
      {relatorio && (
        <>
          <p style={{ fontSize: 13, color: '#555' }}>
            {relatorio.periodo.de} a {relatorio.periodo.ate}
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 16 }}>
            <div style={{ ...cartao, background: '#e8f5e9', gridColumn: '1 / -1' }}>
              <div style={{ fontSize: 12, color: '#2e7d32' }}>Faturamento (comandas fechadas)</div>
              <div style={{ fontSize: 22, fontWeight: 700, color: '#1b5e20' }}>
                {formatarMoeda(relatorio.faturamentoTotal)}
              </div>
              <div style={{ fontSize: 12, color: '#555' }}>
                Comissão total: {formatarMoeda(relatorio.comissaoTotal)}
              </div>
            </div>
            <div style={cartao}>
              <div style={{ fontSize: 12, color: '#666' }}>Atendimentos</div>
              <div style={{ fontSize: 18, fontWeight: 700 }}>{relatorio.atendimentos}</div>
            </div>
            <div style={cartao}>
              <div style={{ fontSize: 12, color: '#666' }}>Faltas / cancelamentos</div>
              <div style={{ fontSize: 18, fontWeight: 700 }}>
                {relatorio.faltas} / {relatorio.cancelamentos}
              </div>
            </div>
          </div>
          <div className="section-title">Por profissional</div>
          {(relatorio.porProfissional || []).map(p => (
            <div key={p.profissionalId} className="appointment-item">
              <div className="top">
                <span className="prof">{p.nome || 'Profissional'}</span>
                <span className="time">{formatarMoeda(p.faturamento)}</span>
              </div>
              <div className="cliente">
                {p.atendimentos} atendimento(s) · comissão {formatarMoeda(p.comissao)}
              </div>
            </div>
          ))}
          <div className="section-title">Por serviço</div>
          {(relatorio.porServico || []).map(s => (
            <div key={s.nome} className="appointment-item">
              <div className="top"><span className="prof">{s.nome}</span>
                <span className="time">{formatarMoeda(s.faturamento)}</span></div>
              <div className="cliente">{s.quantidade}x</div>
            </div>
          ))}
          <div className="section-title">
            Clientes sem voltar há 45+ dias ({(relatorio.clientesSemVoltar || []).length})
          </div>
          {(relatorio.clientesSemVoltar || []).slice(0, 10).map(c => (
            <div key={c.telefone} className="appointment-item">
              <div className="top"><span className="prof">{c.nome}</span>
                <span className="time">{c.diasSemVoltar} dias</span></div>
              <div className="cliente">Última visita: {c.ultimaVisita}</div>
            </div>
          ))}
        </>
      )}

      <div className="section-title">Exportar CSV (seus dados, sem ficar refém)</div>
      <div style={{ display: 'flex', gap: 8 }}>
        <input type="date" value={de} onChange={e => setDe(e.target.value)} style={campo} aria-label="De" />
        <input type="date" value={ate} onChange={e => setAte(e.target.value)} style={campo} aria-label="Até" />
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 20 }}>
        <button onClick={() => baixarCsv('clientes')}>Clientes</button>
        <button onClick={() => baixarCsv('agendamentos')}>Agendamentos</button>
        <button onClick={() => baixarCsv('financeiro')}>Financeiro/comandas</button>
      </div>

      <div className="section-title">Política anti-falta</div>
      {!politica && <p style={{ color: '#888' }}>Carregando configuração...</p>}
      {politica && (
        <form onSubmit={salvarPolitica}>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
            <input type="checkbox" checked={politica.ativa}
              onChange={e => atualizarPolitica('ativa', e.target.checked)} />
            Ativar política (desligada = sinal só opcional, como hoje)
          </label>
          <label>Antecedência mínima de cancelamento (horas)
            <input type="number" min="0" max="168" value={politica.antecedenciaCancelamentoHoras}
              onChange={e => atualizarPolitica('antecedenciaCancelamentoHoras', Number(e.target.value))}
              style={campo} />
          </label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
            <input type="checkbox" checked={politica.sinalSeletivo.horarioPico}
              onChange={e => atualizarSeletivo('horarioPico', e.target.checked)} />
            Sinal obrigatório em horário de pico
          </label>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
            {DIAS_SEMANA.map((nome, dia) => (
              <button type="button" key={nome} onClick={() => alternarDiaPico(dia)}
                style={{
                  padding: '6px 10px', borderRadius: 16,
                  background: (politica.sinalSeletivo.diasSemanaPico || []).includes(dia) ? '#1b5e20' : '#eee',
                  color: (politica.sinalSeletivo.diasSemanaPico || []).includes(dia) ? '#fff' : '#333',
                  border: 'none'
                }}>
                {nome}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <label style={{ flex: 1 }}>Pico das
              <input type="time" value={politica.sinalSeletivo.horaPicoInicio}
                onChange={e => atualizarSeletivo('horaPicoInicio', e.target.value)} style={campo} />
            </label>
            <label style={{ flex: 1 }}>às
              <input type="time" value={politica.sinalSeletivo.horaPicoFim}
                onChange={e => atualizarSeletivo('horaPicoFim', e.target.value)} style={campo} />
            </label>
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 10 }}>
            <input type="checkbox" checked={politica.sinalSeletivo.clienteComFaltaAnterior}
              onChange={e => atualizarSeletivo('clienteComFaltaAnterior', e.target.checked)} />
            Sinal obrigatório para cliente com falta anterior
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <label style={{ flex: 1 }}>Sinal (% do serviço)
              <input type="number" min="0" max="100" value={politica.sinalPercentual}
                onChange={e => atualizarPolitica('sinalPercentual', Number(e.target.value))} style={campo} />
            </label>
            <label style={{ flex: 1 }}>Ou valor fixo R$ (0 = usar %)
              <input type="number" min="0" step="0.01" value={politica.sinalValorFixo}
                onChange={e => atualizarPolitica('sinalValorFixo', Number(e.target.value))} style={campo} />
            </label>
            <label style={{ flex: 1 }}>Desconto do sinal (%)
              <input type="number" min="0" max="100" value={politica.descontoSinalPercentual}
                onChange={e => atualizarPolitica('descontoSinalPercentual', Number(e.target.value))} style={campo} />
            </label>
          </div>
          <label>Texto de reembolso (mostrado ao cliente antes de confirmar)
            <textarea value={politica.textoReembolso} maxLength={500} rows={3}
              onChange={e => atualizarPolitica('textoReembolso', e.target.value)} style={campo} />
          </label>
          <button type="submit" disabled={salvandoPolitica}>
            {salvandoPolitica ? 'Salvando...' : 'Salvar política'}
          </button>
        </form>
      )}
    </div>
  );
}

// Modal mínimo para fechar a comanda ao finalizar o atendimento.
export function ModalComanda({ agendamento, apiFetch, API, formatarMoeda, onFechar, onConcluido }) {
  const [formaPagamento, setFormaPagamento] = useState('pix');
  const [desconto, setDesconto] = useState('');
  const [produtos, setProdutos] = useState([]);
  const [produtoId, setProdutoId] = useState('');
  const [quantidade, setQuantidade] = useState(1);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  useEffect(() => {
    apiFetch(`${API}/produtos`)
      .then(d => setProdutos(Array.isArray(d) ? d.filter(p => p.ativo !== false) : []))
      .catch(() => setProdutos([]));
  }, []);

  if (!agendamento) return null;
  const valorServico = Number(agendamento.pagamento?.valorFinal ?? agendamento.servico?.preco ?? 0);
  const produto = produtos.find(p => String(p._id) === produtoId);
  const totalEstimado = valorServico
    + (produto ? Number(produto.preco) * Number(quantidade || 0) : 0)
    - Number(desconto || 0);

  const fechar = async e => {
    e.preventDefault();
    setSalvando(true);
    setErro('');
    try {
      const dados = await apiFetch(`${API}/agendamentos/${agendamento._id}/finalizar`, {
        method: 'POST',
        body: JSON.stringify({
          formaPagamento,
          desconto: Number(desconto || 0),
          produtos: produtoId ? [{ produtoId, quantidade: Number(quantidade) }] : []
        })
      });
      onConcluido(dados);
    } catch (err) {
      setErro(err.message || 'Não foi possível fechar a comanda.');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: 16
    }}>
      <form onSubmit={fechar} style={{
        background: '#fff', borderRadius: 16, padding: 20, width: '100%', maxWidth: 420,
        maxHeight: '90vh', overflowY: 'auto'
      }}>
        <h3 style={{ marginTop: 0 }}>Fechar comanda</h3>
        <p style={{ fontSize: 14, color: '#555' }}>
          {agendamento.nomeCliente} · {agendamento.servico?.nome || 'Serviço'} · {formatarMoeda(valorServico)}
        </p>
        {erro && <div className="appointments-error" role="alert">{erro}</div>}
        <label>Forma de pagamento
          <select value={formaPagamento} onChange={e => setFormaPagamento(e.target.value)} style={campo}>
            <option value="pix">Pix</option>
            <option value="dinheiro">Dinheiro</option>
            <option value="cartao_credito">Cartão de crédito</option>
            <option value="cartao_debito">Cartão de débito</option>
            <option value="transferencia">Transferência</option>
            <option value="outro">Outro</option>
            <option value="nao_informado">Não informado</option>
          </select>
        </label>
        <label>Produto vendido junto (opcional)
          <select value={produtoId} onChange={e => setProdutoId(e.target.value)} style={campo}>
            <option value="">Nenhum</option>
            {produtos.map(p => (
              <option key={p._id} value={p._id}>{p.nome} — {formatarMoeda(p.preco)}</option>
            ))}
          </select>
        </label>
        {produtoId && (
          <label>Quantidade
            <input type="number" min="1" value={quantidade}
              onChange={e => setQuantidade(e.target.value)} style={campo} />
          </label>
        )}
        <label>Desconto R$ (opcional)
          <input type="number" min="0" step="0.01" value={desconto}
            onChange={e => setDesconto(e.target.value)} style={campo} />
        </label>
        <p style={{ fontWeight: 700 }}>Total estimado: {formatarMoeda(Math.max(0, totalEstimado))}</p>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="submit" disabled={salvando} style={{ flex: 1 }}>
            {salvando ? 'Fechando...' : 'Finalizar e fechar comanda'}
          </button>
          <button type="button" onClick={onFechar} disabled={salvando}>Voltar</button>
        </div>
      </form>
    </div>
  );
}
