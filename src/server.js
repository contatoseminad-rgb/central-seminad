// Central de Staff SEMINAD: login, painel, WhatsApp, funções, conexões e conector do Claude.
import './config.js';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import QRCode from 'qrcode';
import { conectarWhatsapp, conectarPorCodigo, desconectarWhatsapp, statusWhatsapp, temSessaoSalva } from './whatsapp.js';
import { rotasMcp } from './mcp.js';
import { statusAtendimento, lerConhecimento, salvarConhecimento, liberarConversa } from './atendente.js';
import { painelFuncoes, definirModo, pausarTudo, salvarAjustes } from './funcoes.js';
import { painelConexoes, salvarConexao, removerConexao, salvarNuvens } from './conexoes.js';
import { listarAprovacoes, tirarAprovacao, listarDiretor, resolverDiretor, encaminharAoDiretor } from './filas.js';
import { consultarRegistro, registrar } from './registro.js';
import { enviarTexto } from './whatsapp.js';
import { arquivoJson } from './dados.js';
import { painelAgenda, salvarConfigAgenda, mudarCompromisso, textoConfirmacao, textoCancelamento, ics, DIAS } from './agenda.js';
import { listarFunil, moverNoFunil, ETAPAS } from './funil.js';
import { listarComprovantes, marcarComprovante } from './tesouraria.js';
import { iniciarAgendador, montarResumo } from './agendador.js';
import { gerarBackup, restaurarBackup } from './backup.js';
import { listarEquipe, salvarMembro, acionarMembro, listarPedidos as pedidosEquipe, mudarPedido as mudarPedidoEquipe } from './equipe.js';
import { abrirTunel, enderecoTunel, tunelFixo, reiniciarTunel, situacaoTunel } from './tunel.js';
import { TIPOS, buscarPessoas, ficha, salvarPessoa, apagarPessoa, novaTarefa, listarTarefas, concluirTarefa, registrarPagamento, importarPlanilha, exportarPlanilha, contagemCRM } from './crm.js';
import { configCobranca, salvarConfigCobranca, previaCobranca } from './cobranca.js';
import { CATEGORIAS, lancar, editarLancamento, listarLancamentos, resumoMes, importarExtrato } from './contabil.js';
import { listarLivros, salvarLivro, cotarFrete, criarPedido, listarPedidos, mudarPedido, avisoInfinitePay, ligarAvisosDaLoja, configLoja, salvarConfigLoja, comprarEtiqueta, registrarVendaDaLoja } from './loja.js';
import { listarAudios, salvarAudio, editarAudio } from './audios.js';
import { enviarAudio } from './whatsapp.js';
import { ajustes as ajustesDaCentral } from './funcoes.js';
import { agoraSP } from './horarios.js';
import { painelAgentes, salvarAgentes, mudarAprendizado, aprendizadoDoDiretor } from './agentes.js';
import { testarAgente, simularCenario } from './atendente.js';
import { configRamais, salvarRamais, opcoesRamais, listarCasos, statsDeHoje, concluirCasoPeloDiretor, CENARIOS } from './ramais.js';
import { statusSentinela } from './sentinela.js';
import { totalLids } from './lids.js';

const PORTA = Number(process.env.PORTA || process.env.PORT || 3000);
const SENHA = process.env.PAINEL_SENHA;
const TOKEN_MCP = process.env.MCP_TOKEN;
const ENDERECO_FIXO = (process.env.ENDERECO_PUBLICO || '').replace(/\/$/, '');
const USA_TUNEL = ['cloudflared', 'ngrok-sdk'].includes(process.env.TUNEL);

if (!SENHA || SENHA.length < 8) throw new Error('Defina PAINEL_SENHA (mínimo 8 caracteres) no arquivo .env');
if (!TOKEN_MCP || TOKEN_MCP.length < 24) throw new Error('Defina MCP_TOKEN (mínimo 24 caracteres) no arquivo .env');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false }));

// Conector do Claude (protegido pelo código secreto no endereço)
const mcp = rotasMcp(app, TOKEN_MCP);

// ---------- Login ----------
const sessoesArq = arquivoJson('sessoes', {});
const sessoes = {
  get: (t) => sessoesArq.get()[t],
  set: (t, v) => { sessoesArq.get()[t] = v; sessoesArq.salvar(); },
  delete: (t) => { delete sessoesArq.get()[t]; sessoesArq.salvar(); },
};
const DURACAO = 1000 * 60 * 60 * 24 * 30; // 30 dias
const tentativas = new Map(); // ip -> { n, ate }

function lerCookie(req, nome) {
  const c = req.headers.cookie || '';
  const par = c.split(';').map((s) => s.trim()).find((s) => s.startsWith(nome + '='));
  return par ? decodeURIComponent(par.slice(nome.length + 1)) : null;
}
function logado(req) {
  const t = lerCookie(req, 'sw_sessao');
  const exp = t && sessoes.get(t);
  if (!exp) return false;
  if (exp < Date.now()) {
    sessoes.delete(t);
    return false;
  }
  return true;
}
function exigeLogin(req, res, next) {
  if (logado(req)) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ erro: 'Faça login novamente.' });
  return res.redirect('/entrar');
}
function igual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

const PUBLICO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

// Arquivos públicos (visual e instalação no celular)
for (const arq of ['estilo.css', 'manifest.webmanifest', 'sw.js', 'icone-192.png', 'icone-512.png', 'apple-touch-icon.png']) {
  app.get('/' + arq, (_req, res) => res.sendFile(path.join(PUBLICO, arq)));
}
app.get('/entrar', (req, res) => (logado(req) ? res.redirect('/') : res.sendFile(path.join(PUBLICO, 'entrar.html'))));

app.post('/entrar', (req, res) => {
  const ip = req.ip;
  const t = tentativas.get(ip);
  if (t && t.n >= 5 && t.ate > Date.now()) return res.redirect('/entrar?erro=bloqueado');
  if (!igual(req.body?.senha || '', SENHA)) {
    const n = t && t.ate > Date.now() ? t.n + 1 : 1;
    tentativas.set(ip, { n, ate: Date.now() + 15 * 60 * 1000 });
    return res.redirect('/entrar?erro=senha');
  }
  tentativas.delete(ip);
  const token = crypto.randomBytes(32).toString('hex');
  sessoes.set(token, Date.now() + DURACAO);
  const seguro = req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `sw_sessao=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${DURACAO / 1000}${seguro}`);
  res.redirect('/');
});

app.post('/sair', (req, res) => {
  sessoes.delete(lerCookie(req, 'sw_sessao'));
  res.setHeader('Set-Cookie', 'sw_sessao=; HttpOnly; Path=/; Max-Age=0');
  res.redirect('/entrar');
});

// ---------- Painel ----------
app.get('/', exigeLogin, (_req, res) => res.sendFile(path.join(PUBLICO, 'painel.html')));

let qrPainelCache = { url: null, img: null };
async function qrDoPainel(url) {
  if (!url) return null;
  if (qrPainelCache.url !== url) qrPainelCache = { url, img: await QRCode.toDataURL(url, { margin: 1, width: 220 }) };
  return qrPainelCache.img;
}
function base(req) {
  return ENDERECO_FIXO || (USA_TUNEL && enderecoTunel()) || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : `${req.protocol}://${req.get('host')}`);
}
const rota = (fn) => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (e) {
    res.status(400).json({ erro: e.message });
  }
};

app.get('/api/resumo', exigeLogin, rota(async (req) => {
  const b = base(req);
  const publico = b && !/localhost|127\.0\.0\.1/.test(b) ? b : null;
  return {
    whatsapp: statusWhatsapp(),
    atendimento: statusAtendimento(),
    funcoes: painelFuncoes(),
    tunel: situacaoTunel(),
    contagens: { crm: contagemCRM(), tarefas: listarTarefas({ abertas: true }).length, pedidos: listarPedidos('pago').length, aprovacoes: listarAprovacoes().length, diretor: listarDiretor().length, comprovantes: listarComprovantes('a_conferir').length, agenda: painelAgenda().compromissos.filter((c) => c.status === 'pendente').length },
    claude: { endereco: b ? `${b}${mcp.caminho}` : null, aviso: USA_TUNEL && !tunelFixo() ? 'Endereço provisório: muda quando a Central é reiniciada. Configure o endereço fixo (ngrok) em Conexões.' : null, ferramentas: mcp.total },
    celular: { endereco: publico, qr: await qrDoPainel(publico) },
  };
}));

app.post('/api/whatsapp/conectar', exigeLogin, rota(() => conectarWhatsapp()));
app.post('/api/whatsapp/codigo', exigeLogin, rota((req) => conectarPorCodigo(req.body?.numero)));
app.post('/api/whatsapp/desconectar', exigeLogin, rota(() => desconectarWhatsapp()));

app.post('/api/funcoes/modo', exigeLogin, rota((req) => definirModo(String(req.body?.id), String(req.body?.modo))));
app.post('/api/funcoes/pausar', exigeLogin, rota((req) => pausarTudo(!!req.body?.pausar)));
app.post('/api/ajustes', exigeLogin, rota((req) => salvarAjustes(req.body || {})));

// ---------- v5.0: ramais (PABX) ----------
app.get('/api/ramais', exigeLogin, rota((req) => ({
  ligado: ajustesDaCentral().cerebro === 'ramais',
  modeloPadrao: ajustesDaCentral().modelo,
  ramais: configRamais().map((r) => ({ ...r, conector: base(req) ? `${base(req)}/mcp-ramal/${r.token}` : `/mcp-ramal/${r.token}` })),
  opcoes: opcoesRamais(),
  casos: listarCasos(),
  hoje: statsDeHoje(),
  whatsapp: { ...statusSentinela(), contatosTraduzidos: totalLids() },
  cenarios: CENARIOS.map(({ id, titulo, mensagens, esperaRamal }) => ({ id, titulo, mensagens, esperaRamal })),
})));
app.post('/api/ramais/salvar', exigeLogin, rota((req) => salvarRamais(req.body || {})));
app.post('/api/ramais/caso/concluir', exigeLogin, rota((req) => concluirCasoPeloDiretor(String(req.body?.contato || ''))));
app.get('/api/confirmacao', exigeLogin, rota(async () => (await import('./confirmacao.js')).painelConfirmacao()));
app.get('/api/captacao', exigeLogin, rota(async () => (await import('./captacao.js')).painelCaptacao()));
app.post('/api/captacao/config', exigeLogin, rota(async (req) => (await import('./captacao.js')).salvarConfigCaptacao(req.body || {})));
app.post('/api/captacao/verificar', exigeLogin, rota(async () => (await import('./captacao.js')).verificarInscricoes({ forcar: true })));
app.post('/api/captacao/marcar', exigeLogin, rota(async (req) => (await import('./captacao.js')).marcarInscricao(String(req.body?.chave || ''), String(req.body?.status || ''))));
app.post('/api/ramais/simular', exigeLogin, rota(async (req) => {
  const c = CENARIOS.find((x) => x.id === String(req.body?.id || ''));
  if (!c) throw new Error('Cenário não encontrado.');
  return simularCenario(c);
}));

// ---------- v4.9: fila de agentes e aprendizados ----------
app.get('/api/agentes', exigeLogin, rota(() => painelAgentes()));
app.post('/api/agentes/salvar', exigeLogin, rota((req) => salvarAgentes(req.body || {})));
app.post('/api/agentes/testar', exigeLogin, rota((req) => testarAgente(String(req.body?.id || ''))));
app.post('/api/agentes/aprendizado', exigeLogin, rota((req) => mudarAprendizado(String(req.body?.id || ''), String(req.body?.status || ''), req.body?.texto)));
app.post('/api/agentes/aprendizado/novo', exigeLogin, rota((req) => aprendizadoDoDiretor(req.body?.texto)));

app.get('/api/conexoes', exigeLogin, rota(() => painelConexoes()));
app.post('/api/conexoes/salvar', exigeLogin, rota((req) => {
  const r = salvarConexao(String(req.body?.id), req.body?.campos || {});
  if (req.body?.id === 'ngrok' && USA_TUNEL) reiniciarTunel();
  return r;
}));
app.post('/api/conexoes/remover', exigeLogin, rota((req) => {
  const r = removerConexao(String(req.body?.id));
  if (req.body?.id === 'ngrok' && USA_TUNEL) reiniciarTunel();
  return r;
}));
app.post('/api/conexoes/nuvens', exigeLogin, rota((req) => salvarNuvens(req.body?.nuvens || [])));

app.get('/api/aprovacoes', exigeLogin, rota(() => listarAprovacoes()));
app.post('/api/aprovacoes/enviar', exigeLogin, rota(async (req) => {
  const a = tirarAprovacao(String(req.body?.id));
  if (!a) throw new Error('Este rascunho já foi tratado.');
  const texto = String(req.body?.texto || a.texto).trim();
  await enviarTexto(a.contato, texto, { doAtendente: true });
  if (a.motivo?.startsWith('Encaminhar ao Diretor')) encaminharAoDiretor({ departamento: a.departamento, contato: a.contato, nome: a.nome, resumo: a.motivo.replace('Encaminhar ao Diretor: ', '') });
  registrar(a.departamento, 'Rascunho aprovado e enviado', texto.slice(0, 160), a.nome || a.contato);
  return listarAprovacoes();
}));
app.post('/api/aprovacoes/descartar', exigeLogin, rota((req) => {
  const a = tirarAprovacao(String(req.body?.id));
  if (a) registrar(a.departamento, 'Rascunho descartado', a.texto.slice(0, 120), a.nome || a.contato);
  return listarAprovacoes();
}));

app.get('/api/diretor', exigeLogin, rota(() => listarDiretor()));
app.post('/api/diretor/resolver', exigeLogin, rota((req) => {
  const lista = listarDiretor();
  const d = lista.find((x) => x.id === String(req.body?.id));
  if (d) liberarConversa(d.contato);
  return resolverDiretor(String(req.body?.id));
}));

app.get('/api/conhecimento', exigeLogin, rota(() => ({ texto: lerConhecimento() })));
app.post('/api/conhecimento', exigeLogin, rota((req) => {
  const texto = String(req.body?.texto || '');
  if (texto.trim().length < 50) throw new Error('A base ficou muito curta. Confira antes de salvar.');
  salvarConhecimento(texto);
  return { ok: true };
}));

app.get('/api/agenda', exigeLogin, rota((req) => ({ ...painelAgenda(), dias: DIAS, assinatura: base(req) ? `${base(req)}/agenda/${painelAgenda().tokenIcs}.ics` : null })));
app.post('/api/agenda', exigeLogin, rota((req) => salvarConfigAgenda(req.body || {})));
app.post('/api/agenda/compromisso', exigeLogin, rota(async (req) => {
  const status = String(req.body?.status);
  const c = mudarCompromisso(String(req.body?.id), status);
  if (req.body?.avisar !== false && c.contato) {
    try { await enviarTexto(c.contato, status === 'confirmado' ? textoConfirmacao(c) : textoCancelamento(c), { doAtendente: true }); }
    catch (e) { registrar('direcao', 'Não consegui avisar a pessoa', e.message, c.nome || c.contato); }
  }
  return painelAgenda();
}));
app.get('/agenda/:arquivo', (req, res) => {
  const texto = ics(String(req.params.arquivo).replace(/\.ics$/, ''));
  if (!texto) return res.status(404).send('Não encontrado');
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.send(texto);
});

app.get('/api/funil', exigeLogin, rota(() => ({ etapas: ETAPAS, contatos: listarFunil() })));
app.post('/api/funil/mover', exigeLogin, rota((req) => moverNoFunil(String(req.body?.contato), String(req.body?.etapa))));

app.get('/api/comprovantes', exigeLogin, rota(() => listarComprovantes()));
app.post('/api/comprovantes/marcar', exigeLogin, rota((req) => marcarComprovante(String(req.body?.id), String(req.body?.status), { destino: String(req.body?.destino || '') })));

app.get('/api/resumo-diario', exigeLogin, rota(() => ({ texto: montarResumo() })));

app.get('/api/registro', exigeLogin, rota((req) => consultarRegistro({ busca: String(req.query.busca || ''), departamento: String(req.query.departamento || ''), limite: 200 })));

// ---------- CRM (secretário geral) ----------
app.get('/api/crm', exigeLogin, rota((req) => ({ tipos: TIPOS, contagem: contagemCRM(), pessoas: buscarPessoas({ texto: String(req.query.busca || ''), tipo: String(req.query.tipo || ''), emAtraso: req.query.atraso === '1', limite: 500 }) })));
app.get('/api/crm/pessoa', exigeLogin, rota((req) => ficha(String(req.query.id)) || { erro: 'Não encontrada' }));
app.post('/api/crm/salvar', exigeLogin, rota((req) => salvarPessoa(req.body || {}, 'Diretor')));
app.post('/api/crm/apagar', exigeLogin, rota((req) => (apagarPessoa(String(req.body?.id)), { ok: true })));
app.post('/api/crm/pagamento', exigeLogin, rota((req) => registrarPagamento(String(req.body?.id), req.body?.mes || null, 'baixa manual do Diretor')));
app.post('/api/crm/importar', exigeLogin, express.text({ limit: '5mb', type: '*/*' }), rota((req) => importarPlanilha(typeof req.body === 'string' ? req.body : String(req.body?.texto || ''))));
app.get('/api/crm/exportar', exigeLogin, (_req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="crm-seminad.csv"');
  res.send(exportarPlanilha());
});
app.get('/api/tarefas', exigeLogin, rota((req) => listarTarefas({ abertas: req.query.todas !== '1' })));
app.post('/api/tarefas', exigeLogin, rota((req) => novaTarefa({ pessoaId: req.body?.pessoaId || null, texto: req.body?.texto, prazo: req.body?.prazo || null })));
app.post('/api/tarefas/concluir', exigeLogin, rota((req) => concluirTarefa(String(req.body?.id), req.body?.feita !== false)));

// ---------- Cobrança e contabilidade ----------
app.get('/api/cobranca', exigeLogin, rota(async () => ({ config: configCobranca(), hoje: await previaCobranca() })));
app.post('/api/cobranca', exigeLogin, rota((req) => salvarConfigCobranca(req.body || {})));
app.get('/api/contabil', exigeLogin, rota((req) => {
  const mes = /^\d{4}-\d{2}$/.test(String(req.query.mes)) ? String(req.query.mes) : new Date().toISOString().slice(0, 7);
  return { categorias: CATEGORIAS, resumo: resumoMes(mes), lancamentos: listarLancamentos({ mes }) };
}));
app.post('/api/contabil/lancar', exigeLogin, rota((req) => lancar({ ...(req.body || {}), origem: 'manual' })));
app.post('/api/contabil/editar', exigeLogin, rota((req) => editarLancamento(String(req.body?.id), req.body || {})));
app.post('/api/contabil/extrato', exigeLogin, express.text({ limit: '5mb', type: '*/*' }), rota((req) => importarExtrato(typeof req.body === 'string' ? req.body : '', String(req.query.conta || ''))));

// ---------- Loja de livros ----------
app.get('/api/loja', exigeLogin, rota(() => ({ livros: listarLivros(), pedidos: listarPedidos(), config: configLoja() })));
app.post('/api/loja/config', exigeLogin, rota((req) => salvarConfigLoja(req.body || {})));
app.post('/api/loja/etiqueta', exigeLogin, rota((req) => comprarEtiqueta(String(req.body?.id))));
app.post('/api/loja/venda-infinitepay', exigeLogin, rota((req) => registrarVendaDaLoja(req.body || {})));

// ---------- Voz do Diretor: grava no painel e vira texto ----------
app.post('/api/voz', exigeLogin, express.raw({ type: '*/*', limit: '25mb' }), rota(async (req) => {
  const { transcreverAudio, ultimaTranscricao } = await import('./midia.js');
  const texto = await transcreverAudio(req.body, req.get('content-type') || 'audio/webm');
  return { texto, servico: ultimaTranscricao.servico };
}));

// ---------- Biblioteca de áudios ----------
app.get('/api/audios', exigeLogin, rota(() => listarAudios()));
app.post('/api/audios', exigeLogin, express.raw({ type: '*/*', limit: '20mb' }), rota(async (req) => {
  let buffer = req.body;
  let mimetype = req.get('content-type');
  if (!/ogg|opus/i.test(mimetype || '')) {
    try {
      buffer = await (await import('./voz.js')).converterParaOgg(buffer);
      mimetype = 'audio/ogg';
    } catch {}
  }
  return salvarAudio({ buffer, mimetype, titulo: decodeURIComponent(String(req.query.titulo || '')), assuntos: decodeURIComponent(String(req.query.assuntos || '')) });
}));
app.post('/api/audios/editar', exigeLogin, rota((req) => editarAudio(String(req.body?.id), req.body || {})));
app.post('/api/audios/testar', exigeLogin, rota((req) => enviarAudio(ajustesDaCentral().whatsappDiretor, String(req.body?.id))));
app.post('/api/loja/livro', exigeLogin, rota((req) => salvarLivro(req.body || {})));
app.post('/api/loja/frete', exigeLogin, rota((req) => cotarFrete({ cepDestino: req.body?.cep, itens: req.body?.itens || [] })));
app.post('/api/loja/pedido', exigeLogin, rota((req) => criarPedido({ ...(req.body || {}), liberadoPeloDiretor: true })));
app.post('/api/loja/pedido/mudar', exigeLogin, rota((req) => mudarPedido(String(req.body?.id), req.body || {})));
app.post('/loja/infinitepay/:id', async (req, res) => {
  try {
    await avisoInfinitePay(String(req.params.id), req.body || {});
  } catch (e) {
    console.error('[loja]', e.message);
  }
  res.json({ ok: true });
});

// ---------- v4.7: documentos, comunicados e rotinas acadêmicas ----------
app.get('/api/documentos', exigeLogin, rota(async () => ({ lista: (await import('./documentos.js')).listarDocumentos(), categorias: (await import('./documentos.js')).CATEGORIAS })));
app.post('/api/documentos', exigeLogin, express.raw({ type: '*/*', limit: '35mb' }), rota(async (req) => (await import('./documentos.js')).salvarDocumento({ buffer: req.body, mimetype: req.get('content-type'), titulo: decodeURIComponent(String(req.query.titulo || '')), categoria: String(req.query.categoria || 'outro'), descricao: decodeURIComponent(String(req.query.descricao || '')), substituir: req.query.substituir !== 'nao' })));
app.post('/api/documentos/apagar', exigeLogin, rota(async (req) => (await import('./documentos.js')).apagarDocumento(String(req.body?.id))));
app.post('/api/documentos/testar', exigeLogin, rota(async (req) => {
  const { lerDocumento } = await import('./documentos.js');
  const w = await import('./whatsapp.js');
  const d = lerDocumento(String(req.body?.id));
  const destino = ajustesDaCentral().whatsappDiretor;
  return d.mimetype === 'application/pdf' ? w.enviarDocumento(destino, { buffer: d.buffer, nomeArquivo: `${d.titulo}.pdf` }) : w.enviarImagem(destino, { buffer: d.buffer, mimetype: d.mimetype });
}));
app.get('/api/comunicados', exigeLogin, rota(async () => {
  const c = await import('./comunicados.js');
  const { situacaoFila } = await import('./envios.js');
  return { lista: c.listarComunicados(), publicos: c.PUBLICOS, fila: situacaoFila() };
}));
app.get('/api/comunicados/grupos', exigeLogin, rota(async () => (await import('./comunicados.js')).gruposDisponiveis()));
app.post('/api/comunicados/criar', exigeLogin, rota(async (req) => (await import('./comunicados.js')).criarComunicado(req.body || {})));
app.post('/api/comunicados/confirmar', exigeLogin, rota(async (req) => (await import('./comunicados.js')).confirmarComunicado(String(req.body?.id))));
app.post('/api/comunicados/cancelar', exigeLogin, rota(async (req) => (await import('./comunicados.js')).cancelarComunicado(String(req.body?.id))));
app.get('/api/academico', exigeLogin, rota(async () => (await import('./academico.js')).configAcademico()));
app.post('/api/academico', exigeLogin, rota(async (req) => (await import('./academico.js')).salvarConfigAcademico(req.body || {})));
app.post('/api/academico/previa', exigeLogin, rota(async (req) => {
  const ac = await import('./academico.js');
  const { agoraSP } = await import('./horarios.js');
  const r = String(req.body?.rotina);
  const p = r === 'presencial' ? await ac.previaLembretePresencial(Number(req.body?.dia ?? agoraSP().dia)) : r === 'ausentes' ? await ac.previaAusentesEAD() : await ac.previaDP();
  return { ...p, itens: p.itens.slice(0, 100) };
}));

// ---------- v4.8: programação das aulas e turmas ----------
app.get('/api/programacao', exigeLogin, rota(async () => {
  const P = await import('./programacao.js');
  return { ...P.verProgramacao(), dias: P.DIAS, meses: P.MESES };
}));
app.post('/api/programacao/periodo', exigeLogin, rota(async (req) => (await import('./programacao.js')).salvarPeriodo(req.body || {})));
app.post('/api/programacao/turma', exigeLogin, rota(async (req) => (await import('./programacao.js')).salvarTurma(req.body || {})));
app.post('/api/programacao/turma/apagar', exigeLogin, rota(async (req) => (await import('./programacao.js')).apagarTurma(String(req.body?.id))));
app.post('/api/programacao/linha', exigeLogin, rota(async (req) => (await import('./programacao.js')).salvarLinha(req.body || {})));
app.post('/api/programacao/linha/apagar', exigeLogin, rota(async (req) => (await import('./programacao.js')).apagarLinha(String(req.body?.id))));
app.get('/programacao/imprimir', exigeLogin, async (req, res) => {
  const P = await import('./programacao.js');
  const dia = String(req.query.dia || 'segunda');
  const d = P.verProgramacao();
  const e = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const turmas = P.programacaoDoDia(dia);
  const porAula = [1, 2].map((n) => turmas.filter((t) => t.aula === n)).filter((x) => x.length);
  const tabela = (t) => {
    const grupos = [];
    for (const l of t.linhas) {
      const ult = grupos[grupos.length - 1];
      if (!ult || ult.tipo !== l.tipo) grupos.push({ tipo: l.tipo, linhas: [l] });
      else ult.linhas.push(l);
    }
    return `<h3>${e(t.nome)}</h3>` + (grupos.map((g) => `<table><tr><th>MÊS</th><th>${e(g.tipo)}</th><th>DIAS</th><th>AVALIAÇÃO</th><th>PROFESSOR(A)</th></tr>${g.linhas.map((l) => `<tr><td>${e(l.mes)}</td><td>${e(l.materia)}</td><td>${e(l.dias)}</td><td>${e(l.avaliacao)}</td><td>${e(l.professor)}</td></tr>`).join('')}</table>`).join('') || '<p class="vazio">Sem matérias cadastradas.</p>') + (t.observacao ? `<p class="obs">OBSERVAÇÃO: ${e(t.observacao)}</p>` : '');
  };
  res.type('html').send(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Programação ${e(P.DIAS[dia] || dia)}</title><style>
body{font-family:Arial,Helvetica,sans-serif;margin:24px;color:#111}h1{text-align:center;font-size:18px;margin:0}h2{text-align:center;font-size:15px;margin:4px 0 2px}.aula{text-align:center;font-weight:bold;margin:18px 0 6px;font-size:14px}
h3{text-align:center;font-size:13px;margin:14px 0 4px}table{width:100%;border-collapse:collapse;margin:0 0 6px;font-size:12px}th{background:#1f3b63;color:#fff;padding:4px;border:1px solid #1f3b63}td{border:1px solid #999;padding:4px;text-align:center}
.obs{font-size:11px;font-weight:bold}.prazo{margin-top:18px;font-weight:bold;text-align:center;font-size:13px}.vazio{text-align:center;color:#777;font-size:12px}@media print{button{display:none}}</style></head><body>
<button onclick="print()" style="float:right">Imprimir ou salvar PDF</button>
<h1>CALENDÁRIO DE PROGRAMAÇÃO MATÉRIAS &amp; PROFESSORES</h1><h2>${e((P.DIAS[dia] || dia).toUpperCase())} – MATRIZ SJRP${d.periodo.nome ? ' · ' + e(d.periodo.nome) : ''}</h2>
${porAula.map((ts) => `<div class="aula">${ts[0].aula}ª AULA – ${e(d.aulas[ts[0].aula])}</div>` + ts.map(tabela).join('')).join('')}
${d.periodo.observacao ? `<p class="obs">${e(d.periodo.observacao)}</p>` : ''}${d.periodo.prazoFinal ? `<p class="prazo">PRAZO FINAL PARA ENTREGA DE TRABALHOS, ATIVIDADES, PROVAS SUBSTITUTIVAS: ${e(d.periodo.prazoFinal)}</p>` : ''}
</body></html>`);
});

// ---------- Equipe do Diretor ----------
app.get('/api/equipe', exigeLogin, rota(() => ({ membros: listarEquipe(), pedidos: pedidosEquipe() })));
app.post('/api/equipe/membro', exigeLogin, rota((req) => salvarMembro(req.body || {})));
app.post('/api/equipe/acionar', exigeLogin, rota((req) => acionarMembro({ quem: req.body?.quem, pedido: req.body?.pedido, prazo: req.body?.prazo || '' }, (d, t) => enviarTexto(d, t, { doAtendente: true }))));
app.post('/api/equipe/pedido', exigeLogin, rota((req) => mudarPedidoEquipe(String(req.body?.id), String(req.body?.status))));

// ---------- Cópia de segurança (levar a Central para a nuvem) ----------
app.get('/api/backup', exigeLogin, (_req, res) => {
  const dia = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="copia-de-seguranca-central-${dia}.zip"`);
  res.send(gerarBackup());
});
app.post('/api/backup/restaurar', exigeLogin, express.raw({ type: '*/*', limit: '300mb' }), async (req, res) => {
  try {
    const r = restaurarBackup(req.body);
    res.json({ ok: true, ...r });
    console.log('[backup] dados restaurados; reiniciando a Central...');
    setTimeout(() => process.exit(1), 1500); // o Railway religa sozinho
  } catch (e) {
    res.status(400).json({ erro: e.message });
  }
});

app.get('/saude', (_req, res) => res.json({ ok: true }));
app.use((_req, res) => res.status(404).send('Página não encontrada'));

app.listen(PORTA, () => {
  console.log(`[painel] no ar em http://localhost:${PORTA} (${mcp.total} ferramentas no conector)`);
  if (USA_TUNEL) abrirTunel(PORTA);
  ligarAvisosDaLoja({
  cliente: (contato, texto) => enviarTexto(contato, texto, { doAtendente: true }),
  diretor: async (texto) => {
    const tel = ajustesDaCentral().whatsappDiretor;
    const h = agoraSP().hora;
    if (tel && h >= 7 && h < 22) await enviarTexto(tel, `🛒 Loja SEMINAD: ${texto}`, { doAtendente: true }).catch(() => {});
  },
  equipe: (quem, pedido) =>
    acionarMembro({ quem, pedido, pedidoPor: 'Loja' }, (d, t) => enviarTexto(d, t, { doAtendente: true })).catch((e) =>
      encaminharAoDiretor({ departamento: 'loja', contato: 'loja-envio', nome: 'Loja', resumo: `Não consegui avisar quem cuida do envio (${e.message}). ${pedido}` })
    ),
});
iniciarAgendador();
import('./captacao.js').then((m) => m.iniciarCaptacao()).catch((e) => console.error('[captacao]', e.message));
import('./confirmacao.js').then((m) => m.iniciarConfirmacao()).catch((e) => console.error('[confirmacao]', e.message));
  if (temSessaoSalva()) conectarWhatsapp().catch((e) => console.error('[whatsapp]', e.message));
});
