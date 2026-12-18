import { useEffect, useState } from 'react';

const campo = {
  width: '100%', padding: 12, marginBottom: 8, borderRadius: 8,
  border: '1px solid #ddd', boxSizing: 'border-box'
};

const formatarData = valor => {
  if (!valor) return '—';
  const data = new Date(valor);
  return Number.isNaN(data.getTime()) ? '—' : data.toLocaleDateString('pt-BR');
};

// Seção do admin: gerar, listar e revogar chaves Muse dos profissionais.
// A chave completa só existe em memória nesta tela, uma única vez após gerar:
// nunca é salva em localStorage e some ao fechar/recarregar.
export function SecaoChavesMuse({ apiFetch, API, profissionais, setMsg }) {
  const ativos = (profissionais || []).filter(p => p.ativo !== false);
  const [profissionalId, setProfissionalId] = useState('');
  const [nomeChave, setNomeChave] = useState('');
  const [validadeDias, setValidadeDias] = useState(180);
  const [chaves, setChaves] = useState([]);
  const [chaveNova, setChaveNova] = useState('');
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState('');
  const [confirmandoRevogar, setConfirmandoRevogar] = useState('');
  const [revogando, setRevogando] = useState('');

  const carregarChaves = async id => {
    if (!id) { setChaves([]); return; }
    try {
      const dados = await apiFetch(
        `${API}/admin/muse-chaves?profissionalId=${encodeURIComponent(id)}`);
      setChaves(Array.isArray(dados) ? dados : []);
      setErro('');
    } catch (e) {
      setErro(e.message || 'Não foi possível listar as chaves Muse.');
    }
  };

  useEffect(() => { carregarChaves(profissionalId); }, [profissionalId]);

  const gerarChave = async e => {
    e.preventDefault();
    if (!profissionalId) { alert('Selecione o profissional'); return; }
    const dias = Number(validadeDias);
    if (!Number.isFinite(dias) || dias < 1 || dias > 730) {
      alert('Validade deve estar entre 1 e 730 dias.');
      return;
    }
    const profissional = ativos.find(p => p._id === profissionalId);
    setGerando(true);
    setErro('');
    try {
      const dados = await apiFetch(`${API}/admin/muse-chaves`, {
        method: 'POST',
        body: JSON.stringify({
          profissionalId,
          nome: nomeChave.trim() || `Muse de ${profissional?.nome || 'profissional'}`,
          validadeDias: dias
        })
      });
      setChaveNova(dados.chaveCompleta || '');
      setNomeChave('');
      setMsg('Chave Muse gerada. Copie agora: ela não será mostrada de novo.');
      await carregarChaves(profissionalId);
    } catch (err) {
      setErro(err.message || 'Não foi possível gerar a chave Muse.');
    } finally {
      setGerando(false);
    }
  };

  const copiarChave = async () => {
    try {
      await navigator.clipboard.writeText(chaveNova);
      setMsg('Chave Muse copiada. Cole no cofre da Muse do profissional.');
    } catch (e) {
      alert('Não foi possível copiar automaticamente. Selecione a chave e copie manualmente.');
    }
  };

  const revogarChave = async chave => {
    setConfirmandoRevogar('');
    setRevogando(chave._id);
    try {
      await apiFetch(`${API}/admin/muse-chaves/${chave._id}`, { method: 'DELETE' });
      setMsg('Chave Muse revogada.');
      await carregarChaves(profissionalId);
    } catch (err) {
      setErro(err.message || 'Não foi possível revogar a chave Muse.');
    } finally {
      setRevogando('');
    }
  };

  return (
    <div style={{ background: '#fff8e1', padding: 16, borderRadius: 12, marginBottom: 16 }}>
      <h3 style={{ fontSize: 15, marginBottom: 8 }}>Chaves Muse</h3>
      <p style={{ fontSize: 13, color: '#555', marginTop: 0 }}>
        Uma chave por profissional, para a Muse dele gerenciar só a própria agenda.
        A chave completa aparece uma única vez ao gerar.
      </p>
      {erro && <div className="appointments-error" role="alert">{erro}</div>}
      <form onSubmit={gerarChave}>
        <select
          value={profissionalId}
          onChange={e => { setProfissionalId(e.target.value); setChaveNova(''); setConfirmandoRevogar(''); }}
          required
          style={campo}
          aria-label="Profissional da chave Muse"
        >
          <option value="">Selecione o profissional...</option>
          {ativos.map(p => (
            <option key={p._id} value={p._id}>{p.nome}</option>
          ))}
        </select>
        <input
          placeholder="Nome da chave (ex.: Muse do Denis)"
          value={nomeChave}
          onChange={e => setNomeChave(e.target.value)}
          maxLength={80}
          style={campo}
        />
        <label style={{ fontSize: 13, color: '#555' }}>
          Validade (dias)
          <input
            type="number" min="1" max="730" value={validadeDias}
            onChange={e => setValidadeDias(e.target.value)}
            required
            style={campo}
          />
        </label>
        <button
          type="submit" disabled={gerando}
          style={{
            width: '100%', padding: 12, background: '#6a1b9a', color: '#fff',
            border: 'none', borderRadius: 8, fontWeight: 600
          }}
        >
          {gerando ? 'Gerando...' : 'Gerar chave Muse'}
        </button>
      </form>

      {chaveNova && (
        <div style={{
          background: '#fff', border: '2px solid #c62828', borderRadius: 10,
          padding: 12, marginTop: 12
        }}>
          <strong style={{ color: '#c62828' }}>
            Copie agora: esta chave não será mostrada de novo.
          </strong>
          <p style={{ fontSize: 13, color: '#555' }}>
            Guarde no cofre de credenciais da Muse do profissional.
            Nunca envie por chat ou WhatsApp.
          </p>
          <code style={{
            display: 'block', wordBreak: 'break-all', background: '#f5f5f5',
            padding: 10, borderRadius: 8, fontSize: 13, marginBottom: 8
          }}>{chaveNova}</code>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={copiarChave}>Copiar chave</button>
            <button type="button" onClick={() => setChaveNova('')}>
              Já guardei, esconder
            </button>
          </div>
        </div>
      )}

      {profissionalId && (
        <div style={{ marginTop: 14 }}>
          <strong style={{ fontSize: 14 }}>Chaves deste profissional</strong>
          {chaves.length === 0 && (
            <p style={{ fontSize: 13, color: '#777' }}>Nenhuma chave gerada ainda.</p>
          )}
          {chaves.map(chave => {
            const revogada = Boolean(chave.revogadaEm);
            const expirada = !revogada && chave.expiraEm
              && new Date(chave.expiraEm).getTime() < Date.now();
            return (
              <div key={chave._id} style={{
                background: '#fff', borderRadius: 10, padding: 12, marginTop: 8,
                opacity: revogada || expirada ? 0.65 : 1
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <strong style={{ fontSize: 14 }}>{chave.nome}</strong>
                  <span style={{ fontSize: 12, fontWeight: 700 }}>
                    {revogada ? 'Revogada' : expirada ? 'Expirada' : 'Ativa'}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: '#555', marginTop: 4 }}>
                  Prefixo: {chave.prefixo}… · Criada em {formatarData(chave.createdAt)}
                  {' '}· Validade até {formatarData(chave.expiraEm)}
                  {revogada && ` · Revogada em ${formatarData(chave.revogadaEm)}`}
                </div>
                {!revogada && confirmandoRevogar !== chave._id && (
                  <button
                    type="button" className="cancel-btn"
                    style={{ marginTop: 8 }}
                    disabled={revogando === chave._id}
                    onClick={() => setConfirmandoRevogar(chave._id)}
                  >
                    {revogando === chave._id ? 'Revogando...' : 'Revogar chave'}
                  </button>
                )}
                {!revogada && confirmandoRevogar === chave._id && (
                  <div
                    role="alert"
                    style={{
                      background: '#fff3e0', border: '1px solid #e65100',
                      borderRadius: 10, padding: 12, marginTop: 8
                    }}
                  >
                    <p style={{ fontSize: 13, color: '#4e342e', margin: '0 0 8px' }}>
                      Revogar a chave "{chave.nome}" ({chave.prefixo}…)?
                      O acesso da Muse com essa chave para na hora.
                    </p>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button" className="cancel-btn"
                        disabled={revogando === chave._id}
                        onClick={() => revogarChave(chave)}
                      >
                        {revogando === chave._id ? 'Revogando...' : 'Confirmar revogação'}
                      </button>
                      <button
                        type="button"
                        disabled={revogando === chave._id}
                        onClick={() => setConfirmandoRevogar('')}
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
