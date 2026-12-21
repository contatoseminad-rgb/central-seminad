// v4.9: Fila de agentes. Quando chega uma mensagem, a Central chama o 1º agente da fila; se ele falhar
// (sem créditos, erro, demora) ou disser que não sabe, chama o próximo, até 3 agentes.
// Os agentes se conhecem pela Central (lista da equipe de agentes e notas por conversa) e aprendem com
// os aprendizados que o Diretor aprova.
import { arquivoJson, novoId } from './dados.js';
import { registrar } from './registro.js';
import { valorConexao } from './conexoes.js';

export const TIPOS_AGENTE = {
  claude_api: { nome: 'Claude (cérebro API da Central)', descricao: 'O atendente rápido de sempre, rodando dentro da Central com a chave do Claude de Conexões.' },
  claude_agente: { nome: 'Agente do Claude (Anthropic, Claude Console)', descricao: 'O agente criado no Claude Console (Implantações). A Central dispara a implantação na hora em que chega a mensagem; o agente responde pelo conector.' },
  openai_compat: { nome: 'Outra IA (ChatGPT, Gemini, Groq, DeepSeek, OpenRouter...)', descricao: 'Qualquer IA que aceite o formato do ChatGPT (chat completions com ferramentas). Usa a mesma base de conhecimento e as mesmas ferramentas da Central.' },
  webhook: { nome: 'Agente externo por webhook (n8n, Make, agente próprio)', descricao: 'A Central envia a conversa para um endereço seu e espera de volta a resposta em JSON: { "texto": "...", "encaminhar_ao_diretor": "...", "nao_sei": false }.' },
};

export const PROVEDORES = {
  openai: { nome: 'OpenAI (ChatGPT)', url: 'https://api.openai.com/v1', modelo: 'gpt-4o-mini', conexao: 'openai' },
  gemini: { nome: 'Google Gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai', modelo: 'gemini-2.5-flash', conexao: 'gemini' },
  groq: { nome: 'Groq', url: 'https://api.groq.com/openai/v1', modelo: 'llama-3.3-70b-versatile', conexao: 'groq' },
  deepseek: { nome: 'DeepSeek', url: 'https://api.deepseek.com/v1', modelo: 'deepseek-chat' },
  openrouter: { nome: 'OpenRouter', url: 'https://openrouter.ai/api/v1', modelo: 'openai/gpt-4o-mini' },
  outro: { nome: 'Outro (endereço próprio)', url: '', modelo: '' },
};

const MAX_AGENTES = 3;
const ANTHROPIC = 'https://api.anthropic.com/v1';
const BETA_AGENTES = 'managed-agents-2026-04-01';

const estado = arquivoJson('agentes', {
  fila: [], // [{ id, ativo, tipo, nome, aprende, modelo, deploymentId, provedor, url, chave, segredo }]
  minutosEncerrar: 20, // conversa encerrada depois de X minutos sem a pessoa responder
  esperaAgenteSegundos: 180, // quanto a Central espera o agente do Claude Console antes de chamar o próximo
  autoAprovar: false,
  aprendizados: [], // [{ id, texto, autor, contato, status: pendente|aprovado|recusado, criado }]
  notas: {}, // jid -> [{ autor, texto, quando }]
  donos: {}, // jid -> { agenteId, ate }
  execucoes: {}, // agenteId -> { sessao, disparo }
  uso: {}, // agenteId -> { dia, respostas, falhas, repasses, ultimoErro }
});

const hoje = () => new Date().toISOString().slice(0, 10);
const s = () => estado.get();

// ---------- Configuração ----------
function mascarar(v) {
  return v ? '••••' + String(v).slice(-4) : '';
}

export function filaAtiva() {
  return s().fila.filter((a) => a.ativo).slice(0, MAX_AGENTES);
}

export function agentePorId(id) {
  return s().fila.find((a) => a.id === id) || null;
}

export function configAgentes() {
  return { minutosEncerrar: s().minutosEncerrar, esperaAgenteSegundos: s().esperaAgenteSegundos, autoAprovar: !!s().autoAprovar };
}

export function painelAgentes() {
  const uso = s().uso;
  return {
    tipos: TIPOS_AGENTE,
    provedores: PROVEDORES,
    max: MAX_AGENTES,
    ...configAgentes(),
    fila: s().fila.map((a, i) => {
      const u = uso[a.id]?.dia === hoje() ? uso[a.id] : { respostas: 0, falhas: 0, repasses: 0 };
      return {
        ...a,
        posicao: i + 1,
        chave: '',
        chaveSalva: mascarar(a.chave),
        segredo: '',
        segredoSalvo: mascarar(a.segredo),
        usaChaveDeConexoes: !a.chave && !!chaveDoAgente(a),
        hoje: { respostas: u.respostas || 0, falhas: u.falhas || 0, repasses: u.repasses || 0 },
        ultimoErro: uso[a.id]?.ultimoErro || null,
      };
    }),
    aprendizados: [...s().aprendizados].reverse(),
  };
}

export function salvarAgentes(p = {}) {
  const st = s();
  if (Array.isArray(p.fila)) {
    if (p.fila.length > MAX_AGENTES) throw new Error(`A fila tem no máximo ${MAX_AGENTES} agentes.`);
    const nova = [];
    for (const item of p.fila) {
      if (!TIPOS_AGENTE[item.tipo]) throw new Error('Tipo de agente inválido.');
      const antigo = st.fila.find((a) => a.id === item.id) || {};
      const a = {
        id: antigo.id || novoId(),
        ativo: item.ativo !== false,
        tipo: item.tipo,
        nome: String(item.nome || TIPOS_AGENTE[item.tipo].nome).slice(0, 60),
        aprende: !!item.aprende,
        modelo: String(item.modelo || '').trim().slice(0, 100),
        deploymentId: String(item.deploymentId || '').trim().slice(0, 100),
        provedor: PROVEDORES[item.provedor] ? item.provedor : 'openai',
        url: String(item.url || '').trim().slice(0, 500),
        chave: typeof item.chave === 'string' && item.chave.trim() ? item.chave.trim().slice(0, 500) : item.apagarChave ? '' : antigo.chave || '',
        segredo: typeof item.segredo === 'string' && item.segredo.trim() ? item.segredo.trim().slice(0, 500) : item.apagarSegredo ? '' : antigo.segredo || '',
      };
      if (a.tipo === 'claude_agente' && a.deploymentId && !/^depl_[A-Za-z0-9]+$/.test(a.deploymentId)) throw new Error('O ID da implantação começa com depl_ (copie da página Implantações do Claude Console).');
      if (a.tipo === 'webhook' && a.url && !/^https:\/\//.test(a.url)) throw new Error('O endereço do webhook precisa começar com https://');
      if (a.tipo === 'openai_compat' && a.provedor === 'outro' && a.url && !/^https:\/\//.test(a.url)) throw new Error('O endereço da IA precisa começar com https://');
      nova.push(a);
    }
    st.fila = nova;
  }
  if (Number(p.minutosEncerrar) >= 1) st.minutosEncerrar = Math.min(Number(p.minutosEncerrar), 240);
  if (Number(p.esperaAgenteSegundos) >= 30) st.esperaAgenteSegundos = Math.min(Number(p.esperaAgenteSegundos), 900);
  if (typeof p.autoAprovar === 'boolean') st.autoAprovar = p.autoAprovar;
  estado.salvar();
  registrar('direcao', 'Fila de agentes salva', st.fila.map((a, i) => `${i + 1}. ${a.nome}${a.ativo ? '' : ' (desligado)'}`).join(' · '));
  return painelAgentes();
}

export function chaveDoAgente(a) {
  if (a.chave) return a.chave;
  if (a.tipo === 'claude_api' || a.tipo === 'claude_agente') return valorConexao('claude', 'chave');
  if (a.tipo === 'openai_compat') {
    const c = PROVEDORES[a.provedor]?.conexao;
    return c ? valorConexao(c, 'chave') : '';
  }
  return '';
}

// ---------- Uso e erros ----------
function usoDe(id) {
  const u = (s().uso[id] ||= {});
  if (u.dia !== hoje()) Object.assign(u, { dia: hoje(), respostas: 0, falhas: 0, repasses: 0 });
  return u;
}

export function contarResposta(id) {
  const u = usoDe(id);
  u.respostas += 1;
  u.ultimoErro = null;
  estado.salvar();
}

export function contarFalha(id, mensagem) {
  const u = usoDe(id);
  u.falhas += 1;
  u.ultimoErro = { quando: new Date().toISOString(), mensagem: String(mensagem).slice(0, 300) };
  estado.salvar();
}

export function contarRepasse(id) {
  usoDe(id).repasses += 1;
  estado.salvar();
}

// ---------- Dono da conversa (não larga a conversa até X minutos de silêncio) ----------
export function donoDaConversa(jid) {
  const d = s().donos[jid];
  if (!d) return null;
  if (d.ate < Date.now()) {
    delete s().donos[jid];
    estado.salvar();
    return null;
  }
  return agentePorId(d.agenteId) ? d : null;
}

export function assumirConversa(jid, agenteId) {
  s().donos[jid] = { agenteId, ate: Date.now() + s().minutosEncerrar * 60000 };
  estado.salvar();
}

export function soltarConversa(jid) {
  if (s().donos[jid]) {
    delete s().donos[jid];
    estado.salvar();
  }
}

// ---------- Notas entre agentes ----------
export function deixarNota(jid, autor, texto) {
  const t = String(texto || '').trim();
  if (!t) return;
  const lista = (s().notas[jid] ||= []);
  lista.push({ autor: String(autor).slice(0, 60), texto: t.slice(0, 1000), quando: new Date().toISOString() });
  if (lista.length > 10) lista.splice(0, lista.length - 10);
  estado.salvar();
}

export function notasDe(jid) {
  const corte = Date.now() - 7 * 24 * 3600e3;
  return (s().notas[jid] || []).filter((n) => new Date(n.quando).getTime() > corte);
}

// Texto que apresenta a equipe de agentes a um agente
export function apresentacaoDaEquipe(agenteId, comoPassar = 'use a ferramenta passar_ao_proximo_agente') {
  const fila = filaAtiva();
  if (fila.length < 2) return '';
  const pos = fila.findIndex((a) => a.id === agenteId);
  const linhas = fila.map((a, i) => `${i + 1}. ${a.nome} (${TIPOS_AGENTE[a.tipo].nome})${a.id === agenteId ? ' ← você' : ''}`);
  const regra =
    pos >= 0 && pos < fila.length - 1
      ? `Se você não souber responder com segurança, não invente: ${comoPassar}, deixando numa nota curta o que já descobriu, e a Central chama o próximo agente.`
      : 'Você é o último da fila: se não souber, encaminhe ao Diretor.';
  return `\n\nEQUIPE DE AGENTES DA CENTRAL (vocês trabalham juntos; a Central guarda as notas de cada um na conversa, em "notas dos agentes"):\n${linhas.join('\n')}\n${regra}\n`;
}

// ---------- Aprendizados ----------
export function proporAprendizado({ texto, autor, contato = null }) {
  const t = String(texto || '').trim();
  if (t.length < 10) return { erro: 'Escreva o aprendizado numa frase completa.' };
  const lista = s().aprendizados;
  if (lista.some((x) => x.texto.toLowerCase() === t.toLowerCase() && x.status !== 'recusado')) return { ok: true, repetido: true };
  const item = { id: novoId(), texto: t.slice(0, 600), autor: String(autor || 'Agente').slice(0, 60), contato, status: s().autoAprovar ? 'aprovado' : 'pendente', criado: new Date().toISOString() };
  lista.push(item);
  if (lista.length > 300) lista.splice(0, lista.length - 300);
  estado.salvar();
  registrar('direcao', item.status === 'aprovado' ? 'Aprendizado registrado' : 'Aprendizado para aprovar', item.texto.slice(0, 160), item.autor);
  return { ok: true, status: item.status };
}

export function mudarAprendizado(id, status, texto) {
  const a = s().aprendizados.find((x) => x.id === id);
  if (!a) throw new Error('Aprendizado não encontrado.');
  if (status === 'apagar') s().aprendizados = s().aprendizados.filter((x) => x.id !== id);
  else {
    if (!['aprovado', 'recusado', 'pendente'].includes(status)) throw new Error('Situação inválida.');
    a.status = status;
    if (typeof texto === 'string' && texto.trim()) a.texto = texto.trim().slice(0, 600);
  }
  estado.salvar();
  registrar('direcao', 'Aprendizado ' + (status === 'apagar' ? 'apagado' : status), a.texto.slice(0, 160));
  return painelAgentes();
}

export function aprendizadosAprovados() {
  return s().aprendizados.filter((a) => a.status === 'aprovado');
}

export function textoAprendizados() {
  const l = aprendizadosAprovados();
  return l.length ? `\n\nAPRENDIZADOS APROVADOS PELO DIRETOR (valem como parte da base de conhecimento):\n${l.map((a) => `- ${a.texto}`).join('\n')}` : '';
}

// ---------- Provedores ----------
async function comTempo(ms, fn) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fn(ctl.signal);
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`não respondeu em ${Math.round(ms / 1000)} segundos`);
    throw e;
  } finally {
    clearTimeout(t);
  }
}

function erroHttp(status, corpo, quem) {
  const msg = (typeof corpo === 'object' ? corpo?.error?.message || corpo?.message || corpo?.erro : corpo) || '';
  if (status === 401 || status === 403) return new Error(`${quem}: chave inválida ou sem permissão.`);
  if (status === 402 || /credit|balance|quota|insufficient/i.test(String(msg))) return new Error(`${quem}: sem créditos ou cota esgotada.`);
  if (status === 429) return new Error(`${quem}: limite de uso atingido (429).`);
  if (status === 404) return new Error(`${quem}: endereço, modelo ou implantação não encontrado (404).`);
  return new Error(`${quem}: erro ${status} ${String(msg).slice(0, 200)}`);
}

// Outra IA no formato do ChatGPT, com as mesmas ferramentas da Central
export async function responderComOpenAI(a, kit) {
  const p = PROVEDORES[a.provedor] || PROVEDORES.outro;
  const base = (a.provedor === 'outro' ? a.url : a.url || p.url).replace(/\/$/, '');
  const modelo = a.modelo || p.modelo;
  const chave = chaveDoAgente(a);
  if (!base || !modelo) throw new Error(`${a.nome}: falta o endereço ou o modelo.`);
  if (!chave) throw new Error(`${a.nome}: falta a chave da API.`);
  const tools = kit.ferramentas.map((f) => ({ type: 'function', function: { name: f.name, description: f.description, parameters: f.input_schema } }));
  const msgs = [{ role: 'system', content: kit.sistema }, ...kit.mensagens.map((m) => ({ role: m.role, content: m.content }))];
  for (let volta = 0; volta < 6; volta++) {
    const r = await comTempo(60000, (signal) =>
      fetch(`${base}/chat/completions`, {
        method: 'POST',
        signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${chave}` },
        body: JSON.stringify({ model: modelo, messages: msgs, ...(tools.length ? { tools } : {}), max_tokens: 700 }),
      })
    );
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw erroHttp(r.status, j, a.nome);
    const m = j.choices?.[0]?.message;
    if (!m) throw new Error(`${a.nome}: resposta vazia.`);
    const chamadas = m.tool_calls || [];
    const fim = chamadas.find((c) => kit.finais.includes(c.function?.name));
    if (fim || !chamadas.length) {
      for (const c of chamadas.filter((x) => x !== fim && !kit.finais.includes(x.function?.name))) {
        try {
          await kit.executar(c.function.name, JSON.parse(c.function.arguments || '{}'));
        } catch {
          /* ignora */
        }
      }
      const args = fim ? JSON.parse(fim.function.arguments || '{}') : {};
      return kit.finalizar({ texto: m.content || '', ferramenta: fim?.function?.name, args });
    }
    msgs.push({ role: 'assistant', content: m.content || null, tool_calls: chamadas });
    for (const c of chamadas) {
      let args = {};
      try {
        args = JSON.parse(c.function.arguments || '{}');
      } catch {
        /* argumentos inválidos */
      }
      const resultado = await kit.executar(c.function.name, args);
      msgs.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(resultado) });
    }
  }
  throw new Error(`${a.nome}: não chegou a uma resposta.`);
}

// Agente externo: recebe a conversa e devolve { texto, encaminhar_ao_diretor, nao_sei, nota }
export async function responderPorWebhook(a, kit) {
  if (!a.url) throw new Error(`${a.nome}: falta o endereço do webhook.`);
  const r = await comTempo(60000, (signal) =>
    fetch(a.url, {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', ...(a.segredo ? { 'X-Central-Segredo': a.segredo } : {}) },
      body: JSON.stringify({ origem: 'Central SEMINAD', contato: kit.contato, nome: kit.nome, mensagens: kit.mensagens, notasDosAgentes: kit.notas, instrucoes: kit.sistema }),
    })
  );
  const j = await r.json().catch(() => null);
  if (!r.ok) throw erroHttp(r.status, j, a.nome);
  if (!j || (typeof j.texto !== 'string' && !j.nao_sei)) throw new Error(`${a.nome}: a resposta não veio no formato { "texto": "..." }.`);
  return { texto: String(j.texto || '').trim(), encaminhar: j.encaminhar_ao_diretor || null, naoSei: !!j.nao_sei, nota: j.nota || '' };
}

// Agente do Claude Console: dispara a implantação (ou aproveita a sessão que ainda está rodando)
async function anthropic(caminho, chave, corpo) {
  return comTempo(30000, async (signal) => {
    const r = await fetch(ANTHROPIC + caminho, {
      method: corpo === undefined ? 'GET' : 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', 'x-api-key': chave, 'anthropic-version': '2023-06-01', 'anthropic-beta': BETA_AGENTES },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw erroHttp(r.status, j, 'Agente do Claude');
    return j;
  });
}

function idDaSessao(j) {
  const c = [j?.session_id, j?.session?.id, j?.run?.session_id, j?.id].find((x) => typeof x === 'string' && x.startsWith('sesn_'));
  return c || null;
}

// Devolve { disparado, jaRodando, sessao }
export async function acionarAgenteClaude(a) {
  const chave = chaveDoAgente(a);
  if (!chave) throw new Error(`${a.nome}: falta a chave do Claude (Conexões ou campo do agente).`);
  if (!a.deploymentId) throw new Error(`${a.nome}: falta o ID da implantação (depl_...).`);
  const ex = (s().execucoes[a.id] ||= {});
  if (ex.sessao && Date.now() - (ex.disparo || 0) < 2 * 3600e3) {
    try {
      const ses = await anthropic(`/sessions/${ex.sessao}`, chave);
      if (['running', 'rescheduling', 'starting', 'pending'].includes(ses?.status)) return { disparado: false, jaRodando: true, sessao: ex.sessao };
    } catch {
      if (Date.now() - (ex.disparo || 0) < 60000) return { disparado: false, jaRodando: true, sessao: ex.sessao };
    }
  } else if (Date.now() - (ex.disparo || 0) < 20000) {
    return { disparado: false, jaRodando: true, sessao: ex.sessao || null };
  }
  const j = await anthropic(`/deployments/${a.deploymentId}/run`, chave, {});
  ex.sessao = idDaSessao(j);
  ex.disparo = Date.now();
  estado.salvar();
  return { disparado: true, jaRodando: false, sessao: ex.sessao };
}

// O próprio Diretor escreve um aprendizado: já entra aprovado
export function aprendizadoDoDiretor(texto) {
  const t = String(texto || '').trim();
  if (t.length < 10) throw new Error('Escreva o aprendizado numa frase completa.');
  s().aprendizados.push({ id: novoId(), texto: t.slice(0, 600), autor: 'Diretor', contato: null, status: 'aprovado', criado: new Date().toISOString() });
  estado.salvar();
  registrar('direcao', 'Aprendizado registrado pelo Diretor', t.slice(0, 160));
  return painelAgentes();
}
